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
// were already deployed with the old single-cover galleries. It only
// replaces each seeded cabana's asset gallery with the original order;
// owner-uploaded photos are kept after the originals, and prices,
// packages, settings edits and the admin password (stored separately)
// are never touched. Runs once: the result is stamped seedVersion 2.
function migrateSite(data) {
  if (!data || typeof data !== 'object') return { data, changed: false };
  if (Number(data.seedVersion || 1) >= Number(SEED.seedVersion || 1)) {
    return { data, changed: false };
  }
  const out = clone(data);
  let nextUploadId = 1000;
  (SEED.cabanas || []).forEach((seedCabana) => {
    const cabana = (out.cabanas || []).find((c) => c.id === seedCabana.id)
      || (out.cabanas || []).find((c) => c.name === seedCabana.name);
    if (!cabana) return;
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
  if (store) {
    // Production: the photo MUST land in Blobs. The old code silently
    // fell back to a local temp file when the Blobs write failed, so
    // Manage reported success, the site JSON (which did save to Blobs)
    // kept a reference to the photo, but the photo itself was lost
    // when that function container went away — the exact broken-image
    // bug seen on the live O29 VILLA cabana. Never fall back silently:
    // write, read it back from Blobs, and throw if it is not there.
    await store.set(key, buffer, { contentType });
    await store.setJSON(`${key}.meta`, { contentType });
    const check = await store.get(key, { type: 'arrayBuffer' }).catch(() => null);
    if (!check || !check.byteLength) {
      throw new Error('Photo did not save to storage. Please try uploading it again.');
    }
    return;
  }
  ensureLocal();
  fs.writeFileSync(path.join(LOCAL_DIR, 'photos', key), buffer);
  fs.writeFileSync(path.join(LOCAL_DIR, 'photos', `${key}.meta.json`), JSON.stringify({ contentType }));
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

// ---- Presentation helpers ------------------------------------------------

// Resolve a stored image record to a URL the browser can load.
// Seeded photos are static files under /images; uploaded photos are
// served by the photo function from Blobs.
function imageUrl(img) {
  if (img.url) return img.url;
  if (img.kind === 'asset') return `/images/${img.ref}`;
  return `/.netlify/functions/photo?key=${encodeURIComponent(img.ref)}`;
}

// Return a deep copy of the site with every image URL resolved, so the
// frontend never has to know where a photo lives.
function presentSite(site) {
  const out = clone(site);
  out.cabanas.forEach((c) => {
    c.images.forEach((img) => { img.url = imageUrl(img); });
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
  presentSite, recomputeRange,
};
