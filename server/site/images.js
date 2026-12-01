// Checking and cleaning a picture the website team uploads (R6). There is no image library on the server (the Hub has one
// dependency), so nothing here decodes or re-encodes pixels. Instead each file is read as a container and REBUILT from an
// allow-list of its parts: the compressed picture data is copied byte for byte, and everything else (EXIF with GPS, XMP, IPTC,
// comments, colour-profile blobs, embedded thumbnails, trailing bytes after the end of the image) is left out. The browser
// has already shrunk the photo (public/js/website/upload.js); the server checks the result is within bounds and refuses anything
// that is not a plain still JPEG, PNG or WebP, whatever the file name or Content-Type said.
//
// Pure functions of a Buffer, no files and no clock, so tests can build hostile files and look at exactly what comes out.
import zlib from 'node:zlib';

// What a stored picture may be. Longest edge 2560 px (the browser sends 1920 and 800), at most 7 million pixels.
export const IMAGE_LIMITS = { maxEdge: 2560, minEdge: 8, maxPixels: 6_000_000, smallMaxEdge: 1000, largeBytes: 4 * 1024 * 1024, smallBytes: 1536 * 1024, uploadBytes: 10 * 1024 * 1024 };
export const IMAGE_TYPES = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

export class ImageProblem extends Error {}
const no = (m) => { throw new ImageProblem(m); };
const SAD = 'That picture looks damaged, so we couldn’t use it. Try saving it again, or choose another.';

// What the first bytes say the file is, in plain words for the ones we know are common mistakes.
function sniff(b) {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (b.length >= 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  if (b.length >= 6 && /^GIF8[79]a/.test(b.toString('latin1', 0, 6))) no('GIF pictures aren’t supported (they can move). Please use a JPEG, PNG or WebP photo.');
  if (b.length >= 12 && b.toString('latin1', 4, 8) === 'ftyp') {
    const brand = b.toString('latin1', 8, 12).toLowerCase();
    if (/^(heic|heix|hevc|hevx|heim|heis|mif1|msf1)$/.test(brand)) no('That looks like an iPhone HEIC photo, which this page can’t open. Choose the photo again from your Photos app and pick “Most Compatible” (or export it as JPEG).');
    if (/^avi[fs]$/.test(brand)) no('AVIF pictures aren’t supported. Please use a JPEG, PNG or WebP photo.');
  }
  const head = b.toString('latin1', 0, 256).trimStart().toLowerCase();
  if (head.startsWith('<svg') || head.startsWith('<?xml') || head.startsWith('<!doctype') || head.startsWith('<html') || head.startsWith('<script')) no('That file isn’t a photo. Please use a JPEG, PNG or WebP photo.');
  return no('That file isn’t a JPEG, PNG or WebP photo. Please choose a photo from your device.');
}

// ---------------------------------------------------------------- JPEG
// Kept: the tables and the picture (DQT, DHT, DRI, the frame header, every scan with its data) and Adobe's colour marker, which
// a decoder needs to read some files right. Everything else, every APPn (JFIF, EXIF, XMP, ICC, IPTC, Photoshop) and comments,
// is dropped, along with anything after the end-of-image marker. Only baseline, extended and progressive Huffman files pass.
function cleanJpeg(b) {
  const out = [Buffer.from([0xff, 0xd8])];
  let i = 2;
  let width = 0;
  let height = 0;
  let frame = false;
  let scans = 0;
  let ended = false;
  while (i < b.length) {
    if (b[i] !== 0xff) no(SAD);
    while (b[i + 1] === 0xff) i++; // fill bytes
    const m = b[i + 1];
    if (m === undefined) no(SAD);
    if (m === 0xd9) { out.push(Buffer.from([0xff, 0xd9])); ended = true; break; }
    if (m === 0x00 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; } // stray stuffing or a restart outside a scan
    if (m === 0xd8) no(SAD);
    if (i + 4 > b.length) no(SAD);
    const len = b.readUInt16BE(i + 2);
    if (len < 2 || i + 2 + len > b.length) no(SAD);
    const seg = b.subarray(i, i + 2 + len);
    if (m === 0xc0 || m === 0xc1 || m === 0xc2) {
      if (frame) no(SAD);
      if (len < 8) no(SAD);
      height = seg.readUInt16BE(5);
      width = seg.readUInt16BE(7);
      frame = true;
      out.push(seg);
    } else if (m >= 0xc3 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      no('That kind of JPEG (lossless or arithmetic) isn’t supported. Please save it as an ordinary JPEG.');
    } else if (m === 0xdb || m === 0xc4 || m === 0xdd) {
      out.push(seg);
    } else if (m === 0xee && len === 14 && seg.toString('latin1', 4, 9) === 'Adobe') {
      out.push(seg);
    } else if (m === 0xda) {
      if (!frame) no(SAD);
      // The scan header, then its compressed data up to the next real marker (a 0xFF followed by 0x00 or a restart is data).
      let j = i + 2 + len;
      while (j < b.length) {
        if (b[j] === 0xff) {
          const n = b[j + 1];
          if (n === 0x00 || (n >= 0xd0 && n <= 0xd7)) j += 2;
          else if (n === 0xff) j += 1;
          else break;
        } else j++;
      }
      if (j >= b.length) no(SAD);
      out.push(b.subarray(i, j));
      scans++;
      i = j;
      continue;
    } // else: APPn, COM and anything unknown are left out
    i += 2 + len;
  }
  if (!ended || !frame || !scans) no(SAD);
  return { width, height, clean: Buffer.concat(out) };
}

// ---------------------------------------------------------------- PNG
// Kept: the header, palette, transparency, the picture data and the colour hints (sRGB, gamma, chromaticities, significant
// bits). Dropped: text (tEXt, zTXt, iTXt: where programs write names and places), eXIf, tIME, embedded profiles (iCCP), the
// animation chunks (so an animated PNG becomes its first still frame) and anything unknown. Every kept chunk's checksum is checked.
const PNG_KEEP = new Set(['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND', 'sRGB', 'gAMA', 'cHRM', 'sBIT']);
function cleanPng(b) {
  const out = [b.subarray(0, 8)];
  let i = 8;
  let width = 0;
  let height = 0;
  let idat = 0;
  let ended = false;
  let first = true;
  while (i + 12 <= b.length) {
    const len = b.readUInt32BE(i);
    const type = b.toString('latin1', i + 4, i + 8);
    if (len > 0x7fffffff || i + 12 + len > b.length) no(SAD);
    if (first && type !== 'IHDR') no(SAD);
    if (PNG_KEEP.has(type)) {
      const chunk = b.subarray(i, i + 12 + len);
      if (zlib.crc32(b.subarray(i + 4, i + 8 + len)) !== b.readUInt32BE(i + 8 + len)) no(SAD);
      if (type === 'IHDR') {
        if (!first || len !== 13) no(SAD);
        width = b.readUInt32BE(i + 8);
        height = b.readUInt32BE(i + 12);
      }
      if (type === 'IDAT') idat++;
      out.push(chunk);
    }
    first = false;
    i += 12 + len;
    if (type === 'IEND') { ended = true; break; }
  }
  if (!ended || !idat || !width) no(SAD);
  return { width, height, clean: Buffer.concat(out) };
}

// ---------------------------------------------------------------- WebP
// Kept: the extended header (with only its transparency flag), transparency data and the picture. Dropped: EXIF, XMP, ICC and
// anything unknown. An animated WebP is refused. The RIFF sizes are rewritten for what is kept.
function cleanWebp(b) {
  const riff = b.readUInt32LE(4);
  const end = Math.min(riff + 8, b.length);
  if (riff < 12 || riff + 8 > b.length) no(SAD);
  let i = 12;
  let vp8x = null;
  let alph = null;
  let bitmap = null;
  let width = 0;
  let height = 0;
  while (i + 8 <= end) {
    const type = b.toString('latin1', i, i + 4);
    const len = b.readUInt32LE(i + 4);
    if (i + 8 + len > end) no(SAD);
    const data = b.subarray(i + 8, i + 8 + len);
    if (type === 'ANIM' || type === 'ANMF') no('Animated pictures aren’t supported. Please use a still photo.');
    if (type === 'VP8X' && !vp8x) {
      if (len < 10) no(SAD);
      if (data[0] & 0x02) no('Animated pictures aren’t supported. Please use a still photo.');
      vp8x = { flags: data[0] & 0x10, w: data.readUIntLE(4, 3) + 1, h: data.readUIntLE(7, 3) + 1 };
    } else if (type === 'ALPH' && !alph) alph = data;
    else if ((type === 'VP8 ' || type === 'VP8L') && !bitmap) {
      if (type === 'VP8 ') {
        if (len < 10 || data[3] !== 0x9d || data[4] !== 0x01 || data[5] !== 0x2a) no(SAD);
        width = data.readUInt16LE(6) & 0x3fff;
        height = data.readUInt16LE(8) & 0x3fff;
      } else {
        if (len < 5 || data[0] !== 0x2f) no(SAD);
        const bits = data.readUInt32LE(1);
        width = (bits & 0x3fff) + 1;
        height = ((bits >>> 14) & 0x3fff) + 1;
      }
      bitmap = { type, data };
    }
    i += 8 + len + (len & 1);
  }
  if (!bitmap || !width || !height) no(SAD);
  if (vp8x && (vp8x.w !== width || vp8x.h !== height)) no(SAD); // a header that lies about the size
  const chunk = (type, data) => {
    const head = Buffer.alloc(8);
    head.write(type, 0, 'latin1');
    head.writeUInt32LE(data.length, 4);
    return Buffer.concat([head, data, data.length & 1 ? Buffer.alloc(1) : Buffer.alloc(0)]);
  };
  const parts = [];
  if (vp8x || alph) {
    const x = Buffer.alloc(10);
    x[0] = (vp8x?.flags || 0) | (alph ? 0x10 : 0);
    x.writeUIntLE(width - 1, 4, 3);
    x.writeUIntLE(height - 1, 7, 3);
    parts.push(chunk('VP8X', x));
    if (alph && bitmap.type === 'VP8 ') parts.push(chunk('ALPH', alph));
  }
  parts.push(chunk(bitmap.type, bitmap.data));
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(12);
  head.write('RIFF', 0, 'latin1');
  head.writeUInt32LE(4 + body.length, 4);
  head.write('WEBP', 8, 'latin1');
  return { width, height, clean: Buffer.concat([head, body]) };
}

// inspectImage(buffer) → { ext, mime, width, height, clean } or throws ImageProblem with a plain sentence.
export function inspectImage(buf) {
  if (!Buffer.isBuffer(buf) || !buf.length) no('Choose a JPEG, PNG or WebP photo to upload.');
  const ext = sniff(buf);
  const r = ext === 'jpg' ? cleanJpeg(buf) : ext === 'png' ? cleanPng(buf) : cleanWebp(buf);
  const { width, height } = r;
  if (width < IMAGE_LIMITS.minEdge || height < IMAGE_LIMITS.minEdge) no('That picture is too small to use. Please choose one that is at least a few hundred pixels across.');
  if (width > IMAGE_LIMITS.maxEdge || height > IMAGE_LIMITS.maxEdge || width * height > IMAGE_LIMITS.maxPixels) {
    no(`That picture is larger than we keep (${IMAGE_LIMITS.maxEdge} pixels on its longest side). The Images page makes photos smaller for you before sending; please try again from there.`);
  }
  return { ext, mime: IMAGE_TYPES[ext], width, height, clean: r.clean };
}
