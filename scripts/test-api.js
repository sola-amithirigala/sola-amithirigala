// API tests (`npm test`): exercises the real Netlify Function handlers
// with a throwaway local data dir (no Netlify account needed).
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sola-test-'));
process.env.SOLA_DATA_DIR = tmp;

const crypto = require('crypto');
// Throwaway passwords generated per run — no password is shipped in this repo.
const TEST_PW = crypto.randomBytes(12).toString('base64url');
const TEST_PW2 = crypto.randomBytes(12).toString('base64url');
const api = require('../netlify/functions/api.js');
const photo = require('../netlify/functions/photo.js');

let pass = 0;
let fail = 0;
function check(ok, msg) {
  if (ok) { pass += 1; console.log(`  ok  ${msg}`); }
  else { fail += 1; console.log(`FAIL  ${msg}`); }
}

function call(handler, { method = 'POST', query = {}, body = null, token = null } = {}) {
  return handler({
    httpMethod: method,
    queryStringParameters: query,
    headers: token ? { authorization: `Bearer ${token}` } : {},
    body: body ? JSON.stringify(body) : null,
    isBase64Encoded: false,
  }, {});
}
let adminToken = null;
async function post(action, payload, token = adminToken) {
  const r = await call(api.handler, { body: { action, ...(payload || {}) }, token });
  return { status: r.statusCode, data: JSON.parse(r.body) };
}
async function get() {
  const r = await call(api.handler, { method: 'GET', query: { action: 'get' } });
  return { status: r.statusCode, data: JSON.parse(r.body) };
}

// 1x1 transparent PNG, base64
const TINY_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

(async () => {
  // 1. Seed loads: 7 cabanas, 37 packages, correct ranges.
  let r = await get();
  check(r.status === 200 && r.data.ok, 'GET getSite returns 200/ok');
  const site = r.data.site;
  check(site.cabanas.length === 7, `7 cabanas (got ${site.cabanas.length})`);
  const pkgCount = site.cabanas.reduce((n, c) => n + c.packages.length, 0);
  check(pkgCount === 37, `37 packages (got ${pkgCount})`);
  const ranges = site.cabanas.map((c) => `${c.name}: ${c.priceFrom}–${c.priceTo}`).join(' | ');
  check(site.cabanas.find((c) => c.name === 'Cabana A').priceFrom === 10000
    && site.cabanas.find((c) => c.name === 'Cabana A').priceTo === 27000, `Cabana A range 10000–27000 (${ranges})`);
  check(site.cabanas.find((c) => c.name === 'Triple Cabana').priceFrom === 17000
    && site.cabanas.find((c) => c.name === 'Triple Cabana').priceTo === 28500, 'Triple Cabana range 17000–28500');
  check(site.cabanas.find((c) => c.name === 'DK 16 Private Pool').priceFrom === 22000
    && site.cabanas.find((c) => c.name === 'DK 16 Private Pool').priceTo === 43500, 'DK 16 range 22000–43500');
  check(site.cabanas.find((c) => c.name === 'ANJI 69 - Private Pool Cabana').priceFrom === 22000
    && site.cabanas.find((c) => c.name === 'ANJI 69 - Private Pool Cabana').priceTo === 43500, 'ANJI 69 range 22000–43500');
  const o29 = site.cabanas.find((c) => c.name === 'O29 VILLA (Superior Room - 01)');
  check(o29 && o29.priceFrom === 17500 && o29.priceTo === 29500 && o29.packages.length === 5
    && o29.images.length === 7 && o29.images[0].url === '/images/o29-1.jpg'
    && o29.images[6].url === '/images/o29-7.jpg',
    'O29 Villa range 17500–29500, 5 packages, 7 asset photos in order');
  const o29b = site.cabanas.find((c) => c.name === 'O29 VILLA (Superior Room - 02)');
  check(o29b && o29b.priceFrom === 17500 && o29b.priceTo === 29500 && o29b.packages.length === 5
    && o29b.images.length === 6 && o29b.images[0].url === '/images/o29b-1.jpg'
    && o29b.images[5].url === '/images/o29b-6.jpg'
    && !o29b.amenities.includes('Mini Fridge'),
    'O29 Room-02 range 17500–29500, 5 packages, 6 asset photos in order, no Mini Fridge');
  const o29c = site.cabanas.find((c) => c.name === 'O29 VILLA (Deluxe Room - 03)');
  check(o29c && o29c.priceFrom === 10000 && o29c.priceTo === 19500 && o29c.packages.length === 5
    && o29c.images.length === 4 && o29c.images[0].url === '/images/o29c-1.jpg'
    && o29c.images[3].url === '/images/o29c-4.jpg'
    && o29c.packages.find((p) => p.name === 'Room Only').price === 10000
    && o29c.packages.find((p) => p.name === 'Full Board').price === 19500,
    'O29 Room-03 range 10000–19500, 5 packages, 4 asset photos in order');
  const cabanaA = site.cabanas.find((c) => c.name === 'Cabana A');
  const cdo = cabanaA.packages.find((p) => p.name === 'Couple Day Outing');
  check(cdo && cdo.price === 13750 && cdo.checkIn === '9:00 AM' && cdo.checkOut === '5:00 PM',
    'Cabana A detail: Couple Day Outing Rs 13,750, 9:00 AM–5:00 PM');
  check(cabanaA.images.length === 10 && cabanaA.images[0].url === '/images/cabanaa-1.jpg'
    && cabanaA.images[9].url === '/images/cabanaa-10.jpg',
    'Cabana A has 10 original photos in order, cover /images/cabanaa-1.jpg');
  const photoCounts = Object.fromEntries(site.cabanas.map((c) => [c.name, c.images.length]));
  check(photoCounts['Triple Cabana'] === 9 && photoCounts['DK 16 Private Pool'] === 5
    && photoCounts['ANJI 69 - Private Pool Cabana'] === 7,
    `Original gallery counts Triple 9 / DK 16 5 / ANJI 69 7 (${JSON.stringify(photoCounts)})`);
  check(site.cabanas.every((c) => c.images.every((i) => !String(i.url).includes('placeholder'))),
    'No cabana gallery uses placeholder.svg');
  check(site.seedVersion === 4, 'Seeded site is seedVersion 4');

  // 1a. Migration: an already-deployed v1 site (single cover per cabana,
  // owner-edited phone + package price + an uploaded photo) upgrades to
  // the full original galleries without losing owner edits.
  const oldSite = JSON.parse(fs.readFileSync(path.join(tmp, 'site.json'), 'utf8'));
  delete oldSite.seedVersion;
  oldSite.settings.phone = '+94 77 111 2222';
  oldSite.cabanas.forEach((c) => { c.images = c.images.slice(0, 1); });
  oldSite.cabanas[1].images.push({ id: 999, kind: 'upload', ref: 'owner-upload.jpg', url: null });
  oldSite.cabanas[1].packages[0].price = 14000;
  fs.writeFileSync(path.join(tmp, 'site.json'), JSON.stringify(oldSite, null, 2));
  r = await get();
  const migrated = r.data.site;
  check(migrated.seedVersion === 4
    && migrated.cabanas.map((c) => c.images.filter((i) => i.kind === 'asset').length).join(',') === '9,10,5,7,7,6,4',
    'Migration restores full original galleries (9,10,5,7,7,6,4) on a v1 site');
  check(migrated.settings.phone === '+94 77 111 2222'
    && migrated.cabanas[1].packages[0].price === 14000,
    'Migration preserves owner phone and package-price edits');
  check(migrated.cabanas[1].images.some((i) => i.kind === 'upload' && i.ref === 'owner-upload.jpg'),
    'Migration keeps owner-uploaded photos after the originals');
  // 1a2. The live site as it stood on seedVersion 2 (4 cabanas, no O29)
  // upgrades to seedVersion 4 with all three O29 rooms added — this is
  // the exact state the live site was in after O29 was lost from live Blobs data.
  const v2Site = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'netlify/functions/seed.json'), 'utf8'));
  v2Site.seedVersion = 2;
  v2Site.cabanas = v2Site.cabanas.filter((c) => c.id !== 5 && c.id !== 6 && c.id !== 7);
  fs.writeFileSync(path.join(tmp, 'site.json'), JSON.stringify(v2Site, null, 2));
  r = await get();
  const upgraded = r.data.site;
  const o29Upgraded = upgraded.cabanas.find((c) => c.name === 'O29 VILLA (Superior Room - 01)');
  const o29bUpgraded = upgraded.cabanas.find((c) => c.name === 'O29 VILLA (Superior Room - 02)');
  const o29cUpgraded = upgraded.cabanas.find((c) => c.name === 'O29 VILLA (Deluxe Room - 03)');
  check(upgraded.seedVersion === 4 && upgraded.cabanas.length === 7 && o29Upgraded
    && o29Upgraded.priceFrom === 17500 && o29Upgraded.priceTo === 29500
    && o29Upgraded.packages.length === 5 && o29Upgraded.images.length === 7
    && o29bUpgraded && o29bUpgraded.priceFrom === 17500 && o29bUpgraded.priceTo === 29500
    && o29bUpgraded.packages.length === 5 && o29bUpgraded.images.length === 6
    && o29cUpgraded && o29cUpgraded.priceFrom === 10000 && o29cUpgraded.priceTo === 19500
    && o29cUpgraded.packages.length === 5 && o29cUpgraded.images.length === 4,
    'Migration adds missing O29 Rooms 01–03 (01: Rs 17,500–29,500, 7 photos; 02: Rs 17,500–29,500, 6 photos; 03: Rs 10,000–19,500, 4 photos) to a v2 site');
  // Restore pristine seed state for the remaining tests.
  const seed = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'netlify/functions/seed.json'), 'utf8'));
  fs.writeFileSync(path.join(tmp, 'site.json'), JSON.stringify(seed, null, 2));

  // 1b. Hidden admin login: no password is pre-set, writes need login.
  r = await post('authStatus', {}, null);
  check(r.data.ok && r.data.setupRequired === true && r.data.authenticated === false,
    'authStatus: setup required, not authenticated (no pre-set password)');
  r = await post('deleteCabana', { id: 2 }, null);
  check(r.status === 401 && r.data.ok === false, 'Unauthenticated write (deleteCabana) rejected with 401');
  r = await post('updateSettings', { settings: { phone: 'hacked' } }, 'not-a-real-token');
  check(r.status === 401, 'Write with a bogus token rejected with 401');
  r = await post('setupAdmin', { password: 'x'.repeat(5) }, null);
  check(r.status === 400, 'First-time setup rejects a password under 8 characters');
  r = await post('setupAdmin', { password: TEST_PW }, null);
  check(r.data.ok && typeof r.data.token === 'string' && r.data.token.length >= 20,
    'First-time setup creates the password and returns a session token');
  adminToken = r.data.token;
  check(!JSON.stringify(r.data).includes(TEST_PW) && !('passwordHash' in r.data),
    'Setup response never returns the password or its hash');
  r = await post('setupAdmin', { password: TEST_PW2 }, null);
  check(r.status === 409 && r.data.ok === false, 'Second first-time setup is refused (409)');
  r = await post('login', { password: TEST_PW + '-wrong' }, null);
  check(r.status === 401 && r.data.ok === false, 'Wrong password login rejected with 401');
  r = await post('authStatus', {});
  check(r.data.setupRequired === false && r.data.authenticated === true,
    'authStatus with token: set up and authenticated');
  // Stored auth must be hashed only.
  const authFile = JSON.parse(fs.readFileSync(path.join(tmp, 'admin-auth.json'), 'utf8'));
  check(authFile.passwordHash.startsWith('scrypt:') && !JSON.stringify(authFile).includes(TEST_PW),
    'Stored admin password is a salted scrypt hash only');
  check(!Object.keys(authFile.sessions || {}).includes(adminToken),
    'Stored session keys are hashed, not the raw token');

  // 2. Edit a package price -> range updates, then restore.
  r = await post('updatePackage', { cabanaId: 2, pkg: { ...cdo, price: 28000 } });
  check(r.data.ok && r.data.site.cabanas.find((c) => c.id === 2).priceTo === 28000,
    'Editing Couple Day Outing 13750 -> 28000 moves Cabana A range top to 28000');
  r = await post('updatePackage', { cabanaId: 2, pkg: { ...cdo, price: 13750 } });
  check(r.data.site.cabanas.find((c) => c.id === 2).priceTo === 27000,
    'Restoring Couple Day Outing to 13750 returns range top to 27000');
  // Honeymoon edit specifically:
  const honey = r.data.site.cabanas.find((c) => c.id === 2).packages.find((p) => p.name === 'Honeymoon Package');
  r = await post('updatePackage', { cabanaId: 2, pkg: { ...honey, price: 29000 } });
  check(r.data.site.cabanas.find((c) => c.id === 2).priceTo === 29000, 'Honeymoon 27000 -> 29000 moves range top to 29000');
  r = await post('updatePackage', { cabanaId: 2, pkg: { ...honey, price: 27000 } });
  check(r.data.site.cabanas.find((c) => c.id === 2).priceTo === 27000, 'Honeymoon restored to 27000, range back to 10000–27000');

  // 3. Add then remove a package on Triple Cabana.
  r = await post('createPackage', { cabanaId: 1, pkg: { name: 'Couple Day Outing', price: 15000, checkIn: '9:00 AM', checkOut: '5:00 PM', badge: '', perks: ['Welcome drink'] } });
  const triple = r.data.site.cabanas.find((c) => c.id === 1);
  check(triple.priceFrom === 15000 && triple.packages.length === 5, 'Adding a Rs 15,000 package moves Triple range bottom to 15000');
  const added = triple.packages.find((p) => p.name === 'Couple Day Outing');
  r = await post('deletePackage', { cabanaId: 1, packageId: added.id });
  const triple2 = r.data.site.cabanas.find((c) => c.id === 1);
  check(triple2.priceFrom === 17000 && triple2.packages.length === 4, 'Deleting it restores Triple range to 17000–28500');

  // 4. Settings edit persists.
  r = await post('updateSettings', { settings: { phone: '+94 77 000 0000' } });
  check(r.data.site.settings.phone === '+94 77 000 0000', 'Settings edit (phone) persists');
  r = await post('updateSettings', { settings: { phone: '+94 741168476' } });
  check(r.data.site.settings.phone === '+94 741168476', 'Phone restored to +94 741168476');

  // 5. Photo upload -> served by photo function -> delete.
  r = await post('uploadPhoto', { cabanaId: 2, filename: 'test.png', contentType: 'image/png', data: TINY_PNG });
  const cabA2 = r.data.site.cabanas.find((c) => c.id === 2);
  const up = cabA2.images.find((i) => i.kind === 'upload');
  check(Boolean(up) && cabA2.images.length === 11, 'Photo upload adds an image to Cabana A (10 originals + upload)');
  const key = up.ref;
  const pr = await call(photo.handler, { method: 'GET', query: { key } });
  check(pr.statusCode === 200 && (pr.headers['Content-Type'] === 'image/png' || pr.headers['Content-Type'] === 'image/jpeg') && pr.isBase64Encoded,
    'Photo function serves the uploaded image (200, image)');
  r = await post('deletePhoto', { cabanaId: 2, imageId: up.id });
  check(r.data.site.cabanas.find((c) => c.id === 2).images.length === 10, 'Deleting the uploaded photo restores the 10 originals');
  const pr2 = await call(photo.handler, { method: 'GET', query: { key } });
  check(pr2.statusCode === 404, 'Deleted photo no longer serves (404)');

  // 6. Create + reorder + delete a cabana.
  r = await post('createCabana', { cabana: { name: 'Test Cabana', tagline: 'Test', pax: 2, description: 'Test', amenities: [], packages: [{ name: 'Room Only', price: 5000, checkIn: '2:00 PM', checkOut: '12:00 PM (next day)', badge: '', perks: [] }] } });
  check(r.data.site.cabanas.length === 8 && r.data.site.cabanas[7].priceFrom === 5000, 'New cabana created with range from its package (5000)');
  const testId = r.data.site.cabanas[7].id;
  r = await post('moveCabana', { id: testId, direction: 'up' });
  check(r.data.site.cabanas[6].id === testId, 'Move cabana up reorders the list');
  r = await post('deleteCabana', { id: testId });
  check(r.data.site.cabanas.length === 7, 'Deleting the test cabana leaves 7 cabanas');

  // 7. Persistence across fresh loads (new handler call reads stored data).
  r = await get();
  check(r.data.site.cabanas.length === 7 && r.data.site.settings.phone === '+94 741168476',
    'Data persists across separate requests');

  // 8. Bad input is rejected, not stored.
  r = await post('updatePackage', { cabanaId: 2, pkg: { id: 1, name: 'Couple Day Outing', price: 'not-a-number' } });
  check(r.status === 400 && r.data.ok === false, 'Invalid package price is rejected with 400');

  // 8a. Add/save regressions (Clame: "when I add items, some don't get
  // saved — an error pops up"). Prices typed as people write them,
  // empty optional fields, duplicate names, special characters.
  r = await post('createPackage', { cabanaId: 1, pkg: { name: "Owner's Day Outing", price: '15,000', checkIn: '', checkOut: '', badge: '', perks: 'Welcome drink, Lunch' } });
  let pkg = r.data.site && r.data.site.cabanas.find((c) => c.id === 1).packages.find((x) => x.name === "Owner's Day Outing");
  check(r.data.ok && pkg && pkg.price === 15000 && pkg.checkIn === '2:00 PM' && pkg.checkOut === '12:00 PM (next day)' && pkg.perks.length === 2,
    'Add package with price "15,000", apostrophe and empty times saves with defaults');
  const commaPkgId = pkg.id;
  r = await post('createPackage', { cabanaId: '1', pkg: { name: 'Rs Prefix', price: 'Rs 16,500.00' } });
  pkg = r.data.site && r.data.site.cabanas.find((c) => c.id === 1).packages.find((x) => x.name === 'Rs Prefix');
  check(r.data.ok && pkg && pkg.price === 16500, 'Add package with price "Rs 16,500.00" and string cabanaId saves');
  const rsPkgId = pkg.id;
  r = await post('createPackage', { cabanaId: 1, pkg: { name: 'No Price', price: '' } });
  check(r.status === 400 && /valid price/.test(r.data.error), 'Add package with empty price gives a clear error, not Rs 0');
  r = await post('createPackage', { cabanaId: 1, pkg: { name: '', price: 1000 } });
  check(r.status === 400 && /package name/.test(r.data.error), 'Add package with empty name gives a clear error');
  r = await post('updatePackage', { cabanaId: 1, pkg: { id: commaPkgId, name: "Owner's Day Outing", price: 'Rs. 15,500', checkIn: '9:00 AM', checkOut: '5:00 PM', perks: ['Welcome drink'] } });
  pkg = r.data.site.cabanas.find((c) => c.id === 1).packages.find((x) => x.id === commaPkgId);
  check(pkg.price === 15500 && pkg.checkIn === '9:00 AM', 'Edit package price "Rs. 15,500" saves');
  r = await post('movePackage', { cabanaId: 1, packageId: commaPkgId, direction: 'up' });
  check(r.data.ok, 'Move package up saves');
  r = await post('deletePackage', { cabanaId: 1, packageId: commaPkgId });
  check(r.data.ok, 'Delete added package saves');
  r = await post('deletePackage', { cabanaId: 1, packageId: rsPkgId });
  check(r.data.ok && r.data.site.cabanas.find((c) => c.id === 1).packages.length === 4,
    'Deleting both added packages restores Triple to 4 packages');

  // New cabana: duplicate name, long/special text, empty optional fields,
  // packages without ids (ids must still be unique site-wide).
  const longDesc = "A quiet cabana — chef's BBQ, 100% privacy & \"starry\" nights. ".repeat(20);
  r = await post('createCabana', { cabana: { name: 'Cabana A', tagline: '', pax: '', description: longDesc, amenities: 'Hot Water, Tea Making Facilities', packages: [{ name: 'Room Only', price: '12,000' }, { name: 'Full Board', price: 'Rs 20,000' }] } });
  const dup = r.data.site && r.data.site.cabanas[r.data.site.cabanas.length - 1];
  const allPkgIds = r.data.site.cabanas.flatMap((c) => c.packages.map((x) => x.id));
  check(r.data.ok && dup.name === 'Cabana A' && dup.pax === 2 && dup.description === longDesc.trim()
    && dup.amenities.length === 2 && dup.priceFrom === 12000 && dup.priceTo === 20000,
    'Add cabana with duplicate name, long special-character text and comma prices saves');
  check(new Set(allPkgIds).size === allPkgIds.length, 'New cabana package ids are unique across the site');
  const dupId = dup.id;
  // Add a package + photo to the brand-new cabana, then save its details.
  r = await post('createPackage', { cabanaId: dupId, pkg: { name: 'Honeymoon', price: '30,000' } });
  check(r.data.ok && r.data.site.cabanas.find((c) => c.id === dupId).priceTo === 30000,
    'Add package to a newly added cabana saves and moves its range');
  r = await post('uploadPhoto', { cabanaId: dupId, filename: 'new cabana photo (1).png', contentType: '', data: TINY_PNG });
  const dupAfterPhoto = r.data.site && r.data.site.cabanas.find((c) => c.id === dupId);
  check(r.data.ok && dupAfterPhoto.images.length === 1 && dupAfterPhoto.images[0].kind === 'upload',
    'Upload photo with blank content type (some phones) to new cabana saves');
  r = await post('uploadPhoto', { cabanaId: dupId, filename: 'second.webp', contentType: 'image/webp', data: `data:image/webp;base64,${TINY_PNG}` });
  check(r.data.ok && r.data.site.cabanas.find((c) => c.id === dupId).images.length === 2,
    'Upload second photo as a data URL saves');
  const dupImages = r.data.site.cabanas.find((c) => c.id === dupId).images;
  r = await post('movePhoto', { cabanaId: dupId, imageId: dupImages[1].id, direction: 'up' });
  check(r.data.ok && r.data.site.cabanas.find((c) => c.id === dupId).images[0].id === dupImages[1].id,
    'Reorder photos on new cabana saves');
  r = await post('deletePhoto', { cabanaId: dupId, imageId: dupImages[1].id });
  check(r.data.ok && r.data.site.cabanas.find((c) => c.id === dupId).images.length === 1,
    'Remove photo from new cabana saves');
  r = await post('updateCabana', { cabana: { id: dupId, name: "Clame's New Cabana", tagline: 'Test', pax: 3, description: 'Updated', amenities: 'Hot Water', packages: r.data.site.cabanas.find((c) => c.id === dupId).packages } });
  check(r.data.ok && r.data.site.cabanas.find((c) => c.id === dupId).name === "Clame's New Cabana",
    'Save cabana details (apostrophe name) saves');
  r = await post('uploadPhoto', { cabanaId: dupId, filename: 'notes.txt', contentType: 'text/plain', data: Buffer.from('hello').toString('base64') });
  check(r.status === 400 && /JPG, PNG or WebP/.test(r.data.error), 'Uploading a non-photo gives a clear error');
  r = await post('deleteCabana', { id: dupId });
  check(r.data.ok && r.data.site.cabanas.length === 7, 'Delete the added cabana restores 7 cabanas');

  // Empty settings fields keep the saved values instead of wiping them.
  r = await post('updateSettings', { settings: { phone: '', email: '', whatsapp: '', address: '', receptionHours: '' } });
  check(r.data.ok && r.data.site.settings.phone === '+94 741168476' && r.data.site.settings.email === 'solaamithirigala@gmail.com',
    'Saving settings with empty fields keeps the existing contact details');
  r = await post('uploadSitePhoto', { which: 'hero', filename: 'hero.png', contentType: '', data: TINY_PNG });
  check(r.data.ok && (/photo\?key=site-hero-/.test(r.data.site.settings.heroUrl) || /^data:image\//.test(r.data.site.settings.heroUrl)),
    'Upload hero photo with blank content type saves');

  // 9. Change password, then logout invalidates the token.
  r = await post('changePassword', { currentPassword: TEST_PW + '-wrong', newPassword: TEST_PW2 });
  check(r.status === 401, 'Change password with wrong current password rejected');
  r = await post('changePassword', { currentPassword: TEST_PW, newPassword: TEST_PW2 });
  check(r.data.ok === true, 'Change password with correct current password succeeds');
  r = await post('login', { password: TEST_PW }, null);
  check(r.status === 401, 'Old password no longer logs in');
  r = await post('login', { password: TEST_PW2 }, null);
  check(r.data.ok && typeof r.data.token === 'string', 'New password logs in');
  const secondToken = r.data.token;
  r = await post('logout', {}, secondToken);
  check(r.data.ok === true, 'Logout succeeds');
  r = await post('updateSettings', { settings: { phone: 'hacked' } }, secondToken);
  check(r.status === 401, 'Logged-out token can no longer write (401)');
  r = await post('authStatus', {}, secondToken);
  check(r.data.authenticated === false, 'Logged-out token is not authenticated');
  // Original session still works for a final authenticated read of settings.
  r = await get();
  check(r.data.site.settings.phone === '+94 741168476', 'Site data untouched by rejected writes');


  // 10. Muse admin preview protocol ({ action, args } -> { data }):
  // the deployed frontend is the preview build, so its exact action
  // names/shapes must work on this same data. The admin password is
  // TEST_PW2 at this point (changed in section 9); adminToken is the
  // still-valid original session.
  async function preview(action, args) {
    const rr = await call(api.handler, { body: { action, args: args || {} } });
    return { status: rr.statusCode, data: JSON.parse(rr.body) };
  }
  r = await preview('getSiteData');
  check(r.status === 200 && r.data.data.cabanas.length === 7
    && r.data.data.cabanas.reduce((n, c) => n + c.packages.length, 0) === 37,
    'Preview getSiteData returns 7 cabanas / 37 packages in { data }');
  const pvCabA = r.data.data.cabanas.find((c) => c.name === 'Cabana A');
  check(pvCabA.priceFrom === 10000 && pvCabA.priceTo === 27000
    && pvCabA.images.length === 10
    && pvCabA.images[0].kind === 'asset' && pvCabA.images[0].ref === 'cabanaa-1.jpg'
    && pvCabA.images[0].url === null,
    'Preview Cabana A: Rs 10,000–27,000, 10 asset photos in order');
  check(r.data.data.settings.heroImageRef === 'hero.jpg'
    || /photo\?key=site-hero-/.test(r.data.data.settings.heroImageUrl || '')
    || /^data:image\//.test(r.data.data.settings.heroImageUrl || ''),
    'Preview settings carry hero image ref/url');
  r = await preview('getAdminAuthStatus', {});
  check(r.data.data.hasPassword === true && r.data.data.authenticated === false,
    'Preview getAdminAuthStatus: password set, no token = not authenticated');
  r = await preview('getAdminAuthStatus', { adminToken });
  check(r.data.data.authenticated === true,
    'Preview getAdminAuthStatus: existing Netlify session token still works');
  r = await preview('updateCabana', { id: 2, name: 'Cabana A', tagline: 'Double Occupancy', pax: 2, priceFrom: 10000, priceTo: 27000, description: 'x', amenities: [] });
  check(r.status === 401 && /log in as admin/.test(r.data.error),
    'Preview write without token rejected with "log in as admin" wording');
  r = await preview('loginAdmin', { password: TEST_PW2 + '-wrong' });
  check(r.status === 401 && /isn't right/.test(r.data.error),
    'Preview loginAdmin rejects wrong password');
  r = await preview('loginAdmin', { password: TEST_PW2 });
  check(r.data.data.ok === true && typeof r.data.data.token === 'string',
    'Preview loginAdmin with the existing password returns a token');
  const pvToken = r.data.data.token;
  // Create cabana -> package -> photo -> move/delete, preview shapes.
  r = await preview('createCabana', { adminToken: pvToken, name: 'Preview Test Cabana', tagline: 'Test', pax: 2, priceFrom: 20000, priceTo: null, description: 'A test cabana.', amenities: ['Hot Water'] });
  const pvCabId = r.data.data && r.data.data.id;
  check(Boolean(pvCabId), 'Preview createCabana returns the new id');
  r = await preview('createPackage', { adminToken: pvToken, cabanaId: pvCabId, name: 'Room Only', price: 20000, checkIn: '2:00 PM', checkOut: '12:00 PM (next day)', perks: ['Welcome drink'], badge: '' });
  const pvPkgId = r.data.data && r.data.data.id;
  check(Boolean(pvPkgId), 'Preview createPackage returns the new id');
  r = await preview('updatePackage', { adminToken: pvToken, id: pvPkgId, name: 'Room Only', price: 21000, checkIn: '2:00 PM', checkOut: '12:00 PM (next day)', perks: ['Welcome drink'], badge: '' });
  check(r.data.data.ok === true, 'Preview updatePackage by package id saves');
  r = await preview('getSiteData');
  const pvCab = r.data.data.cabanas.find((c) => c.id === pvCabId);
  check(pvCab.priceFrom === 21000 && pvCab.priceTo === 21000 && pvCab.packages.length === 1,
    'Preview package edit moves the cabana price range');
  r = await preview('uploadCabanaPhoto', { adminToken: pvToken, cabanaId: pvCabId, dataBase64: TINY_PNG, mimeType: 'image/png' });
  const pvImgId = r.data.data && r.data.data.id;
  check(Boolean(pvImgId), 'Preview uploadCabanaPhoto returns the new image id');
  r = await preview('getSiteData');
  const pvImg = r.data.data.cabanas.find((c) => c.id === pvCabId).images[0];
  check(pvImg.kind === 'blob' && (/photo\?key=/.test(pvImg.url) || /^data:image\//.test(pvImg.url)),
    'Preview uploaded photo presented as kind "blob" with a photo URL');
  r = await preview('deleteCabanaPhoto', { adminToken: pvToken, imageId: pvImgId });
  check(r.data.data.ok === true, 'Preview deleteCabanaPhoto by image id saves');
  r = await preview('updateSettings', { adminToken: pvToken, phone: '+94 741168476', email: 'solaamithirigala@gmail.com', whatsapp: '94741168476', address: 'Sola Amithirigala, Halgahahena, Udakanugala, Amithirigala, Sri Lanka', receptionHours: '08AM - 09PM' });
  check(r.data.data.ok === true, 'Preview updateSettings saves contact details');
  r = await preview('deletePackage', { adminToken: pvToken, id: pvPkgId });
  check(r.data.data.ok === true, 'Preview deletePackage by package id saves');
  r = await preview('deleteCabana', { adminToken: pvToken, id: pvCabId });
  check(r.data.data.ok === true, 'Preview deleteCabana saves');
  r = await preview('getSiteData');
  check(r.data.data.cabanas.length === 7, 'Preview test cabana cleaned up, back to 7 cabanas');
  r = await preview('logoutAdmin', { adminToken: pvToken });
  check(r.data.data.ok === true, 'Preview logoutAdmin succeeds');
  r = await preview('getAdminAuthStatus', { adminToken: pvToken });
  check(r.data.data.authenticated === false, 'Preview logged-out token is not authenticated');

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\n${pass} passed, ${fail} failed.`);
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('Test crashed:', e);
  process.exit(1);
});
