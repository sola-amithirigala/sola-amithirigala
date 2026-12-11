// Build step (`npm run build`): validates the seed data and that every
// referenced file exists. Netlify runs this as the build command; it does
// not bundle anything — the site is plain HTML/CSS/JS + Functions.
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
  'public/index.html', 'public/styles.css', 'public/app.js',
  'public/images/hero.jpg', 'public/images/about.jpg',
  'public/images/placeholder.svg', 'public/images/logo.png', 'public/images/logo-light.png',
  'netlify/functions/api.js', 'netlify/functions/photo.js',
  'netlify/functions/store.js', 'netlify/functions/seed.json',
];
required.forEach((f) => check(fs.existsSync(path.join(root, f)), `exists: ${f}`));

const seed = JSON.parse(fs.readFileSync(path.join(root, 'netlify/functions/seed.json'), 'utf8'));
check(Array.isArray(seed.cabanas) && seed.cabanas.length === 4, `seed has 4 cabanas (got ${seed.cabanas.length})`);
const pkgCount = seed.cabanas.reduce((n, c) => n + (c.packages || []).length, 0);
check(pkgCount === 22, `seed has 22 packages (got ${pkgCount})`);

check(seed.seedVersion === 2, `seedVersion is 2 (full original galleries, got ${seed.seedVersion})`);
const expectedGalleries = {
  'Triple Cabana': Array.from({ length: 9 }, (_, i) => `triple-${i + 1}.jpg`),
  'Cabana A': Array.from({ length: 10 }, (_, i) => `cabanaa-${i + 1}.jpg`),
  'DK 16 Private Pool': Array.from({ length: 5 }, (_, i) => `dk16-${i + 1}.jpg`),
  'ANJI 69 - Private Pool Cabana': Array.from({ length: 7 }, (_, i) => `anji-${i + 1}.jpg`),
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
check(galleryTotal === 31, `seed has 31 cabana photos (got ${galleryTotal})`);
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


// Theme / logo / hidden-login checks (match the current admin site).
const css = fs.readFileSync(path.join(root, 'public/styles.css'), 'utf8');
const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
const appJs = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
const apiJs = fs.readFileSync(path.join(root, 'netlify/functions/api.js'), 'utf8');
check(css.includes('#D4AF37'), 'gold accent #D4AF37 present in styles');
check(!/cream/i.test(css), 'old cream/green theme gone');
check(html.includes('family=Inter') && !/playfair/i.test(html), 'Inter only loaded in index.html (no Playfair — original headings render bold Inter)');
check(!/playfair/i.test(css.replace(/font-playfair class has no CSS[\s\S]*?bold Inter\)/, '')) && css.includes('h1, h2, h3, h4 { font-family: "Inter"'), 'bold Inter headings + Inter body in styles (no serif Playfair)');
check(css.includes('.hero::before') && css.includes('background: rgba(0,0,0,.4)'), 'hero overlay is flat black/40 as original');
check(css.includes('-webkit-line-clamp: 3'), 'cabana card descriptions truncate to 3 lines as original');
check(/nav a \{ color: #ffffff/.test(css), 'white nav links over transparent hero header');
check(css.includes('backdrop-filter: blur(12px)') && css.includes('header.scrolled nav a'), 'blurred header with gold links on scroll');
check(css.includes('.hero-anim') && css.includes('heroFadeUp'), 'staggered hero entrance animation present');
check(css.includes('.reveal') && appJs.includes('IntersectionObserver'), 'scroll-reveal sections present');
check(appJs.includes('startCarousels') && appJs.includes('setInterval'), 'auto-playing cabana carousels present');
check(html.includes('hamburger') && html.includes('package-cards'), 'mobile hamburger menu + package cards present');
check(!html.includes('<table'), 'old Package Pricing table layout gone');
check(css.includes('#F9FAFB') && css.includes('100vh'), 'light-grey sections + full-screen hero present');
const header = (html.match(/<header[\s\S]*?<\/header>/) || [''])[0];
const footer = (html.match(/<footer[\s\S]*?<\/footer>/) || [''])[0];
check(!/manage|admin/i.test(header), 'no visible Manage/admin link in header');
check(!/manage|admin/i.test(footer), 'no visible Manage/admin link in footer');
check(header.includes('/images/logo.png') && header.includes('/images/logo-light.png'), 'transparent logo referenced in header');
check(footer.includes('/images/logo-light.png'), 'light transparent logo referenced in footer');
check(appJs.includes("location.hash === '#admin'") && appJs.includes('brandTaps.length >= 5'), 'hidden login: #admin + five logo taps');
check(apiJs.includes('setupAdmin') && apiJs.includes('Please log in as admin'), 'server-side admin auth present');
check(!JSON.stringify(seed).toLowerCase().includes('password'), 'seed contains no password');
['logo.png', 'logo-light.png'].forEach((f) => {
  const buf = fs.readFileSync(path.join(root, 'public/images', f));
  check(buf.length > 1000 && buf[0] === 0x89 && buf[1] === 0x50, `${f} is a real PNG (${buf.length} bytes)`);
});

check(html.includes('ENJOY FREEDOM'), 'original About BBQ paragraph present');
check(!appJs.includes('slice(0, 4)'), 'all cabana amenities shown on cards (not truncated to 4)');
check(appJs.includes('detail-hero') && appJs.includes('mosaic'), 'cabana detail hero banner + mosaic gallery (original layout)');
check(appJs.includes('Romantic Double Retreat') && appJs.includes('Luxury for Three') && appJs.includes('Ultimate Luxury Experience'), 'original detail taglines present');
check(appJs.includes('About This Cabana') && appJs.includes('Amenities &amp; Features') && appJs.includes('Book Your Stay'), 'original detail section headings present');
check(css.includes('.detail-hero h1') && css.includes('max-width: 1280px'), 'detail sans heading + original 1280px container');
check(css.includes('.contact-card a.btn-gold { color: #111; }'), 'contact WhatsApp button text visible (not gold-on-gold)');
check(css.includes('height: 256px'), 'cabana card image height matches original proportions');

if (failures) {
  console.error(`\n${failures} check(s) failed.`);
  process.exit(1);
}
check(appJs.includes('data-pkg-add="${c.id}" data-cabana="${c.id}"'), 'Add package button carries its cabana id');
check(appJs.includes('data-cabana-save="${c.id}" data-cabana="${c.id}"'), 'Save cabana button carries its cabana id');
check(appJs.includes('parsePriceInput') && apiJs.includes('parsePrice'), 'comma/Rs prices accepted in frontend and backend');
check(appJs.includes('preparePhoto') && appJs.includes('multiple data-photo-upload'), 'large photos shrunk in browser; multiple photo upload');
check(appJs.includes('snapshotManageForm'), 'typed Manage edits kept across re-renders');
console.log('\nAll build checks passed.');
