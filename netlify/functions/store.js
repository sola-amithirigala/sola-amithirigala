// Shared persistence for the Sola Amithirigala Netlify site.
//
// Production (Netlify): data lives in Netlify Blobs — no database, no
// credentials needed. Site JSON goes in the "sola-site" store, uploaded
// photos in the "sola-photos" store. Blobs are enabled automatically for
// Netlify sites that use Functions; the first request seeds the store
// from seed.json, and later requests never overwrite owner edits.
//
// Local development / testing (no Netlify context): falls back to JSON
// files under SOLA_DATA_DIR (default: the OS temp dir), so the same code
// can be exercised with plain `node`.
const fs = require('fs');
const path = require('path');
const os = require('os');

const SEED = require('./seed.json');

const LOCAL_DIR = process.env.SOLA_DATA_DIR || path.join(os.tmpdir(), 'sola-netlify-data');

let blobs = null;
try {
  // eslint-disable-next-line global-require
  blobs = require('@netlify/blobs');
} catch (e) {
  blobs = null;
}

function clone(x) {
  return JSON.parse(JSON.stringify(x));
}

function ensureLocal() {
  fs.mkdirSync(path.join(LOCAL_DIR, 'photos'), { recursive: true });
}

let warnedNoBlobs = false;
async function blobStore(name) {
  if (!blobs) return null;
  try {
    return blobs.getStore(name);
  } catch (e) {
    // Outside Netlify (local dev/tests) there is no Blobs context; the
    // local-file fallback below is used instead. Log once per process.
    if (!warnedNoBlobs) {
      warnedNoBlobs = true;
      console.error('Netlify Blobs unavailable, using local fallback:', e.message);
    }
    return null;
  }
}

// ---- Site JSON -----------------------------------------------------------

// Seed-version migration. Version 2 restores the full original photo
// galleries (Triple 9, Cabana A 10, DK 16 5, ANJI 69 7) on sites that
// were already deployed with the old single-cover galleries. Version 3
// adds O29 VILLA (Superior Room - 01) — the owner's fifth cabana, which
// lived only in live Blobs data and was lost from the live site after a
// re-deploy re-seeded from the old 4-cabana seed — so it can never be
// wiped by a re-seed again. Version 4 adds the other two O29 rooms the
// owner sent the same evening: Superior Room - 02 (same prices as Room-01)
// and Deluxe Room - 03 (lower prices, Rs 10,000–19,500). It only replaces each seeded cabana's asset
// gallery with the original order, and inserts any seeded cabana that is
// missing entirely; owner-uploaded photos are kept after the originals,
// and prices, packages, settings edits, owner-added cabanas and the admin
// password (stored separately) are never touched. Runs once: the result
// is stamped with the seed version.
function migrateSite(data) {
  if (!data || typeof data !== 'object') return { data, changed: false };
  if (Number(data.seedVersion || 1) >= Number(SEED.seedVersion || 1)) {
    return { data, changed: false };
  }
  const out = clone(data);
  out.cabanas = out.cabanas || [];
  let nextUploadId = 1000;
  (SEED.cabanas || []).forEach((seedCabana) => {
    const cabana = out.cabanas.find((c) => c.id === seedCabana.id)
      || out.cabanas.find((c) => c.name === seedCabana.name);
    if (!cabana) {
      // Seeded cabana missing from stored data (e.g. O29 Villa, added
      // to the seed after the site was already live): add it verbatim.
      out.cabanas.push(clone(seedCabana));
      return;
    }
    const uploads = (cabana.images || [])
      .filter((img) => img && img.kind === 'upload')
      .map((img) => ({ ...img, id: nextUploadId++ }));
    cabana.images = [...clone(seedCabana.images || []), ...uploads];
  });
  out.settings = out.settings || {};
  if (!out.settings.heroImageUrl) out.settings.heroImageRef = SEED.settings.heroImageRef;
  if (!out.settings.aboutImageUrl) out.settings.aboutImageRef = SEED.settings.aboutImageRef;
  out.seedVersion = SEED.seedVersion;
  return { data: out, changed: true };
}

async function loadSite() {
  const store = await blobStore('sola-site');
  if (store) {
    try {
      const data = await store.get('site', { type: 'json' });
      if (data) {
        const migrated = migrateSite(data);
        if (migrated.changed) await store.setJSON('site', migrated.data);
        return migrated.data;
      }
      await store.setJSON('site', SEED);
      return clone(SEED);
    } catch (e) {
      console.error('Blobs read/seed failed, using local fallback:', e.message);
    }
  }
  ensureLocal();
  const p = path.join(LOCAL_DIR, 'site.json');
  if (fs.existsSync(p)) {
    const migrated = migrateSite(JSON.parse(fs.readFileSync(p, 'utf8')));
    if (migrated.changed) fs.writeFileSync(p, JSON.stringify(migrated.data, null, 2));
    return migrated.data;
  }
  fs.writeFileSync(p, JSON.stringify(SEED, null, 2));
  return clone(SEED);
}

async function saveSite(data) {
  const store = await blobStore('sola-site');
  if (store) {
    try {
      await store.setJSON('site', data);
      return;
    } catch (e) {
      console.error('Blobs write failed, using local fallback:', e.message);
    }
  }
  ensureLocal();
  fs.writeFileSync(path.join(LOCAL_DIR, 'site.json'), JSON.stringify(data, null, 2));
}

// ---- Admin auth (hashed password + hashed session tokens only) --------
// Stored separately from site data so it can never leak in presentSite().
// No password exists until the owner creates one on first login; nothing
// is seeded here.
async function loadAuth() {
  const store = await blobStore('sola-site');
  if (store) {
    try {
      const data = await store.get('admin-auth', { type: 'json' });
      if (data) return data;
      return null;
    } catch (e) {
      console.error('Blobs auth read failed, using local fallback:', e.message);
    }
  }
  ensureLocal();
  const p = path.join(LOCAL_DIR, 'admin-auth.json');
  if (fs.existsSync(p)) {
    try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return null; }
  }
  return null;
}

async function saveAuth(data) {
  const store = await blobStore('sola-site');
  if (store) {
    try {
      await store.setJSON('admin-auth', data);
      return;
    } catch (e) {
      console.error('Blobs auth write failed, using local fallback:', e.message);
    }
  }
  ensureLocal();
  fs.writeFileSync(path.join(LOCAL_DIR, 'admin-auth.json'), JSON.stringify(data, null, 2));
}

// ---- Uploaded photos -----------------------------------------------------

async function savePhoto(key, buffer, contentType) {
  const store = await blobStore('sola-photos');
  if (!store) {
    // Local dev/tests only: no Blobs context, so keep the file locally.
    ensureLocal();
    fs.writeFileSync(path.join(LOCAL_DIR, 'photos', key), buffer);
    fs.writeFileSync(path.join(LOCAL_DIR, 'photos', `${key}.meta.json`), JSON.stringify({ contentType }));
    return true;
  }
  // Best effort only: the photo function on this site has no Blobs
  // context in production (its logs show "Netlify Blobs unavailable"),
  // so a Blobs-only photo is lost even when this write looks fine.
  // Uploaded photos are therefore ALSO embedded in the site data
  // (see dataUrl in api.js), which is served by the api function and
  // does persist. Never throw here, and never fall back to a local
  // temp file that disappears with the function container.
  try {
    await store.set(key, buffer, { contentType });
    await store.setJSON(`${key}.meta`, { contentType });
    const check = await store.get(key, { type: 'arrayBuffer' }).catch(() => null);
    return Boolean(check && check.byteLength);
  } catch (e) {
    console.error('Blobs photo write failed (photo is still stored in site data):', e.message);
    return false;
  }
}

async function getPhoto(key) {
  const store = await blobStore('sola-photos');
  if (store) {
    try {
      const buf = await store.get(key, { type: 'arrayBuffer' });
      if (buf) {
        const meta = await store.get(`${key}.meta`, { type: 'json' }).catch(() => null);
        return { buffer: Buffer.from(buf), contentType: (meta && meta.contentType) || 'image/jpeg' };
      }
    } catch (e) {
      console.error('Blobs photo read failed, using local fallback:', e.message);
    }
  }
  const p = path.join(LOCAL_DIR, 'photos', key);
  if (!fs.existsSync(p)) return null;
  let contentType = 'image/jpeg';
  const metaPath = `${p}.meta.json`;
  if (fs.existsSync(metaPath)) {
    try { contentType = JSON.parse(fs.readFileSync(metaPath, 'utf8')).contentType || contentType; } catch (e) { /* ignore */ }
  }
  return { buffer: fs.readFileSync(p), contentType };
}

async function deletePhoto(key) {
  const store = await blobStore('sola-photos');
  if (store) {
    try { await store.delete(key); } catch (e) { /* ignore */ }
    try { await store.delete(`${key}.meta`); } catch (e) { /* ignore */ }
  }
  const p = path.join(LOCAL_DIR, 'photos', key);
  try { if (fs.existsSync(p)) fs.unlinkSync(p); } catch (e) { /* ignore */ }
  try { if (fs.existsSync(`${p}.meta.json`)) fs.unlinkSync(`${p}.meta.json`); } catch (e) { /* ignore */ }
}

// ---- Uploaded-photo size -------------------------------------------------
// Uploaded photos are embedded in the site data as base64 data URLs, and
// Netlify rejects function responses over 6 MB. A few phone photos at
// 2048px / quality 0.85 are ~1 MB each, so the whole site can grow past
// that limit and then no page can load its data at all. Shrink embedded
// photos to at most 1200px at JPEG quality 65 (still sharp on a cabana
// card and detail gallery) so the site stays well under the limit.

function dataUrlBytes(s) {
  if (typeof s !== 'string' || !s.startsWith('data:')) return 0;
  const comma = s.indexOf(',');
  return comma >= 0 ? s.length - comma - 1 : s.length;
}

function embeddedPhotoBytes(site) {
  let total = 0;
  (site.cabanas || []).forEach((c) => {
    (c.images || []).forEach((img) => {
      total += dataUrlBytes(img.dataUrl) + dataUrlBytes(img.url);
    });
  });
  total += dataUrlBytes(site.settings && site.settings.heroImageUrl);
  total += dataUrlBytes(site.settings && site.settings.aboutImageUrl);
  return total;
}

async function compressPhotoBuffer(buffer) {
  let Jimp;
  try {
    // eslint-disable-next-line global-require
    Jimp = require('jimp');
  } catch (e) {
    return null;
  }
  try {
    const img = await Jimp.read(buffer);
    if (img.bitmap.width > 1200 || img.bitmap.height > 1200) {
      img.resize(1200, Jimp.AUTO);
    }
    return await img.quality(65).getBufferAsync(Jimp.MIME_JPEG);
  } catch (e) {
    console.error('Photo compression failed, keeping the original:', e.message);
    return null;
  }
}

// Shrink every embedded uploaded photo in the site (cabana galleries and
// hero/about) in place. Returns { photos, beforeBytes, afterBytes }.
async function compressUploadedPhotos(site) {
  let photos = 0;
  let beforeBytes = 0;
  let afterBytes = 0;
  async function shrink(dataUrl) {
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image')) return dataUrl;
    const comma = dataUrl.indexOf(',');
    if (comma < 0) return dataUrl;
    const original = Buffer.from(dataUrl.slice(comma + 1), 'base64');
    beforeBytes += original.length;
    const shrunk = await compressPhotoBuffer(original);
    if (!shrunk) {
      afterBytes += original.length;
      return dataUrl;
    }
    photos += 1;
    afterBytes += shrunk.length;
    return `data:image/jpeg;base64,${shrunk.toString('base64')}`;
  }
  for (const cabana of site.cabanas || []) {
    for (const img of cabana.images || []) {
      if (img.dataUrl && img.dataUrl.startsWith('data:image')) {
        img.dataUrl = await shrink(img.dataUrl);
        img.url = img.dataUrl;
      } else if (img.url && img.url.startsWith('data:image')) {
        img.url = await shrink(img.url);
        img.dataUrl = img.url;
      }
    }
  }
  if (site.settings) {
    if (site.settings.heroImageUrl) site.settings.heroImageUrl = await shrink(site.settings.heroImageUrl);
    if (site.settings.aboutImageUrl) site.settings.aboutImageUrl = await shrink(site.settings.aboutImageUrl);
  }
  return { photos, beforeBytes, afterBytes };
}

// ---- Presentation helpers ------------------------------------------------

// Resolve a stored image record to a URL the browser can load.
// Seeded photos are static files under /images; uploaded photos are
// embedded in the site data as a data URL (img.dataUrl), because the
// photo function has no Blobs context on this site and cannot serve
// Blobs photos. The photo-function URL is kept only as a fallback
// for older image records that have no embedded data.
function imageUrl(img) {
  if (img.dataUrl) return img.dataUrl;
  if (img.url && img.url.startsWith('data:')) return img.url;
  if (img.url) return img.url;
  if (img.kind === 'asset') return `/images/${img.ref}`;
  return `/.netlify/functions/photo?key=${encodeURIComponent(img.ref)}`;
}

// Return a deep copy of the site with every image URL resolved, so the
// frontend never has to know where a photo lives.
function presentSite(site) {
  const out = clone(site);
  out.cabanas.forEach((c) => {
    c.images.forEach((img) => {
      img.url = imageUrl(img);
      // An uploaded photo is stored as one large base64 data URL. Keep only
      // one copy of it in the response: Netlify rejects function responses
      // over 6 MB, and carrying both `url` and `dataUrl` pushed the
      // response over that limit once a phone photo was uploaded.
      if (img.url && img.url.startsWith('data:')) delete img.dataUrl;
    });
  });
  out.settings.heroUrl = out.settings.heroImageUrl || `/images/${out.settings.heroImageRef || 'hero.jpg'}`;
  out.settings.aboutUrl = out.settings.aboutImageUrl || `/images/${out.settings.aboutImageRef || 'about.jpg'}`;
  return out;
}

// The card range always comes from the package prices.
function recomputeRange(cabana) {
  if (cabana.packages && cabana.packages.length) {
    const prices = cabana.packages.map((p) => Number(p.price)).filter((n) => Number.isFinite(n));
    if (prices.length) {
      cabana.priceFrom = Math.min(...prices);
      cabana.priceTo = Math.max(...prices);
    }
  }
  return cabana;
}

module.exports = {
  SEED, clone, migrateSite, loadSite, saveSite, loadAuth, saveAuth, savePhoto, getPhoto, deletePhoto,
  presentSite, recomputeRange, embeddedPhotoBytes, compressPhotoBuffer, compressUploadedPhotos,
};
