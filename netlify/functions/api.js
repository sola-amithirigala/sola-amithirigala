// Sola Amithirigala — admin API as a Netlify Function.
// Persistence: Netlify Blobs (see store.js). No external database.
//
// Endpoints:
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

    if (method === 'GET' && action === 'get') {
      const site = await loadSite();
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
        const key = `cabana-${cabana.id}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${sanitizeFilename(body.filename)}`;
        await savePhoto(key, buffer, contentType);
        const allImgs = cabanas.flatMap((c) => c.images);
        cabana.images.push({ id: nextId(allImgs), kind: 'upload', ref: key, url: null });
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
        const key = `site-${which}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${sanitizeFilename(body.filename)}`;
        await savePhoto(key, buffer, contentType);
        const url = `/.netlify/functions/photo?key=${encodeURIComponent(key)}`;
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
