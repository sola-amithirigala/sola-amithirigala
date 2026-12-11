// Regenerate the Netlify frontend from the Muse admin preview build, so
// the GitHub/Netlify site is exactly the preview site — same theme,
// images, animations, colours, layout, cabana photos, prices and detail
// pages — instead of a second hand-written copy that drifts.
//
// Usage:
//   node scripts/sync-preview.js [previewBuildDir]
// Default previewBuildDir is the Muse artifact build next to this
// project in the workspace:
//   ../../ts-spaces/sola-amithirigala-admin/.space-build
//
// What it does:
//   - copies the preview's JS/CSS bundle to public/assets/index.js|css,
//     rewriting the bundle's "./assets/<photo>-<hash>.jpg" URLs to this
//     site's "/images/<photo>.jpg" (the cabana/about photos are already
//     byte-identical in public/images/);
//   - copies the preview hero photo and logo files over public/images/
//     (hero.jpg, logo.png, logo-light.png, logo-mark.png,
//     location-map.png) so those bytes match the preview too;
//   - writes public/index.html (preview root element + bundle tags,
//     with this site's title/description/favicon).
// The preview bundle talks to "./actions"; netlify.toml rewrites that
// to the api function, which answers in the preview's action protocol
// (see netlify/functions/api.js) on top of the existing Blobs data, so
// owner edits, prices, uploaded photos and the admin password carry over.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const previewDir = process.argv[2]
  || path.join(root, '..', 'ts-spaces', 'sola-amithirigala-admin', '.space-build');
const previewAssets = path.join(previewDir, 'assets');

if (!fs.existsSync(previewAssets)) {
  console.error(`Preview build not found at ${previewAssets}`);
  console.error('Build the Muse admin preview first, or pass its .space-build dir.');
  process.exit(1);
}

const files = fs.readdirSync(previewAssets);
const jsFile = files.find((f) => /^index-.*\.js$/.test(f));
const cssFile = files.find((f) => /^index-.*\.css$/.test(f));
if (!jsFile || !cssFile) {
  console.error(`Preview bundle JS/CSS not found in ${previewAssets}`);
  process.exit(1);
}

// Preview asset filename -> this site's /images filename.
const IMAGE_MAP = {
  'site-logo.png': 'logo.png',
  'site-logo-light.png': 'logo-light.png',
  'site-logo-mark.png': 'logo-mark.png',
};
function imageName(hashed) {
  const plain = hashed.replace(/-[a-z0-9]{8}(\.[a-z]+)$/i, '$1');
  return IMAGE_MAP[plain] || plain;
}

let js = fs.readFileSync(path.join(previewAssets, jsFile), 'utf8');
const rewritten = new Set();
// Only the preview's own photo/logo URLs ("./assets/<name>-<hash>.jpg|png");
// other "./assets/…" strings in the bundle (e.g. the map library's lazy
// RTL-text plugin path) are left exactly as they are.
js = js.replace(/"\.\/assets\/([A-Za-z0-9._-]+\.(?:jpg|png))"/g, (match, hashed) => {
  const name = imageName(hashed);
  rewritten.add(name);
  return `"/images/${name}"`;
});
if (/"\.\/assets\/[A-Za-z0-9._-]+\.(?:jpg|png)"/.test(js)) {
  console.error('Some preview asset URLs were not rewritten; refusing to ship a broken bundle.');
  process.exit(1);
}
// The bundle's action client posts to "./actions" relative to the
// current page, which on a cabana detail page (/cabana/triple) would
// resolve to /cabana/actions and fail to load the site data. Make it
// root-absolute so it always reaches /actions from any page.
js = js.replace('"./actions"', '"/actions"');
if (js.includes('"./actions"')) {
  console.error('Preview action endpoint was not rewritten to /actions; refusing to ship a broken bundle.');
  process.exit(1);
}
if (/SSDM/.test(js)) {
  console.error('Preview bundle still contains the SSDM footer credit; fix the preview first.');
  process.exit(1);
}

const header = '/* Generated from the Muse admin preview build by scripts/sync-preview.js — do not edit by hand. */\n';
fs.mkdirSync(path.join(root, 'public', 'assets'), { recursive: true });
fs.writeFileSync(path.join(root, 'public', 'assets', 'index.js'), header + js);
fs.copyFileSync(
  path.join(previewAssets, cssFile),
  path.join(root, 'public', 'assets', 'index.css'),
);

// Hero + logos + map: copy the preview bytes over /images so they match
// the preview exactly (cabana/about photos are already identical).
for (const hashed of files) {
  const name = imageName(hashed);
  if (['hero.jpg', 'logo.png', 'logo-light.png', 'logo-mark.png', 'location-map.png'].includes(name)) {
    fs.copyFileSync(path.join(previewAssets, hashed), path.join(root, 'public', 'images', name));
    console.log(`  copied ${hashed} -> public/images/${name}`);
  }
}
// Every photo the bundle references must exist under public/images/.
let missing = 0;
rewritten.forEach((name) => {
  if (!fs.existsSync(path.join(root, 'public', 'images', name))) {
    console.error(`  MISSING public/images/${name} (referenced by the preview bundle)`);
    missing += 1;
  }
});
if (missing) process.exit(1);

const indexHtml = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
    <meta name="color-scheme" content="light" />
    <title>Sola Amithirigala — Luxury Villa Experience</title>
    <meta name="description" content="Sola Amithirigala — luxury cabanas and private pool villas in Amithirigala, Sri Lanka." />
    <link rel="icon" href="/images/logo.png" />
    <link rel="stylesheet" crossorigin href="/assets/index.css" />
    <script type="module" crossorigin src="/assets/index.js"></script>
  </head>
  <body>
    <div class="hatch-space-root" data-generated-space-root=""></div>
  </body>
</html>
`;
fs.writeFileSync(path.join(root, 'public', 'index.html'), indexHtml);
console.log(`Synced preview frontend (${jsFile}, ${cssFile}) into public/ — ${rewritten.size} photo URLs rewritten to /images/.`);
