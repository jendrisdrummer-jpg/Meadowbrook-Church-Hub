// Classic: R8's shared layout, the "plain" layout every theme falls back to, and its seven styles (Daybreak, Hearth, Chapel, Signal,
// Meadow, Studio, Signature). Pure data, no church values (website-designs plan sections 3.1 and 5). The R8 renderer and
// public/site/site.css ARE Classic, so choosing Classic draws exactly what R8 drew.
// ---------------------------------------------------------------- the seven styles
// Neutrals are fixed per theme and were checked with contrast.js (design.md 4.9 and 9.4): text on page 14 to 20, quiet words
// 6 or better, borders 3 or better. `brand` is only a sample (a church's own colour replaces it). `header` "over the photo"
// and "split" come with the hero treatments (R9); the closest header that exists today is used. `band` is how the brand-colour
// sections are filled: the full colour (fill; fill-light has off-white buttons), a deep shade of it (deep) or a stronger tint (soft), so the
// seven themes don't all show the same bright block.
export const CLASSIC_STYLES = {
  daybreak: {
    name: 'Daybreak', tagline: 'Bright and modern. Clean white space and confident type.',
    bg: '#ffffff', alt: '#f3f5f8', text: '#111418', muted: '#535b67', line: '#7d8592', inv: { bg: '#0f1720', text: '#f5f7fa', muted: '#b3bcc9' }, brand: '#1f5fd6',
    band: 'fill',
    look: { head: 'plus-jakarta-sans', body: 'inter', caps: false, scale: 'bold', shape: 'round', btn: 'pill', density: 'roomy', header: 'classic', sticky: true, footer: 'columns', footer_tone: 'dark', motion: 'calm', accent2: '' },
  },
  hearth: {
    name: 'Hearth', tagline: 'Warm and editorial. Ivory pages and a soft serif.',
    bg: '#f7f1e8', alt: '#efe5d6', text: '#241d16', muted: '#5c5145', line: '#8d7f6c', inv: { bg: '#2a221b', text: '#f6efe4', muted: '#cbbfae' }, brand: '#9a4426',
    band: 'deep',
    look: { head: 'fraunces', body: 'inter', caps: false, scale: 'standard', shape: 'soft', btn: 'solid', density: 'normal', header: 'classic', sticky: false, footer: 'big', footer_tone: 'dark', motion: 'calm', accent2: '' },
  },
  chapel: {
    name: 'Chapel', tagline: 'Classic and timeless. A traditional serif, navy and stone.',
    bg: '#fbfaf7', alt: '#edf0f4', text: '#1b2230', muted: '#4e5767', line: '#7f8796', inv: { bg: '#15213a', text: '#f3f1ea', muted: '#b8c0d0' }, brand: '#1d3a6e',
    band: 'deep',
    look: { head: 'eb-garamond', body: 'source-sans-3', caps: false, scale: 'standard', shape: 'square', btn: 'outline', density: 'normal', header: 'centred', sticky: false, footer: 'centred', footer_tone: 'dark', motion: 'calm', accent2: '#a8842c' },
  },
  signal: {
    name: 'Signal', tagline: 'Bold and dark. Big capital headings and a vivid colour.',
    bg: '#0e0f11', alt: '#1b1d21', text: '#f4f4f2', muted: '#a7abb2', line: '#6c717a', inv: { bg: '#f4f4f2', text: '#0e0f11', muted: '#4d5058' }, brand: '#ff6a3d',
    band: 'fill',
    look: { head: 'archivo', body: 'inter', caps: true, scale: 'bold', shape: 'square', btn: 'block', density: 'compact', header: 'classic', sticky: false, footer: 'minimal', footer_tone: 'alt', motion: 'calm', accent2: '' },
  },
  meadow: {
    name: 'Meadow', tagline: 'Soft and friendly. Rounded type and pale green tints.',
    bg: '#fbfdf9', alt: '#e8f2e4', text: '#1c2a20', muted: '#4a5a4e', line: '#7a8a7d', inv: { bg: '#1f3d2b', text: '#f2f8ef', muted: '#bcd3c1' }, brand: '#2b7a4b',
    band: 'soft',
    look: { head: 'nunito', body: 'nunito-sans', caps: false, scale: 'calm', shape: 'round', btn: 'pill', density: 'roomy', header: 'classic', sticky: true, footer: 'columns', footer_tone: 'dark', motion: 'calm', accent2: '' },
  },
  studio: {
    name: 'Studio', tagline: 'Minimal and photo-led. Black, white and one colour.',
    bg: '#ffffff', alt: '#f1f0ed', text: '#0a0a0a', muted: '#555452', line: '#8a8986', inv: { bg: '#0a0a0a', text: '#fafafa', muted: '#b0afab' }, brand: '#b23a12',
    band: 'deep',
    look: { head: 'dm-serif-display', body: 'dm-sans', caps: false, scale: 'bold', shape: 'square', btn: 'underline', density: 'roomy', header: 'classic', sticky: false, footer: 'minimal', footer_tone: 'dark', motion: 'calm', accent2: '' },
  },
  signature: {
    name: 'Signature', tagline: 'Bold, dark and lively. Made for movement and big photos.',
    bg: '#0b0b0c', alt: '#161618', text: '#f5f3ef', muted: '#a9a6a0', line: '#6f6c67', inv: { bg: '#f5f3ef', text: '#0b0b0c', muted: '#55524d' }, brand: '#d7f25a',
    band: 'fill-light',
    look: { head: 'archivo', body: 'inter', caps: true, scale: 'bold', shape: 'soft', btn: 'pill', density: 'roomy', header: 'classic', sticky: true, footer: 'big', footer_tone: 'alt', motion: 'lively', accent2: '' },
  },
};
export const CLASSIC_STYLE_ORDER = ['daybreak', 'hearth', 'chapel', 'signal', 'meadow', 'studio', 'signature'];
export const CLASSIC_DEFAULT_STYLE = 'daybreak';

// Each style's colours in the five palette roles (primary is only a sample: the church's own colour replaces it).
const palettes = Object.fromEntries(CLASSIC_STYLE_ORDER.map((id) => {
  const P = CLASSIC_STYLES[id];
  return [id, { label: P.name, primary: P.brand, secondary: P.look.accent2 || '', accent: P.look.accent2 || '', dark: P.inv.bg, light: P.bg }];
}));

export default {
  id: 'classic', name: 'Classic', tagline: 'A simple layout with seven styles.', suits: 'Any church; the plain layout every other design falls back to',
  engine: 'legacy',               // colours come from the R8 derive() in theme.js, kept exactly; generic themes use engine.js
  styles: CLASSIC_STYLES, styleOrder: CLASSIC_STYLE_ORDER, defaultStyle: CLASSIC_DEFAULT_STYLE, palettes,
  fonts: { head: 'plus-jakarta-sans', body: 'inter' },
  header: 'classic', footer: 'columns',
  kinds: {},                      // WD3: every kind is drawn by the plain layout (what R8 draws)
  css: '/site/themes/classic.css',
};
