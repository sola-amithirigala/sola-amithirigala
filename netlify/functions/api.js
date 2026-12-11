// Sola Amithirigala — admin API as a Netlify Function.
// Persistence: Netlify Blobs (see store.js). No external database.
//
// The frontend is the Muse admin preview build itself (see
// scripts/sync-preview.js), so the main protocol is the preview's:
//   POST /actions  { action, args }  ->  { data }  or  { error }
// (/actions is rewritten to this function in netlify.toml.) The preview
// action names/shapes (getSiteData, loginAdmin, createCabana, …) are
// answered by handlePreviewAction below on top of the same Blobs data,
// so prices, uploaded photos and the admin password carry over.
//
// The older protocol is kept working too:
//   GET  /.netlify/functions/api?action=get        -> { ok, site }
//   POST /.netlify/functions/api  { action, ... }  -> { ok, site } after the change
//
// Auth actions: authStatus, setupAdmin, login, logout, changePassword.
// Every write action below requires a valid admin session token
// (Authorization: Bearer <token>); unauthenticated writes are rejected.
// Write actions: updateSettings, createCabana, updateCabana, deleteCabana,
// moveCabana, createPackage, updatePackage, deletePackage, movePackage,
// uploadPhoto, deletePhoto, movePhoto, uploadSitePhoto.
const crypto = require('crypto');
const {
  loadSite, saveSite, loadAuth, saveAuth, savePhoto, deletePhoto, presentSite, recomputeRange, clone,
  embeddedPhotoBytes, compressPhotoBuffer, compressUploadedPhotos,
} = require('./store');

const MAX_PHOTO_BYTES = 5 * 1024 * 1024; // 5 MB per upload

function json(statusCode, obj) {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    body: JSON.stringify(obj),
  };
}

function bad(msg) {
  return json(400, { ok: false, error: msg });
}

function move(arr, idx, direction) {
  const j = direction === 'up' ? idx - 1 : idx + 1;
  if (idx < 0 || j < 0 || j >= arr.length) return false;
  [arr[idx], arr[j]] = [arr[j], arr[idx]];
  return true;
}

function nextId(items) {
  return items.reduce((m, it) => Math.max(m, Number(it.id) || 0), 0) + 1;
}

function cleanStr(v, fallback = '') {
  const out = typeof v === 'string' ? v.trim() : (v == null ? '' : String(v).trim());
  // An empty field means "leave it as it was" when a fallback is given
  // (settings, check-in/out times, photo type) instead of wiping the value.
  return out || fallback;
}

// Prices are often typed the way people write them: "15,000", "Rs 15,000",
// "Rs. 15000.00". Accept those; reject empty/non-numeric/negative values
// instead of silently saving Rs 0.
function parsePrice(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
  if (typeof v !== 'string') return NaN;
  const cleaned = v.trim().replace(/^(?:rs\.?|lkr)\s*/i, '').replace(/[\s,]/g, '');
  if (!cleaned || !/^\d+(?:\.\d{1,2})?$/.test(cleaned)) return NaN;
  return Number(cleaned);
}

function cleanList(v) {
  if (Array.isArray(v)) return v.map((s) => cleanStr(s)).filter(Boolean);
  if (typeof v === 'string') return v.split(/[,\n;]/).map((s) => s.trim()).filter(Boolean);
  return [];
}

function ValidationError(msg) {
  const e = new Error(msg);
  e.status = 400;
  return e;
}

function cleanPackage(p, id) {
  p = p && typeof p === 'object' ? p : {};
  const price = parsePrice(p.price);
  if (!cleanStr(p.name)) throw ValidationError('Please enter a package name.');
  if (!Number.isFinite(price) || price < 0 || price > 10000000) {
    throw ValidationError(`Please enter a valid price for "${cleanStr(p.name)}" (for example 15000 or 15,000).`);
  }
  return {
    id,
    name: cleanStr(p.name),
    price,
    checkIn: cleanStr(p.checkIn, '2:00 PM'),
    checkOut: cleanStr(p.checkOut, '12:00 PM (next day)'),
    badge: cleanStr(p.badge),
    perks: cleanList(p.perks),
  };
}

function cleanCabana(c, id) {
  c = c && typeof c === 'object' ? c : {};
  if (!cleanStr(c.name)) throw ValidationError('Please enter a cabana name.');
  const packages = Array.isArray(c.packages) ? c.packages : [];
  const cabana = {
    id,
    name: cleanStr(c.name),
    tagline: cleanStr(c.tagline),
    pax: Math.min(50, Math.max(1, parseInt(c.pax, 10) || 2)),
    description: cleanStr(c.description),
    amenities: cleanList(c.amenities),
    images: Array.isArray(c.images) ? c.images : [],
    packages: [],
    priceFrom: parsePrice(c.priceFrom) || 0,
    priceTo: parsePrice(c.priceTo) || 0,
  };
  const usedPkgIds = new Set();
  let fallbackPkgId = 1000;
  cabana.packages = packages.map((p) => {
    let pid = Number(p && p.id) || 0;
    if (!pid || usedPkgIds.has(pid)) {
      do { fallbackPkgId += 1; } while (usedPkgIds.has(fallbackPkgId));
      pid = fallbackPkgId;
    }
    usedPkgIds.add(pid);
    return cleanPackage(p, pid);
  });
  recomputeRange(cabana);
  return cabana;
}

function sanitizeFilename(name) {
  return cleanStr(name, 'photo.jpg').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80) || 'photo.jpg';
}

// Accept a photo however the browser sends it: raw base64 or a data URL,
// with a missing/blank content type (some phones/browsers send none).
// The type is then worked out from the file name / image bytes.
function decodePhoto(body) {
  let data = typeof body.data === 'string' ? body.data.trim() : '';
  let contentType = cleanStr(body.contentType).toLowerCase();
  const dataUrl = data.match(/^data:([^;,]+)?(;base64)?,(.*)$/s);
  if (dataUrl) {
    if (!contentType && dataUrl[1]) contentType = dataUrl[1].toLowerCase();
    data = dataUrl[3] || '';
  }
  const buffer = Buffer.from(data.replace(/\s/g, ''), 'base64');
  if (!contentType || contentType === 'application/octet-stream') {
    const ext = cleanStr(body.filename).toLowerCase().split('.').pop();
    contentType = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif', heic: 'image/heic', heif: 'image/heif' }[ext] || '';
    if (!contentType && buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8) contentType = 'image/jpeg';
    if (!contentType && buffer.length > 4 && buffer[0] === 0x89 && buffer[1] === 0x50) contentType = 'image/png';
    if (!contentType && buffer.length > 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') contentType = 'image/webp';
  }
  return { buffer, contentType };
}

function photoError(buffer, contentType) {
  if (!buffer.length) return 'That photo could not be read. Please choose the photo again.';
  if (buffer.length > MAX_PHOTO_BYTES) return 'That photo is too large. Please choose a photo under 5 MB.';
  if (!contentType.startsWith('image/') || contentType === 'image/svg+xml') {
    return 'Please choose a JPG, PNG or WebP photo.';
  }
  return '';
}


// ---- Admin auth -----------------------------------------------------------
// Only a salted scrypt hash of the password and SHA-256 hashes of session
// tokens are stored (see store.js loadAuth/saveAuth). The password and its
// hash are never logged or returned. There is no default password: the
// owner creates one on first use via setupAdmin, which refuses to run
// again once a password exists.
const SESSION_MS = 7 * 24 * 60 * 60 * 1000;

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt:${salt.toString('base64')}:${hash.toString('base64')}`;
}

function verifyPassword(password, stored) {
  try {
    const [scheme, saltB64, hashB64] = String(stored || '').split(':');
    if (scheme !== 'scrypt' || !saltB64 || !hashB64) return false;
    const expected = Buffer.from(hashB64, 'base64');
    const actual = crypto.scryptSync(password, Buffer.from(saltB64, 'base64'), expected.length, { N: 16384, r: 8, p: 1 });
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch (e) {
    return false;
  }
}

function tokenHash(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function bearerToken(event, body) {
  const headers = event.headers || {};
  const auth = headers.authorization || headers.Authorization || '';
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) return auth.slice(7).trim();
  return typeof body.authToken === 'string' ? body.authToken : '';
}

function pruneSessions(auth) {
  const now = Date.now();
  auth.sessions = auth.sessions || {};
  Object.keys(auth.sessions).forEach((k) => {
    if (!auth.sessions[k] || auth.sessions[k] < now) delete auth.sessions[k];
  });
  return auth;
}

async function currentAuth(event, body) {
  const auth = await loadAuth();
  if (!auth || !auth.passwordHash) return { auth: null, authenticated: false, token: '' };
  pruneSessions(auth);
  const token = bearerToken(event, body);
  const authenticated = Boolean(token && auth.sessions[tokenHash(token)]);
  return { auth, authenticated, token };
}

async function startSession(auth) {
  pruneSessions(auth);
  const token = crypto.randomBytes(32).toString('base64url');
  auth.sessions[tokenHash(token)] = Date.now() + SESSION_MS;
  await saveAuth(auth);
  return token;
}

function validNewPassword(password) {
  return typeof password === 'string' && password.length >= 8 && password.length <= 200;
}


// ---- Muse admin preview protocol ----------------------------------------
// The deployed frontend is the preview build, which POSTs
// { action, args } to ./actions and expects { data } on success or
// { error } on failure. These handlers mirror the preview server
// actions (same names, argument shapes, results and error wording) on
// top of this site's existing Blobs data: seeded/owner-edited cabanas,
// packages, prices, uploaded photos, settings and the admin password
// are all preserved. Image records stored as kind "upload" are
// presented as the preview's kind "blob" with a photo-function URL;
// "asset" photos keep their ref, which the bundle resolves to
// /images/<ref>.

const PREVIEW_ACTIONS = new Set([
  'getSiteData', 'getAdminAuthStatus', 'setupAdminPassword', 'loginAdmin',
  'logoutAdmin', 'changeAdminPassword', 'seedInitialContent',
  'seedCabanaAPackages', 'createCabana', 'updateCabana', 'deleteCabana',
  'moveCabana', 'uploadCabanaPhoto', 'deleteCabanaPhoto',
  'moveCabanaPhoto', 'createPackage', 'updatePackage', 'deletePackage',
  'movePackage', 'updateSettings', 'uploadSitePhoto', 'compressUploadedPhotos',
]);

function previewOk(data) {
  return json(200, { data });
}

function previewError(status, message) {
  return json(status, { error: message });
}

function presentPreviewSite(site) {
  const s = site.settings || {};
  const settingImage = (url, ref, fallbackRef) => (url
    ? { url, ref: ref || null }
    : { url: null, ref: ref || fallbackRef });
  const hero = settingImage(s.heroImageUrl, s.heroImageRef, 'hero.jpg');
  const about = settingImage(s.aboutImageUrl, s.aboutImageRef, 'about.jpg');
  return {
    cabanas: (site.cabanas || []).map((c) => ({
      id: c.id,
      name: c.name,
      tagline: c.tagline || '',
      pax: c.pax,
      priceFrom: c.priceFrom,
      priceTo: c.priceTo == null || c.priceTo === 0 ? null : c.priceTo,
      description: c.description || '',
      amenities: c.amenities || [],
      images: (c.images || []).map((img) => (img.kind === 'asset'
        ? { id: img.id, kind: 'asset', ref: img.ref, url: null }
        : {
          id: img.id,
          kind: 'blob',
          ref: img.ref,
          url: img.dataUrl || img.url || `/.netlify/functions/photo?key=${encodeURIComponent(img.ref)}`,
        })),
      packages: (c.packages || []).map((p) => ({
        id: p.id,
        name: p.name,
        price: p.price,
        checkIn: p.checkIn || '',
        checkOut: p.checkOut || '',
        perks: p.perks || [],
        badge: p.badge || '',
      })),
    })),
    settings: {
      heroImageUrl: hero.url,
      heroImageRef: hero.ref,
      aboutImageUrl: about.url,
      aboutImageRef: about.ref,
      phone: s.phone || '',
      email: s.email || '',
      whatsapp: s.whatsapp || '',
      address: s.address || '',
      receptionHours: s.receptionHours || '',
    },
  };
}

// Field validation mirroring the preview server schemas.
function previewStr(v, max, label) {
  const out = typeof v === 'string' ? v.trim() : '';
  if (out.length > max) throw ValidationError(`${label} is too long.`);
  return out;
}

function previewList(v, maxItem, label) {
  if (!Array.isArray(v)) return [];
  const out = v.map((x) => previewStr(x, maxItem, label)).filter(Boolean);
  if (out.length > 30) throw ValidationError(`Please keep ${label} to 30 lines or fewer.`);
  return out;
}

function previewInt(v, min, max, label) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw ValidationError(`Please enter a valid ${label}.`);
  }
  return n;
}

function previewCabanaFields(args) {
  const name = previewStr(args.name, 120, 'Cabana name');
  if (!name) throw ValidationError('Give the cabana a name');
  return {
    name,
    tagline: previewStr(args.tagline, 120, 'Tagline'),
    pax: previewInt(args.pax, 1, 30, 'number of guests'),
    priceFrom: previewInt(args.priceFrom, 0, 100000000, 'price'),
    priceTo: args.priceTo == null
      ? null
      : previewInt(args.priceTo, 0, 100000000, 'price'),
    description: previewStr(args.description, 3000, 'Description'),
    amenities: previewList(args.amenities, 200, 'amenities'),
  };
}

function previewPackageFields(args) {
  const name = previewStr(args.name, 120, 'Package name');
  if (!name) throw ValidationError('Give the package a name');
  return {
    name,
    price: previewInt(args.price, 0, 100000000, 'price'),
    checkIn: previewStr(args.checkIn, 60, 'Check-in time'),
    checkOut: previewStr(args.checkOut, 60, 'Check-out time'),
    perks: previewList(args.perks, 300, 'perks'),
    badge: previewStr(args.badge, 40, 'Badge'),
  };
}

async function previewPhotoBuffer(args) {
  const mimeType = cleanStr(args.mimeType).toLowerCase();
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(mimeType)) {
    throw ValidationError('Please choose a JPG, PNG or WebP photo.');
  }
  const data = typeof args.dataBase64 === 'string' ? args.dataBase64 : '';
  if (!data || data.length > 11000000) {
    throw ValidationError('That photo came through empty — try again.');
  }
  const buffer = Buffer.from(data.replace(/\s/g, ''), 'base64');
  if (!buffer.length) throw ValidationError('That photo came through empty — try again.');
  if (buffer.length > 8 * 1024 * 1024) {
    throw ValidationError('That photo is over 8 MB — please pick a smaller one.');
  }
  return { buffer, mimeType };
}

function photoKey(prefix, mimeType) {
  const ext = mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg';
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${ext}`;
}

async function handlePreviewAction(event, action, args) {
  const a = args && typeof args === 'object' ? args : {};
  try {
    if (action === 'getSiteData') {
      const site = await loadSite();
      // Self-heal: if the embedded photos have grown past Netlify's
      // 6 MB function-response limit, the site cannot load at all, so
      // shrink them now (and save) before presenting the site.
      if (embeddedPhotoBytes(site) > 4500000) {
        const summary = await compressUploadedPhotos(site);
        if (summary.photos) await saveSite(site);
      }
      return previewOk(presentPreviewSite(site));
    }
    if (action === 'getAdminAuthStatus') {
      const { auth, authenticated } = await currentAuth(event, { authToken: a.adminToken });
      return previewOk({ hasPassword: Boolean(auth), authenticated });
    }
    if (action === 'setupAdminPassword') {
      const existing = await loadAuth();
      if (existing && existing.passwordHash) {
        return previewError(400, 'An admin password is already set — log in with it instead.');
      }
      if (!validNewPassword(a.password)) {
        return previewError(400, 'Use at least 8 characters for the admin password');
      }
      const auth = { passwordHash: hashPassword(a.password), sessions: {} };
      return previewOk({ ok: true, token: await startSession(auth) });
    }
    if (action === 'loginAdmin') {
      const auth = await loadAuth();
      if (!auth || !auth.passwordHash) {
        return previewError(400, 'No admin password has been set yet — create one first.');
      }
      if (auth.lockedUntil && auth.lockedUntil > Date.now()) {
        const minutes = Math.max(1, Math.ceil((auth.lockedUntil - Date.now()) / 60000));
        return previewError(400, `Too many wrong passwords. Try again in about ${minutes} minute${minutes === 1 ? '' : 's'}.`);
      }
      if (typeof a.password !== 'string' || !verifyPassword(a.password, auth.passwordHash)) {
        auth.failedAttempts = (auth.failedAttempts || 0) + 1;
        if (auth.failedAttempts >= 5) auth.lockedUntil = Date.now() + 5 * 60 * 1000;
        await saveAuth(auth);
        return previewError(401, "That password isn't right — please try again.");
      }
      auth.failedAttempts = 0;
      auth.lockedUntil = null;
      return previewOk({ ok: true, token: await startSession(auth) });
    }
    if (action === 'logoutAdmin') {
      const { auth, token } = await currentAuth(event, { authToken: a.adminToken });
      if (auth && token) {
        delete auth.sessions[tokenHash(token)];
        await saveAuth(auth);
      }
      return previewOk({ ok: true });
    }

    // Every remaining preview action edits the site: admin login required.
    // The wording matters — the preview frontend watches for
    // "log in as admin" to send an expired session back to the login.
    const authState = await currentAuth(event, { authToken: a.adminToken });
    if (!authState.authenticated) {
      return previewError(401, 'Please log in as admin to make changes.');
    }
    const sessionKey = tokenHash(authState.token);
    if (authState.auth.sessions[sessionKey] < Date.now() + SESSION_MS - 24 * 60 * 60 * 1000) {
      authState.auth.sessions[sessionKey] = Date.now() + SESSION_MS;
      await saveAuth(authState.auth);
    }

    if (action === 'changeAdminPassword') {
      const { auth, token } = authState;
      if (typeof a.currentPassword !== 'string'
        || !verifyPassword(a.currentPassword, auth.passwordHash)) {
        return previewError(401, "The current password isn't right — please try again.");
      }
      if (!validNewPassword(a.newPassword)) {
        return previewError(400, 'Use at least 8 characters for the admin password');
      }
      auth.passwordHash = hashPassword(a.newPassword);
      const keep = tokenHash(token);
      Object.keys(auth.sessions).forEach((k) => { if (k !== keep) delete auth.sessions[k]; });
      await saveAuth(auth);
      return previewOk({ ok: true });
    }

    const site = await loadSite();
    const cabanas = site.cabanas;
    const findCabana = (id) => cabanas.find((c) => c.id === Number(id));
    const cabanaGone = () => previewError(400, 'That cabana no longer exists — refresh and try again.');

    switch (action) {
      case 'seedInitialContent':
      case 'seedCabanaAPackages':
        // This site is already seeded (seed.json / owner data in Blobs);
        // seeding must never overwrite it.
        return previewOk({ ok: true, seeded: false, cabanaCount: cabanas.length });

      case 'createCabana': {
        const cabana = {
          id: nextId(cabanas),
          ...previewCabanaFields(a),
          images: [],
          packages: [],
        };
        cabanas.push(cabana);
        await saveSite(site);
        return previewOk({ id: cabana.id });
      }

      case 'updateCabana': {
        const cabana = findCabana(a.id);
        if (!cabana) return cabanaGone();
        Object.assign(cabana, previewCabanaFields(a));
        await saveSite(site);
        return previewOk({ ok: true });
      }

      case 'deleteCabana': {
        const idx = cabanas.findIndex((c) => c.id === Number(a.id));
        if (idx < 0) return previewOk({ ok: true });
        const [removed] = cabanas.splice(idx, 1);
        for (const img of removed.images || []) {
          if (img.kind === 'upload') await deletePhoto(img.ref);
        }
        await saveSite(site);
        return previewOk({ ok: true });
      }

      case 'moveCabana': {
        const idx = cabanas.findIndex((c) => c.id === Number(a.id));
        if (idx >= 0) move(cabanas, idx, a.direction === 'up' ? 'up' : 'down');
        await saveSite(site);
        return previewOk({ ok: true });
      }

      case 'uploadCabanaPhoto': {
        const cabana = findCabana(a.cabanaId);
        if (!cabana) return cabanaGone();
        const { buffer, mimeType } = await previewPhotoBuffer(a);
        // Shrink the upload first (max 1200px, JPEG quality 65) so a
        // phone photo cannot push the whole site over Netlify's 6 MB
        // response limit and stop every page loading.
        const shrunk = await compressPhotoBuffer(buffer);
        const finalBuffer = shrunk || buffer;
        const finalMime = shrunk ? 'image/jpeg' : mimeType;
        const key = photoKey(`cabana-${cabana.id}`, finalMime);
        await savePhoto(key, finalBuffer, finalMime);
        // Embed the photo in the site data as well: the photo function
        // has no Blobs context on this site, so a Blobs-only photo
        // can never be served. The embedded data URL is what the
        // site actually shows, and it lives with the site data.
        const dataUrl = `data:${finalMime};base64,${finalBuffer.toString('base64')}`;
        const image = {
          id: nextId(cabanas.flatMap((c) => c.images || [])),
          kind: 'upload',
          ref: key,
          url: dataUrl,
          dataUrl,
        };
        cabana.images = cabana.images || [];
        cabana.images.push(image);
        await saveSite(site);
        return previewOk({ id: image.id });
      }

      case 'deleteCabanaPhoto': {
        for (const cabana of cabanas) {
          const idx = (cabana.images || []).findIndex((i) => i.id === Number(a.imageId));
          if (idx >= 0) {
            const [removed] = cabana.images.splice(idx, 1);
            if (removed.kind === 'upload') await deletePhoto(removed.ref);
            break;
          }
        }
        await saveSite(site);
        return previewOk({ ok: true });
      }

      case 'moveCabanaPhoto': {
        for (const cabana of cabanas) {
          const idx = (cabana.images || []).findIndex((i) => i.id === Number(a.imageId));
          if (idx >= 0) {
            move(cabana.images, idx, a.direction === 'up' ? 'up' : 'down');
            break;
          }
        }
        await saveSite(site);
        return previewOk({ ok: true });
      }

      case 'createPackage': {
        const cabana = findCabana(a.cabanaId);
        if (!cabana) return cabanaGone();
        const pkg = {
          id: nextId(cabanas.flatMap((c) => c.packages || [])),
          ...previewPackageFields(a),
        };
        cabana.packages = cabana.packages || [];
        cabana.packages.push(pkg);
        recomputeRange(cabana);
        await saveSite(site);
        return previewOk({ id: pkg.id });
      }

      case 'updatePackage': {
        for (const cabana of cabanas) {
          const idx = (cabana.packages || []).findIndex((p) => p.id === Number(a.id));
          if (idx >= 0) {
            cabana.packages[idx] = { id: cabana.packages[idx].id, ...previewPackageFields(a) };
            recomputeRange(cabana);
            await saveSite(site);
            return previewOk({ ok: true });
          }
        }
        return previewError(400, 'That package no longer exists — refresh and try again.');
      }

      case 'deletePackage': {
        for (const cabana of cabanas) {
          const idx = (cabana.packages || []).findIndex((p) => p.id === Number(a.id));
          if (idx >= 0) {
            cabana.packages.splice(idx, 1);
            recomputeRange(cabana);
            break;
          }
        }
        await saveSite(site);
        return previewOk({ ok: true });
      }

      case 'movePackage': {
        for (const cabana of cabanas) {
          const idx = (cabana.packages || []).findIndex((p) => p.id === Number(a.id));
          if (idx >= 0) {
            move(cabana.packages, idx, a.direction === 'up' ? 'up' : 'down');
            break;
          }
        }
        await saveSite(site);
        return previewOk({ ok: true });
      }

      case 'updateSettings': {
        site.settings = {
          ...site.settings,
          phone: previewStr(a.phone, 40, 'Phone'),
          email: previewStr(a.email, 120, 'Email'),
          whatsapp: previewStr(a.whatsapp, 30, 'WhatsApp number').replace(/[^0-9]/g, ''),
          address: previewStr(a.address, 300, 'Address'),
          receptionHours: previewStr(a.receptionHours, 60, 'Reception hours'),
        };
        await saveSite(site);
        return previewOk({ ok: true });
      }

      case 'uploadSitePhoto': {
        const slot = a.slot === 'about' ? 'about' : 'hero';
        const { buffer, mimeType } = await previewPhotoBuffer(a);
        const shrunk = await compressPhotoBuffer(buffer);
        const finalBuffer = shrunk || buffer;
        const finalMime = shrunk ? 'image/jpeg' : mimeType;
        const key = photoKey(`site-${slot}`, finalMime);
        await savePhoto(key, finalBuffer, finalMime);
        // Embedded data URL is the real photo (see uploadCabanaPhoto):
        // the photo function cannot serve Blobs photos on this site.
        const url = `data:${finalMime};base64,${finalBuffer.toString('base64')}`;
        if (slot === 'hero') {
          site.settings.heroImageUrl = url;
          site.settings.heroImageRef = key;
        } else {
          site.settings.aboutImageUrl = url;
          site.settings.aboutImageRef = key;
        }
        await saveSite(site);
        return previewOk({ ok: true });
      }

      case 'compressUploadedPhotos': {
        const summary = await compressUploadedPhotos(site);
        if (summary.photos) await saveSite(site);
        return previewOk({ ok: true, ...summary });
      }

      default:
        return previewError(400, `Unknown action "${action}".`);
    }
  } catch (e) {
    const status = e.status || 500;
    if (status === 500) console.error('Preview API error:', e);
    return previewError(status, e.message || 'Server error.');
  }
}

exports.handler = async (event) => {
  try {
    const method = event.httpMethod || 'GET';
    const qs = event.queryStringParameters || {};
    let body = {};
    if (event.body) {
      try {
        body = JSON.parse(event.body);
      } catch (e) {
        return bad('Request body must be valid JSON.');
      }
    }
    const action = body.action || qs.action || 'get';

    // Muse admin preview protocol: { action, args } -> { data } / { error }.
    if (method === 'POST' && body.args && typeof body.args === 'object'
      && PREVIEW_ACTIONS.has(action)) {
      return handlePreviewAction(event, action, body.args);
    }

    if (method === 'GET' && action === 'get') {
      const site = await loadSite();
      if (embeddedPhotoBytes(site) > 4500000) {
        const summary = await compressUploadedPhotos(site);
        if (summary.photos) await saveSite(site);
      }
      return json(200, { ok: true, site: presentSite(site) });
    }
    if (method === 'GET') return bad(`Unknown action "${action}".`);

    // --- Auth actions (no site data is touched) ---
    if (action === 'authStatus') {
      const { auth, authenticated } = await currentAuth(event, body);
      return json(200, { ok: true, setupRequired: !auth, authenticated });
    }
    if (action === 'setupAdmin') {
      const existing = await loadAuth();
      if (existing && existing.passwordHash) {
        return json(409, { ok: false, error: 'Admin password is already set up. Please log in.' });
      }
      if (!validNewPassword(body.password)) return bad('Choose a password of at least 8 characters.');
      const auth = { passwordHash: hashPassword(body.password), sessions: {} };
      const token = await startSession(auth);
      return json(200, { ok: true, token });
    }
    if (action === 'login') {
      const auth = await loadAuth();
      if (!auth || !auth.passwordHash) {
        return json(409, { ok: false, error: 'No admin password yet. Create one first.', setupRequired: true });
      }
      if (typeof body.password !== 'string' || !verifyPassword(body.password, auth.passwordHash)) {
        return json(401, { ok: false, error: 'Wrong password.' });
      }
      const token = await startSession(auth);
      return json(200, { ok: true, token });
    }
    if (action === 'logout') {
      const { auth, token } = await currentAuth(event, body);
      if (auth && token) {
        delete auth.sessions[tokenHash(token)];
        await saveAuth(auth);
      }
      return json(200, { ok: true });
    }
    if (action === 'changePassword') {
      const { auth, authenticated, token } = await currentAuth(event, body);
      if (!authenticated) return json(401, { ok: false, error: 'Please log in as admin.' });
      if (typeof body.currentPassword !== 'string' || !verifyPassword(body.currentPassword, auth.passwordHash)) {
        return json(401, { ok: false, error: 'Current password is wrong.' });
      }
      if (!validNewPassword(body.newPassword)) return bad('Choose a new password of at least 8 characters.');
      auth.passwordHash = hashPassword(body.newPassword);
      // Keep this session, sign out everywhere else.
      const keep = tokenHash(token);
      Object.keys(auth.sessions).forEach((k) => { if (k !== keep) delete auth.sessions[k]; });
      await saveAuth(auth);
      return json(200, { ok: true });
    }

    // --- Every remaining action writes site data: admin login required ---
    const authState = await currentAuth(event, body);
    if (!authState.authenticated) {
      return json(401, { ok: false, error: 'Your admin session has expired. Please log in again — what you typed is kept on the page.' });
    }
    // Sliding session: active use keeps the login alive, so a long
    // editing session does not expire in the middle of adding items.
    const sessionKey = tokenHash(authState.token);
    if (authState.auth.sessions[sessionKey] < Date.now() + SESSION_MS - 24 * 60 * 60 * 1000) {
      authState.auth.sessions[sessionKey] = Date.now() + SESSION_MS;
      await saveAuth(authState.auth);
    }

    const site = await loadSite();
    const cabanas = site.cabanas;
    const findCabana = (id) => cabanas.find((c) => c.id === Number(id));

    switch (action) {
      case 'updateSettings': {
        const s = body.settings || {};
        site.settings = {
          ...site.settings,
          phone: cleanStr(s.phone, site.settings.phone),
          whatsapp: cleanStr(s.whatsapp, site.settings.whatsapp).replace(/[^0-9]/g, '') || site.settings.whatsapp,
          email: cleanStr(s.email, site.settings.email),
          address: cleanStr(s.address, site.settings.address),
          receptionHours: cleanStr(s.receptionHours, site.settings.receptionHours),
        };
        break;
      }

      case 'createCabana': {
        const id = nextId(cabanas);
        const cabana = cleanCabana(body.cabana || {}, id);
        // Package ids must be unique across the whole site, not just
        // within this cabana, or later package edits can hit the wrong row.
        let pkgId = nextId(cabanas.flatMap((c) => c.packages));
        cabana.packages.forEach((pkg) => { pkg.id = pkgId; pkgId += 1; });
        // New cabanas start with no photos (the placeholder shows instead).
        cabana.images = [];
        cabanas.push(cabana);
        break;
      }

      case 'updateCabana': {
        const cabana = findCabana(body.cabana && body.cabana.id);
        if (!cabana) return bad('Cabana not found.');
        const updated = cleanCabana(body.cabana, cabana.id);
        updated.images = cabana.images; // photos are managed separately
        Object.assign(cabana, updated);
        break;
      }

      case 'deleteCabana': {
        const idx = cabanas.findIndex((c) => c.id === Number(body.id));
        if (idx < 0) return bad('Cabana not found.');
        cabanas.splice(idx, 1);
        break;
      }

      case 'moveCabana': {
        const idx = cabanas.findIndex((c) => c.id === Number(body.id));
        if (idx < 0) return bad('Cabana not found.');
        move(cabanas, idx, body.direction);
        break;
      }

      case 'createPackage': {
        const cabana = findCabana(body.cabanaId);
        if (!cabana) return bad('Cabana not found.');
        const allPkgs = cabanas.flatMap((c) => c.packages);
        cabana.packages.push(cleanPackage(body.pkg || {}, nextId(allPkgs)));
        recomputeRange(cabana);
        break;
      }

      case 'updatePackage': {
        const cabana = findCabana(body.cabanaId);
        if (!cabana) return bad('Cabana not found.');
        const idx = cabana.packages.findIndex((p) => p.id === Number(body.pkg && body.pkg.id));
        if (idx < 0) return bad('Package not found.');
        cabana.packages[idx] = cleanPackage(body.pkg, cabana.packages[idx].id);
        recomputeRange(cabana);
        break;
      }

      case 'deletePackage': {
        const cabana = findCabana(body.cabanaId);
        if (!cabana) return bad('Cabana not found.');
        const idx = cabana.packages.findIndex((p) => p.id === Number(body.packageId));
        if (idx < 0) return bad('Package not found.');
        cabana.packages.splice(idx, 1);
        recomputeRange(cabana);
        break;
      }

      case 'movePackage': {
        const cabana = findCabana(body.cabanaId);
        if (!cabana) return bad('Cabana not found.');
        const idx = cabana.packages.findIndex((p) => p.id === Number(body.packageId));
        if (idx < 0) return bad('Package not found.');
        move(cabana.packages, idx, body.direction);
        break;
      }

      case 'uploadPhoto': {
        const cabana = findCabana(body.cabanaId);
        if (!cabana) return bad('Cabana not found.');
        const { buffer, contentType } = decodePhoto(body);
        const err = photoError(buffer, contentType);
        if (err) return bad(err);
        const shrunk = await compressPhotoBuffer(buffer);
        const finalBuffer = shrunk || buffer;
        const finalType = shrunk ? 'image/jpeg' : contentType;
        const key = `cabana-${cabana.id}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${sanitizeFilename(body.filename)}`;
        await savePhoto(key, finalBuffer, finalType);
        const allImgs = cabanas.flatMap((c) => c.images);
        // Embed the photo in the site data (see uploadCabanaPhoto):
        // the photo function cannot serve Blobs photos on this site.
        const dataUrl = `data:${finalType};base64,${finalBuffer.toString('base64')}`;
        cabana.images.push({ id: nextId(allImgs), kind: 'upload', ref: key, url: dataUrl, dataUrl });
        break;
      }

      case 'deletePhoto': {
        const cabana = findCabana(body.cabanaId);
        if (!cabana) return bad('Cabana not found.');
        const idx = cabana.images.findIndex((i) => i.id === Number(body.imageId));
        if (idx < 0) return bad('Photo not found.');
        const [removed] = cabana.images.splice(idx, 1);
        if (removed.kind === 'upload') await deletePhoto(removed.ref);
        break;
      }

      case 'movePhoto': {
        const cabana = findCabana(body.cabanaId);
        if (!cabana) return bad('Cabana not found.');
        const idx = cabana.images.findIndex((i) => i.id === Number(body.imageId));
        if (idx < 0) return bad('Photo not found.');
        move(cabana.images, idx, body.direction);
        break;
      }

      case 'uploadSitePhoto': {
        const which = body.which === 'about' ? 'about' : 'hero';
        const { buffer, contentType } = decodePhoto(body);
        const err = photoError(buffer, contentType);
        if (err) return bad(err);
        const shrunk = await compressPhotoBuffer(buffer);
        const finalBuffer = shrunk || buffer;
        const finalType = shrunk ? 'image/jpeg' : contentType;
        const key = `site-${which}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${sanitizeFilename(body.filename)}`;
        await savePhoto(key, finalBuffer, finalType);
        // Embedded data URL is the real photo (see uploadCabanaPhoto).
        const url = `data:${finalType};base64,${finalBuffer.toString('base64')}`;
        if (which === 'hero') {
          site.settings.heroImageUrl = url;
          site.settings.heroImageRef = key;
        } else {
          site.settings.aboutImageUrl = url;
          site.settings.aboutImageRef = key;
        }
        break;
      }

      default:
        return bad(`Unknown action "${action}".`);
    }

    await saveSite(site);
    return json(200, { ok: true, site: presentSite(site) });
  } catch (e) {
    const status = e.status || 500;
    if (status === 500) console.error('API error:', e);
    return json(status, { ok: false, error: e.message || 'Server error.' });
  }
};
