// Build step (`npm run build`): validates the seed data and that every
// referenced file exists. Netlify runs this as the build command; it does
// not bundle anything — the frontend in public/ is the Muse admin preview
// build, synced by scripts/sync-preview.js, plus Netlify Functions.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
let failures = 0;
function check(ok, msg) {
  console.log(`${ok ? '  ok' : 'FAIL'}  ${msg}`);
  if (!ok) failures += 1;
}

const required = [
  'netlify.toml', 'package.json', 'README.md',
  'public/index.html', 'public/assets/index.js', 'public/assets/index.css',
  'public/images/hero.jpg', 'public/images/about.jpg',
  'public/images/placeholder.svg', 'public/images/logo.png', 'public/images/logo-light.png',
  'public/images/logo-mark.png', 'public/images/location-map.png',
  'netlify/functions/api.js', 'netlify/functions/photo.js',
  'netlify/functions/store.js', 'netlify/functions/seed.json',
];
required.forEach((f) => check(fs.existsSync(path.join(root, f)), `exists: ${f}`));

const seed = JSON.parse(fs.readFileSync(path.join(root, 'netlify/functions/seed.json'), 'utf8'));
check(Array.isArray(seed.cabanas) && seed.cabanas.length === 7, `seed has 7 cabanas (got ${seed.cabanas.length})`);
const pkgCount = seed.cabanas.reduce((n, c) => n + (c.packages || []).length, 0);
check(pkgCount === 37, `seed has 37 packages (got ${pkgCount})`);

check(seed.seedVersion === 4, `seedVersion is 4 (full original galleries + O29 Villa Rooms 01–03, got ${seed.seedVersion})`);
const expectedGalleries = {
  'Triple Cabana': Array.from({ length: 9 }, (_, i) => `triple-${i + 1}.jpg`),
  'Cabana A': Array.from({ length: 10 }, (_, i) => `cabanaa-${i + 1}.jpg`),
  'DK 16 Private Pool': Array.from({ length: 5 }, (_, i) => `dk16-${i + 1}.jpg`),
  'ANJI 69 - Private Pool Cabana': Array.from({ length: 7 }, (_, i) => `anji-${i + 1}.jpg`),
  'O29 VILLA (Superior Room - 01)': Array.from({ length: 7 }, (_, i) => `o29-${i + 1}.jpg`),
  'O29 VILLA (Superior Room - 02)': Array.from({ length: 6 }, (_, i) => `o29b-${i + 1}.jpg`),
  'O29 VILLA (Deluxe Room - 03)': Array.from({ length: 4 }, (_, i) => `o29c-${i + 1}.jpg`),
};
let galleryTotal = 0;
seed.cabanas.forEach((c) => {
  const prices = (c.packages || []).map((p) => p.price);
  check(prices.length > 0, `${c.name}: has packages`);
  check(c.priceFrom === Math.min(...prices), `${c.name}: priceFrom ${c.priceFrom} = min package ${Math.min(...prices)}`);
  check(c.priceTo === Math.max(...prices), `${c.name}: priceTo ${c.priceTo} = max package ${Math.max(...prices)}`);
  const refs = (c.images || []).map((img) => img.ref);
  galleryTotal += refs.length;
  check(JSON.stringify(refs) === JSON.stringify(expectedGalleries[c.name]),
    `${c.name}: ${expectedGalleries[c.name].length} original photos in order, cover ${expectedGalleries[c.name][0]} (got ${refs.join(', ')})`);
  check(!refs.includes('placeholder.svg'), `${c.name}: gallery does not use placeholder.svg`);
  (c.images || []).forEach((img) => {
    if (img.kind === 'asset') {
      const file = path.join(root, 'public/images', img.ref);
      const exists = fs.existsSync(file);
      check(exists, `${c.name}: image file exists (${img.ref})`);
      if (exists) {
        const buf = fs.readFileSync(file);
        check(buf.length > 10000 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff,
          `${c.name}: ${img.ref} is a real JPEG (${buf.length} bytes)`);
      }
    }
  });
});
check(galleryTotal === 48, `seed has 48 cabana photos (got ${galleryTotal})`);
['hero.jpg', 'about.jpg'].forEach((f) => {
  const buf = fs.readFileSync(path.join(root, 'public/images', f));
  check(buf.length > 10000 && buf[0] === 0xff && buf[1] === 0xd8, `${f} is a real JPEG (${buf.length} bytes)`);
});

const cabanaA = seed.cabanas.find((c) => c.name === 'Cabana A');
const cdo = cabanaA.packages.find((p) => p.name === 'Couple Day Outing');
check(cdo && cdo.price === 13750, `Cabana A Couple Day Outing is Rs 13,750 (got ${cdo && cdo.price})`);

const s = seed.settings;
['phone', 'whatsapp', 'email', 'address', 'receptionHours'].forEach((k) => {
  check(Boolean(s[k]), `settings.${k} is set`);
});
check(s.whatsapp === '94741168476', 'settings.whatsapp is 94741168476');

const netlifyToml = fs.readFileSync(path.join(root, 'netlify.toml'), 'utf8');
check(netlifyToml.includes('publish = "public"'), 'netlify.toml publishes public/');
check(netlifyToml.includes('functions = "netlify/functions"'), 'netlify.toml points at netlify/functions');

const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
check(Boolean(pkg.dependencies && pkg.dependencies['@netlify/blobs']), 'package.json depends on @netlify/blobs');


// Preview-parity checks: the frontend must be the Muse admin preview
// build itself (scripts/sync-preview.js), not a hand-written copy that
// can drift — theme, images, animations, colours, layout, cabana
// photos, prices and detail pages exactly as in the preview.
const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
const bundle = fs.readFileSync(path.join(root, 'public/assets/index.js'), 'utf8');
const bundleCss = fs.readFileSync(path.join(root, 'public/assets/index.css'), 'utf8');
const apiJs = fs.readFileSync(path.join(root, 'netlify/functions/api.js'), 'utf8');
check((html.includes('./assets/index.js') || html.includes('/assets/index.js'))
  && (html.includes('./assets/index.css') || html.includes('/assets/index.css'))
  && html.includes('data-generated-space-root'),
  'index.html loads the preview bundle');
check(!fs.existsSync(path.join(root, 'public/app.js'))
  && !fs.existsSync(path.join(root, 'public/styles.css')),
  'old hand-written frontend (app.js/styles.css) is gone — no second copy to drift');
check(bundle.includes('Generated from the Muse admin preview build'),
  'bundle carries the sync-preview generated header');
['Luxury Redefined', 'Our Tradition Of Best Hospitality', 'Our Exclusive ',
  'Price range', 'Have Questions?', 'Book Your Experience', 'Full Name',
  'Send Reservation Request via WhatsApp', 'Quick Links', 'Contact Info',
  'Romantic Double Retreat', 'Luxury for Three', 'Ultimate Luxury Experience',
  'About This Cabana', 'Amenities & Features', 'Book Your Stay',
  'All rights reserved.'].forEach((text) => {
  check(bundle.includes(text), `preview copy present: "${text}"`);
});
check(!bundle.includes('SSDM'), 'no SSDM Solutions credit anywhere in the bundle');
check(!bundle.includes('fadeSwap') && !bundle.includes('Starting from Rs'),
  'old Netlify fade carousel / price label gone (preview slides photos, "Price range")');
check(bundleCss.includes('#D4AF37') || bundleCss.includes('#d4af37'),
  'gold accent #D4AF37 present in preview styles');
// Every photo the bundle references must exist under public/images/.
const photoRefs = [...bundle.matchAll(/"\/images\/([A-Za-z0-9._-]+)"/g)].map((m) => m[1]);
check(photoRefs.length >= 37, `bundle references ${photoRefs.length} photos under /images/`);
[...new Set(photoRefs)].forEach((name) => {
  check(fs.existsSync(path.join(root, 'public/images', name)),
    `bundle photo exists: public/images/${name}`);
});
check(netlifyToml.includes('from = "/actions"')
  && netlifyToml.includes('to = "/.netlify/functions/api"'),
  'netlify.toml rewrites /actions to the api function');
check(apiJs.includes('handlePreviewAction') && apiJs.includes('getSiteData')
  && apiJs.includes('Please log in as admin to make changes.'),
  'api function answers the preview action protocol with server-side admin auth');
check(!JSON.stringify(seed).toLowerCase().includes('password'), 'seed contains no password');
['logo.png', 'logo-light.png', 'logo-mark.png'].forEach((f) => {
  const buf = fs.readFileSync(path.join(root, 'public/images', f));
  check(buf.length > 1000 && buf[0] === 0x89 && buf[1] === 0x50, `${f} is a real PNG (${buf.length} bytes)`);
});

if (failures) {
  console.error(`\n${failures} check(s) failed.`);
  process.exit(1);
}
console.log('\nAll build checks passed.');
