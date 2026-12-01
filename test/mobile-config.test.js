// Guards the phone-app shell settings that a TestFlight upload depends on. Reads files only; no Xcode needed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const config = JSON.parse(read('mobile/church.config.json'));
const pbx = read('mobile/ios/App/App.xcodeproj/project.pbxproj');
const plist = read('mobile/ios/App/App/Info.plist');

test('the bundle id in church.config.json matches the Xcode project (both build types)', () => {
  assert.match(config.bundleId, /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/);
  const ids = [...pbx.matchAll(/PRODUCT_BUNDLE_IDENTIFIER = ([^;]+);/g)].map((m) => m[1].trim());
  assert.equal(ids.length, 2);
  for (const id of ids) assert.equal(id, config.bundleId);
});

test('the beta never uses the live Subsplash app id and never points at the demo site', () => {
  assert.notEqual(config.bundleId, 'church.meadowbrook.hub.demo');
  assert.match(config.bundleId, /\.beta$/);
  const url = new URL(config.hostedUrl);
  assert.equal(url.protocol, 'https:');
  assert.ok(url.pathname.startsWith('/app'));
  assert.ok(!/demo/i.test(url.host), 'hosted URL must be the live Hub, not the public demo');
});

test('Info.plist has what an App Store Connect upload needs', () => {
  assert.match(plist, /<key>ITSAppUsesNonExemptEncryption<\/key>\s*<false\/>/);
  for (const key of ['NSCameraUsageDescription', 'NSMicrophoneUsageDescription', 'NSPhotoLibraryUsageDescription']) {
    assert.match(plist, new RegExp(`<key>${key}</key>\\s*<string>[^<]{20,}</string>`));
  }
  assert.match(plist, /\$\(MARKETING_VERSION\)/);
  assert.match(plist, /\$\(CURRENT_PROJECT_VERSION\)/);
});

test('Release signing is automatic, debug settings stay on Debug only, versions are set', () => {
  assert.ok(!/DEVELOPMENT_TEAM/.test(pbx), 'no team id in the repo; the owner picks the Team in Xcode');
  assert.equal([...pbx.matchAll(/CODE_SIGN_STYLE = Automatic;/g)].length, 2);
  assert.equal([...pbx.matchAll(/baseConfigurationReference = [^;]*debug\.xcconfig/g)].length, 2); // project + target Debug only
  assert.match(pbx, /MARKETING_VERSION = \d+\.\d+/);
  assert.match(pbx, /CURRENT_PROJECT_VERSION = \d+;/);
});

test('the app icon is 1024x1024 with no transparency (App Store refuses alpha)', () => {
  const dir = 'mobile/ios/App/App/Assets.xcassets/AppIcon.appiconset';
  const contents = JSON.parse(read(`${dir}/Contents.json`));
  const file = contents.images[0].filename;
  const png = fs.readFileSync(path.join(root, dir, file));
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  assert.equal(png.readUInt32BE(16), 1024);
  assert.equal(png.readUInt32BE(20), 1024);
  const colorType = png[25];
  assert.ok(colorType === 2 || colorType === 0, `colour type ${colorType} has an alpha channel`);
  assert.ok(!png.includes(Buffer.from('tRNS')), 'no transparency chunk');
});
