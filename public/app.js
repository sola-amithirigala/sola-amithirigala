// Sola Amithirigala — frontend for the Netlify site.
// All content comes from the Netlify Function API (Netlify Blobs).
// No data is hard-coded here except the About copy, which is static text.
const API = '/.netlify/functions/api';
const PLACEHOLDER = '/images/placeholder.svg';

const state = { site: null, view: 'website', detailId: null, detailImg: 0, cardImg: {}, setupRequired: false };
let carouselTimer = null;
const carouselPausedUntil = {};
let hoveredCarousel = null;
let authToken = '';
try { authToken = sessionStorage.getItem('sola-admin-token') || ''; } catch (e) { authToken = ''; }
function setAuthToken(token) {
  authToken = token || '';
  try {
    if (authToken) sessionStorage.setItem('sola-admin-token', authToken);
    else sessionStorage.removeItem('sola-admin-token');
  } catch (e) { /* private mode: token stays in memory */ }
}

const $ = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}
function fmt(n) { return 'Rs ' + Number(n || 0).toLocaleString('en-US'); }
function range(c) {
  if (!c.packages || !c.packages.length) return fmt(c.priceFrom || 0);
  return c.priceFrom === c.priceTo ? fmt(c.priceFrom) : `${fmt(c.priceFrom)} – ${fmt(c.priceTo)}`;
}
// Accept prices as people type them: 15000, 15,000 or Rs 15,000.
function parsePriceInput(v) {
  const cleaned = String(v == null ? '' : v).trim().replace(/^(?:rs\.?|lkr)\s*/i, '').replace(/[\s,]/g, '');
  if (!cleaned || !/^\d+(?:\.\d{1,2})?$/.test(cleaned)) return NaN;
  return Number(cleaned);
}
function toast(msg, isErr) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.toggle('err', !!isErr);
  t.style.display = 'block';
  clearTimeout(t._h);
  t._h = setTimeout(() => { t.style.display = 'none'; }, 3500);
}

async function api(action, payload) {
  const headers = { 'Content-Type': 'application/json' };
  if (authToken) headers.Authorization = `Bearer ${authToken}`;
  const res = await fetch(API, {
    method: 'POST',
    headers,
    body: JSON.stringify({ action, ...(payload || {}) }),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) { setAuthToken(''); openAdmin(); }
  if (!res.ok || !data.ok) throw new Error((data && data.error) || `Request failed (${res.status}).`);
  if (data.site) state.site = data.site;
  return data.site;
}

async function authApi(action, payload) {
  const headers = { 'Content-Type': 'application/json' };
  if (authToken) headers.Authorization = `Bearer ${authToken}`;
  const res = await fetch(API, {
    method: 'POST',
    headers,
    body: JSON.stringify({ action, ...(payload || {}) }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    const err = new Error((data && data.error) || `Request failed (${res.status}).`);
    err.data = data;
    throw err;
  }
  return data;
}

// Hidden admin entry: five taps on the header logo, or the #admin link.
// There is no visible Manage/admin link for customers.
async function openAdmin() {
  try {
    const status = await authApi('authStatus');
    state.setupRequired = Boolean(status.setupRequired);
    if (status.authenticated) { show('manage'); return; }
    if (!status.setupRequired) setAuthToken('');
  } catch (e) {
    state.setupRequired = false;
  }
  $('#login-title').textContent = state.setupRequired ? 'Create Admin Password' : 'Admin Login';
  $('#login-sub').textContent = state.setupRequired
    ? 'First time here: create the admin password for this website (at least 8 characters). Keep it somewhere safe — you will need it to manage the site.'
    : 'Enter your admin password to manage the website.';
  $('#login-confirm-wrap').classList.toggle('hidden', !state.setupRequired);
  $('#login-password').autocomplete = state.setupRequired ? 'new-password' : 'current-password';
  $('#login-submit').textContent = state.setupRequired ? 'Create password & log in' : 'Log in';
  show('login');
}

async function loadSite() {
  const res = await fetch(`${API}?action=get`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) throw new Error((data && data.error) || 'Could not load the site data.');
  state.site = data.site;
}

// ---- View switching -------------------------------------------------------

function show(view) {
  state.view = view;
  $('#website-view').classList.toggle('hidden', view !== 'website');
  $('#detail-view').classList.toggle('hidden', view !== 'detail');
  $('#login-view').classList.toggle('hidden', view !== 'login');
  $('#manage-view').classList.toggle('hidden', view !== 'manage');
  $('#loading').classList.add('hidden');
  $('#site-header').classList.toggle('solid', view !== 'website');
  window.scrollTo(0, 0);
  if (view === 'website') { renderWebsite(); initReveal(); startCarousels(); }
  if (view === 'detail') { renderDetail(); startCarousels(); }
  if (view === 'manage') { stopCarousels(); renderManage(); }
  if (view === 'login') stopCarousels();
}

function scrollToId(id) {
  const el = document.getElementById(id);
  if (el) el.scrollIntoView({ behavior: 'smooth' });
}

function fillReservePackages() {
  const cabanaSel = $('#reserve-cabana');
  const pkgSel = $('#reserve-package');
  if (!cabanaSel || !pkgSel || !state.site) return;
  const cabana = state.site.cabanas.find((c) => String(c.id) === cabanaSel.value) || state.site.cabanas[0];
  const pkgs = cabana ? (cabana.packages || []) : [];
  pkgSel.innerHTML = pkgs.map((pkg) => `<option value="${esc(pkg.name)}">${esc(pkg.name)} — ${fmt(pkg.price)}</option>`).join('');
}


// ---- Original animations: scroll-reveal + auto-playing carousels ----------
function initReveal() {
  const els = $$('.reveal:not(.visible)');
  if (!('IntersectionObserver' in window)) { els.forEach((el) => el.classList.add('visible')); return; }
  const io = new IntersectionObserver((entries) => {
    entries.forEach((en) => { if (en.isIntersecting) { en.target.classList.add('visible'); io.unobserve(en.target); } });
  }, { threshold: 0.12 });
  els.forEach((el) => io.observe(el));
}
function fadeSwap(img, url) {
  if (!img || img.getAttribute('src') === url) return;
  img.classList.add('fading');
  setTimeout(() => { img.src = url; img.classList.remove('fading'); }, 220);
}
function updateCardCarousel(id) {
  const c = (state.site.cabanas || []).find((x) => String(x.id) === String(id));
  if (!c) return;
  const images = (c.images && c.images.length ? c.images : [{ url: PLACEHOLDER }]);
  const idx = Math.min(state.cardImg[id] || 0, images.length - 1);
  const card = document.querySelector(`[data-carousel="${id}"]`);
  if (!card) return;
  fadeSwap(card.querySelector('img'), images[idx].url);
  card.querySelectorAll('.dot').forEach((d, i) => d.classList.toggle('active', i === idx));
}
function startCarousels() {
  stopCarousels();
  // Auto-playing cabana photo carousels, as on the original site.
  carouselTimer = setInterval(() => {
    if (document.hidden) return;
    if (state.view === 'website') {
      (state.site.cabanas || []).forEach((c) => {
        const n = c.images ? c.images.length : 0;
        if (n < 2 || String(hoveredCarousel) === String(c.id)) return;
        if ((carouselPausedUntil[c.id] || 0) > Date.now()) return;
        state.cardImg[c.id] = ((state.cardImg[c.id] || 0) + 1) % n;
        updateCardCarousel(c.id);
      });
    } else if (state.view === 'detail') {
      const c = (state.site.cabanas || []).find((x) => x.id === state.detailId);
      const n = c && c.images ? c.images.length : 0;
      if (n < 2 || (carouselPausedUntil.detail || 0) > Date.now()) return;
      state.detailImg = (state.detailImg + 1) % n;
      const main = document.querySelector('.mosaic-main img');
      if (main) fadeSwap(main, c.images[state.detailImg].url);
      const side = $$('.mosaic > img');
      if (side[0]) fadeSwap(side[0], c.images[(state.detailImg + 1) % n].url);
      if (side[1]) fadeSwap(side[1], c.images[(state.detailImg + 2) % n].url);
    }
  }, 3500);
}
function stopCarousels() { if (carouselTimer) { clearInterval(carouselTimer); carouselTimer = null; } }

// ---- Website view ---------------------------------------------------------

function renderWebsite() {
  const { settings, cabanas } = state.site;
  $('#hero').style.backgroundImage = `url('${settings.heroUrl || '/images/hero.jpg'}')`;
  $('#about-img').src = settings.aboutUrl || '/images/about.jpg';
  $('#foot-phone').textContent = settings.phone || '';

  $('#cabana-cards').innerHTML = cabanas.map((c) => {
    const images = (c.images && c.images.length ? c.images : [{ url: PLACEHOLDER }]);
    const idx = Math.min(state.cardImg[c.id] || 0, images.length - 1);
    return `<article class="card">
      <div class="carousel" data-carousel="${c.id}">
        <img src="${esc(images[idx].url)}" alt="${esc(c.name)}" loading="lazy">
        <span class="pax-pill">${esc(c.pax)} Pax</span>
        ${images.length > 1 ? `<button class="car-btn car-prev" type="button" data-car="${c.id}" data-dir="-1" aria-label="Previous photo">‹</button>
        <button class="car-btn car-next" type="button" data-car="${c.id}" data-dir="1" aria-label="Next photo">›</button>` : ''}
        <div class="dots">${images.map((im, i) => `<button class="dot ${i === idx ? 'active' : ''}" type="button" data-car-dot="${c.id}" data-idx="${i}" aria-label="Photo ${i + 1}"></button>`).join('')}</div>
      </div>
      <div class="body">
        <h3>${esc(c.name)}</h3>
        <div class="tagline">${esc(c.tagline)}</div>
        <p class="desc">${esc(c.description)}</p>
        <div class="amenities-mini">${(c.amenities || []).map((a) => `<span>${esc(a)}</span>`).join('')}</div>
        <div class="divider">
          <div class="starting">Starting from</div>
          <div class="range">${esc(range(c))}</div>
        </div>
        <div class="actions">
          <button class="btn btn-black btn-small" type="button" data-open-cabana="${c.id}">View More</button>
        </div>
      </div>
    </article>`;
  }).join('');

  const callBtn = $('#questions-call');
  if (callBtn) callBtn.href = `tel:${settings.phone.replace(/[^+0-9]/g, '')}`;
  const reserveCabana = $('#reserve-cabana');
  if (reserveCabana) {
    const prev = reserveCabana.value;
    reserveCabana.innerHTML = cabanas.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
    if (prev && cabanas.some((c) => String(c.id) === prev)) reserveCabana.value = prev;
    fillReservePackages();
  }

  const pkgCards = [
    ['Room Only', 'Basic accommodation with welcome drink', ['Welcome drink', 'À la carte menu available']],
    ['Bed & Breakfast', 'Comfortable stay with breakfast included', ['Welcome drink', 'Complimentary breakfast']],
    ['Half Board', 'Breakfast and dinner included', ['Welcome drink', 'Breakfast & dinner']],
    ['Full Board', 'All meals included for complete luxury', ['Welcome drink', 'All meals included']],
    ['Honeymoon Package', 'Romantic getaway with special amenities', ['Bed decoration', 'Fruit basket', 'Premium service']],
  ];
  $('#package-cards').innerHTML = pkgCards.map(([name, desc, perks]) => `<article class="package-card">
      <h3>${esc(name)}</h3><p>${esc(desc)}</p>
      <ul>${perks.map((perk) => `<li>${esc(perk)}</li>`).join('')}</ul>
    </article>`).join('');
  const byName = (n) => cabanas.find((c) => c.name.toLowerCase().includes(n));
  const triple = byName('triple'); const cabA = byName('cabana a');
  const pools = cabanas.filter((c) => /private pool/i.test(c.name));
  const poolFrom = pools.length ? Math.min(...pools.map((c) => c.priceFrom)) : 0;
  const poolTo = pools.length ? Math.max(...pools.map((c) => c.priceTo)) : 0;
  const pricingRows = [
    triple && [triple.name, range(triple), 'Room only to Full Board'],
    cabA && ['Cabana A (Double)', range(cabA), 'Including Honeymoon Package'],
    pools.length && ['Private Pool Cabana', `${fmt(poolFrom)} – ${fmt(poolTo)}`, 'Ultimate luxury experience'],
  ].filter(Boolean);
  $('#pricing-rows').innerHTML = pricingRows.map(([name, rng, note]) => `<div class="pricing-row">
      <h4>${esc(name)}</h4><span class="pricing-range">${esc(rng)}</span>
      <span class="pricing-note">${esc(note)}</span>
    </div>`).join('');

  $('#contact-card').innerHTML = `
    <h3>Get In Touch</h3>
    <p><strong>Location</strong><br>${esc(settings.address)}</p>
    <p><strong>Phone</strong><br><a href="tel:${esc(settings.phone.replace(/[^+0-9]/g, ''))}">${esc(settings.phone)}</a></p>
    <p><strong>Email</strong><br><a href="mailto:${esc(settings.email)}">${esc(settings.email)}</a></p>
    <p><strong>Reception Hours</strong><br>${esc(settings.receptionHours)}</p>
    <p><a class="btn btn-gold" style="margin-top:10px" target="_blank" rel="noopener"
      href="https://wa.me/${esc(settings.whatsapp)}?text=${encodeURIComponent('Hello Sola Amithirigala! I would like to make a reservation.')}">Chat on WhatsApp</a></p>`;
}

// ---- Cabana detail view ---------------------------------------------------

const DETAIL_COPY = {
  'Triple Cabana': { tagline: 'Luxury for Three', about: 'Our Triple Cabana offers the perfect blend of comfort and luxury for small groups. Featuring spacious accommodations with modern amenities, direct swimming pool access, and thoughtfully designed interiors that create a warm and welcoming atmosphere for your stay.' },
  'Cabana A': { tagline: 'Romantic Double Retreat', about: 'Cabana A is designed with couples in mind, offering an intimate and romantic setting perfect for honeymoons, anniversaries, or romantic getaways. The thoughtfully designed space creates the perfect ambiance for memorable moments together.' },
  'DK 16 Private Pool': { title: 'DK 16 Private Pool Cabana', tagline: 'Ultimate Luxury Experience', about: 'The pinnacle of luxury accommodation, DK 16 offers complete privacy with your own private swimming pool. This exclusive cabana represents the ultimate in luxury hospitality, designed for guests who demand the very best in comfort, privacy, and sophistication.' },
  'ANJI 69 - Private Pool Cabana': { tagline: 'Exclusive Comfort & Privacy', about: 'Enjoy a private pool cabana with modern comforts, ideal for couples seeking a luxurious getaway with curated packages to suit every need.' },
};
const AMENITY_COPY = {
  'Swimming Pool Access': ['≈', 'Enjoy unlimited access to our crystal-clear swimming pool'],
  'Private Swimming Pool': ['≈', 'Exclusive private pool for ultimate privacy and luxury'],
  'Mini Fridge': ['▭', 'Keep your beverages and snacks fresh and cool'],
  'Hot Water': ['♨', '24/7 hot water supply for your comfort'],
  'Television': ['▣', 'Entertainment system with premium channels'],
  'Tea Making Facilities': ['☕', 'Complete tea and coffee station with premium amenities'],
  'Tea Making Facilities with Amenities': ['☕', 'Luxury tea and coffee station with premium amenities'],
  'Romantic Setting': ['♥', 'Specially designed for couples with romantic touches'],
};

function renderDetail() {
  const cabana = (state.site.cabanas || []).find((c) => c.id === state.detailId);
  const box = $('#detail-content');
  if (!cabana) { box.innerHTML = '<p>Cabana not found.</p>'; return; }
  const { settings } = state.site;
  const images = (cabana.images && cabana.images.length ? cabana.images : [{ url: PLACEHOLDER }]);
  const idx = Math.min(state.detailImg, images.length - 1);
  const main = images[idx];
  const side1 = images[(idx + 1) % images.length];
  const side2 = images[(idx + 2) % images.length];
  const pkgs = cabana.packages || [];
  const copy = DETAIL_COPY[cabana.name] || {};
  const title = copy.title || cabana.name;
  const tagline = copy.tagline || cabana.tagline;
  const about = copy.about || cabana.description;

  box.innerHTML = `
    <div class="detail-hero" style="background-image:url('${esc(main.url)}')">
      <div class="detail-hero-inner">
        <button class="detail-back" id="detail-back" type="button">←&nbsp; Back to Cabanas</button>
        <div class="detail-pax-row"><span class="detail-pax">👥 ${esc(cabana.pax)} Pax</span><span class="detail-stars">★★★★★</span></div>
        <h1>${esc(title)}</h1>
        <p class="detail-tagline">${esc(tagline)}</p>
      </div>
    </div>
    <div class="detail-body">
      <div class="mosaic">
        <div class="mosaic-main"><img src="${esc(main.url)}" alt="${esc(cabana.name)}"></div>
        <img src="${esc(side1.url)}" data-thumb="${(idx + 1) % images.length}" alt="">
        <img src="${esc(side2.url)}" data-thumb="${(idx + 2) % images.length}" alt="">
      </div>
      <div class="detail-grid">
        <div>
          <h2>About This Cabana</h2>
          <p>${esc(about)}</p>
          <h3>Amenities &amp; Features</h3>
          <div class="amenities">${(cabana.amenities || []).map((a) => {
            const [icon, desc] = AMENITY_COPY[a] || ['✓', ''];
            return `<div class="amenity"><span class="a-icon">${icon}</span><div>${esc(a)}${desc ? `<p>${esc(desc)}</p>` : ''}</div></div>`;
          }).join('')}</div>
          <h3>Available Packages</h3>
          ${pkgs.map((p) => `<div class="pkg ${p.badge ? 'popular' : ''}">
            <div class="top">
              <div><h4>${esc(p.name)} ${p.badge ? `<span class="badge">${esc(p.badge)}</span>` : ''}</h4>
              <span class="price">${fmt(p.price)}</span></div>
              <div class="times">◷ Check-in: ${esc(p.checkIn)}<br>◷ Check-out: ${esc(p.checkOut)}</div>
            </div>
            <ul>${(p.perks || []).map((perk) => `<li>${esc(perk)}</li>`).join('')}</ul>
          </div>`).join('') || '<p>No packages listed yet.</p>'}
        </div>
        <div>
          <div class="book">
            <h3>Book Your Stay</h3>
            <form id="book-form">
              <label>Check-in Date <input type="date" name="checkin" required></label>
              <label>Check-out Date <input type="date" name="checkout" required></label>
              <label>Package
                <select name="package" required>
                  <option value="">Select package</option>
                  ${pkgs.map((p) => `<option value="${esc(p.name)}" data-price="${p.price}">${esc(p.name)} — ${fmt(p.price)}</option>`).join('')}
                </select>
              </label>
              <button class="btn btn-gold" type="submit" style="width:100%;margin-top:18px">Make Reservation</button>
            </form>
          </div>
          <div class="help">
            <strong>Need Help?</strong>
            <p style="margin:10px 0 4px"><span class="h-icon">✆</span><a href="tel:${esc(settings.phone.replace(/[^+0-9]/g, ''))}">${esc(settings.phone)}</a></p>
            <p style="margin:4px 0"><span class="h-icon">✉</span><a href="mailto:${esc(settings.email)}">${esc(settings.email)}</a></p>
          </div>
        </div>
      </div>
    </div>`;

  $('#book-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const pkgName = fd.get('package');
    const pkg = pkgs.find((p) => p.name === pkgName);
    const msg = `Hello Sola Amithirigala! I would like to reserve the ${cabana.name} — ${pkgName}${pkg ? ` (${fmt(pkg.price)})` : ''}. Check-in: ${fd.get('checkin')}, Check-out: ${fd.get('checkout')}.`;
    window.open(`https://wa.me/${settings.whatsapp}?text=${encodeURIComponent(msg)}`, '_blank');
  });
}

// ---- Manage view ----------------------------------------------------------

function pkgRowHtml(cabana, p) {
  return `<div class="pkg-row" data-pkg="${p.id}">
    <div class="row-head"><b>${esc(p.name)} — ${fmt(p.price)}</b>
      <span>
        <button type="button" class="iconbtn" data-pkg-move="${p.id}" data-dir="up" data-cabana="${cabana.id}" title="Move up">↑</button>
        <button type="button" class="iconbtn" data-pkg-move="${p.id}" data-dir="down" data-cabana="${cabana.id}" title="Move down">↓</button>
        <button type="button" class="iconbtn" data-pkg-del="${p.id}" data-cabana="${cabana.id}" title="Delete package">✕</button>
      </span>
    </div>
    <div class="two-col">
      <div><label>Name<input data-f="name" value="${esc(p.name)}"></label></div>
      <div><label>Price (Rs)<input data-f="price" type="text" inputmode="numeric" value="${p.price}" placeholder="e.g. 15,000"></label></div>
      <div><label>Check-in<input data-f="checkIn" value="${esc(p.checkIn)}"></label></div>
      <div><label>Check-out<input data-f="checkOut" value="${esc(p.checkOut)}"></label></div>
      <div><label>Badge (e.g. Most Popular)<input data-f="badge" value="${esc(p.badge || '')}"></label></div>
      <div><label>Perks (comma separated)<input data-f="perks" value="${esc((p.perks || []).join(', '))}"></label></div>
    </div>
    <button type="button" class="btn btn-gold btn-small" data-pkg-save="${p.id}" data-cabana="${cabana.id}">Save package</button>
  </div>`;
}

// Keep everything the owner has typed when Manage re-renders after a save,
// so saving one item never wipes unsaved edits or a half-typed new item.
function manageFieldKey(el) {
  if (el.type === 'file' || el.type === 'password') return '';
  if (el.id) return `id:${el.id}`;
  const panel = el.closest('[data-cabana-panel]');
  const panelId = panel ? panel.dataset.cabanaPanel : '';
  if (el.dataset.cf) return `cabana:${panelId}:${el.dataset.cf}`;
  if (el.dataset.newpkg) return `newpkg:${panelId}:${el.dataset.newpkg}`;
  if (el.dataset.f) {
    const row = el.closest('[data-pkg]');
    return `pkg:${panelId}:${row ? row.dataset.pkg : ''}:${el.dataset.f}`;
  }
  return '';
}
function snapshotManageForm() {
  const box = $('#manage-content');
  const values = {};
  if (!box) return values;
  $$('input, textarea, select', box).forEach((el) => {
    const key = manageFieldKey(el);
    if (key) values[key] = el.value;
  });
  return values;
}
function restoreManageForm(values, clearPrefixes) {
  const box = $('#manage-content');
  if (!box) return;
  $$('input, textarea, select', box).forEach((el) => {
    const key = manageFieldKey(el);
    if (!key || !(key in values)) return;
    if ((clearPrefixes || []).some((prefix) => key.startsWith(prefix))) return;
    el.value = values[key];
  });
}

function renderManage(clearPrefixes) {
  const typed = snapshotManageForm();
  const { settings, cabanas } = state.site;
  $('#manage-content').innerHTML = `
    <div class="panel">
      <h3>Admin Password</h3>
      <div class="two-col">
        <div><label>Current password<input type="password" id="pw-current" autocomplete="current-password"></label></div>
        <div><label>New password (at least 8 characters)<input type="password" id="pw-new" autocomplete="new-password"></label></div>
      </div>
      <button type="button" class="btn btn-gold btn-small" id="change-password">Change password</button>
    </div>

    <div class="panel">
      <h3>Contact &amp; Site Settings</h3>
      <div class="two-col">
        <div><label>Phone<input id="set-phone" value="${esc(settings.phone)}"></label></div>
        <div><label>WhatsApp number (digits only)<input id="set-whatsapp" value="${esc(settings.whatsapp)}"></label></div>
        <div><label>Email<input id="set-email" value="${esc(settings.email)}"></label></div>
        <div><label>Reception hours<input id="set-hours" value="${esc(settings.receptionHours)}"></label></div>
      </div>
      <label>Address<textarea id="set-address" rows="2">${esc(settings.address)}</textarea></label>
      <div class="two-col">
        <div><label>Hero photo <input type="file" id="hero-upload" accept="image/*"></label></div>
        <div><label>About photo <input type="file" id="about-upload" accept="image/*"></label></div>
      </div>
      <button type="button" class="btn btn-gold" id="save-settings">Save settings</button>
    </div>

    <div class="note">Tip: edit a package price and press “Save package” — the cabana’s price range on the Website view updates from the package prices automatically.</div>

    ${cabanas.map((c) => `
    <div class="panel" data-cabana-panel="${c.id}">
      <div class="manage-head">
        <h3>${esc(c.name)} <span class="pill">${esc(range(c))}</span></h3>
        <span>
          <button type="button" class="iconbtn" data-cabana-move="${c.id}" data-cabana="${c.id}" data-dir="up" title="Move up">↑</button>
          <button type="button" class="iconbtn" data-cabana-move="${c.id}" data-cabana="${c.id}" data-dir="down" title="Move down">↓</button>
          <button type="button" class="btn btn-danger btn-small" data-cabana-del="${c.id}" data-cabana="${c.id}">Delete cabana</button>
        </span>
      </div>
      <div class="two-col">
        <div><label>Name<input data-cf="name" value="${esc(c.name)}"></label></div>
        <div><label>Tagline<input data-cf="tagline" value="${esc(c.tagline)}"></label></div>
        <div><label>Guests (pax)<input data-cf="pax" type="number" min="1" value="${c.pax}"></label></div>
        <div><label>Amenities (comma separated)<input data-cf="amenities" value="${esc((c.amenities || []).join(', '))}"></label></div>
      </div>
      <label>Description<textarea data-cf="description" rows="2">${esc(c.description)}</textarea></label>
      <button type="button" class="btn btn-gold btn-small" data-cabana-save="${c.id}" data-cabana="${c.id}">Save cabana details</button>

      <h4 style="margin:22px 0 10px">Package prices</h4>
      <div data-pkg-list>${(c.packages || []).map((p) => pkgRowHtml(c, p)).join('') || '<p>No packages yet.</p>'}</div>
      <div class="two-col">
        <div><label>New package name<input data-newpkg="name" placeholder="e.g. Room Only"></label></div>
        <div><label>New package price (Rs)<input data-newpkg="price" type="text" inputmode="numeric" placeholder="e.g. 15,000"></label></div>
      </div>
      <button type="button" class="btn btn-ghost btn-small" data-pkg-add="${c.id}" data-cabana="${c.id}">+ Add package</button>

      <h4 style="margin:22px 0 10px">Photos</h4>
      <div class="thumbs-manage">
        ${(c.images || []).map((im) => `<div class="thumb">
          <img src="${esc(im.url)}" alt="">
          <div class="ctl">
            <button type="button" data-photo-move="${im.id}" data-dir="up" data-cabana="${c.id}">↑</button>
            <button type="button" data-photo-move="${im.id}" data-dir="down" data-cabana="${c.id}">↓</button>
            <button type="button" data-photo-del="${im.id}" data-cabana="${c.id}">✕</button>
          </div>
        </div>`).join('') || '<p>No photos yet — upload one below.</p>'}
      </div>
      <label>Upload photos (you can choose more than one) <input type="file" accept="image/*" multiple data-photo-upload="${c.id}"></label>
    </div>`).join('')}

    <div class="panel">
      <h3>Add a New Cabana</h3>
      <div class="two-col">
        <div><label>Name<input id="new-cabana-name" placeholder="e.g. Family Cabana"></label></div>
        <div><label>Tagline<input id="new-cabana-tagline" placeholder="e.g. Space for the whole family"></label></div>
        <div><label>Guests (pax)<input id="new-cabana-pax" type="number" min="1" value="2"></label></div>
        <div><label>Amenities (comma separated)<input id="new-cabana-amenities" placeholder="e.g. Swimming Pool Access, Hot Water"></label></div>
        <div><label>First package name (optional)<input id="new-cabana-pkg-name" placeholder="e.g. Room Only"></label></div>
        <div><label>First package price (Rs)<input id="new-cabana-pkg-price" type="text" inputmode="numeric" placeholder="e.g. 15,000"></label></div>
      </div>
      <label>Description<textarea id="new-cabana-desc" rows="2" placeholder="Short description"></textarea></label>
      <label>Photos (optional, you can choose more than one) <input type="file" id="new-cabana-photos" accept="image/*" multiple></label>
      <button type="button" class="btn btn-gold" id="add-cabana">Add cabana</button>
    </div>`;

  restoreManageForm(typed, clearPrefixes);

  $('#change-password').addEventListener('click', async (e) => {
    const btn = e.target;
    btn.disabled = true;
    try {
      await authApi('changePassword', {
        currentPassword: $('#pw-current').value,
        newPassword: $('#pw-new').value,
      });
      $('#pw-current').value = '';
      $('#pw-new').value = '';
      toast('Admin password changed.');
    } catch (err) { toast(err.message, true); } finally { btn.disabled = false; }
  });

  $('#save-settings').addEventListener('click', async (e) => {
    const btn = e.target;
    btn.disabled = true;
    try {
      await api('updateSettings', { settings: {
        phone: $('#set-phone').value, whatsapp: $('#set-whatsapp').value,
        email: $('#set-email').value, receptionHours: $('#set-hours').value,
        address: $('#set-address').value,
      } });
      toast('Settings saved.');
      renderManage(['id:set-']);
    } catch (err) { toast(err.message, true); } finally { btn.disabled = false; }
  });

  $('#add-cabana').addEventListener('click', async (e) => {
    const btn = e.target;
    const name = $('#new-cabana-name').value.trim();
    if (!name) { toast('Give the new cabana a name first.', true); $('#new-cabana-name').focus(); return; }
    const pkgName = $('#new-cabana-pkg-name').value.trim();
    const pkgPriceRaw = $('#new-cabana-pkg-price').value.trim();
    const pkgPrice = parsePriceInput(pkgPriceRaw);
    if ((pkgName && !Number.isFinite(pkgPrice)) || (!pkgName && pkgPriceRaw)) {
      toast('For the first package, enter both a name and a price (for example Room Only, 15,000), or leave both empty.', true);
      return;
    }
    const photoFiles = Array.from(($('#new-cabana-photos').files || []));
    btn.disabled = true;
    try {
      const site = await api('createCabana', { cabana: {
        name, tagline: $('#new-cabana-tagline').value.trim(),
        pax: Number($('#new-cabana-pax').value) || 2,
        description: $('#new-cabana-desc').value.trim(),
        amenities: $('#new-cabana-amenities').value,
        packages: pkgName ? [{ name: pkgName, price: pkgPrice, checkIn: '2:00 PM', checkOut: '12:00 PM (next day)', badge: '', perks: ['Welcome drink'] }] : [],
      } });
      const created = (site.cabanas || []).filter((c) => c.name === name).pop();
      let photoNote = '';
      if (created && photoFiles.length) {
        const result = await uploadPhotos(created.id, photoFiles);
        photoNote = result.failed
          ? ` ${result.saved} photo(s) uploaded, ${result.failed} could not be uploaded — you can add those again below.`
          : ` ${result.saved} photo(s) uploaded.`;
      }
      toast(`Cabana added.${photoNote} You can add more packages and photos below.`, Boolean(photoNote && photoNote.includes('could not')));
      renderManage(['id:new-cabana-']);
    } catch (err) { toast(err.message, true); } finally { btn.disabled = false; }
  });

  $('#hero-upload').addEventListener('change', (e) => uploadSitePhoto(e.target, 'hero'));
  $('#about-upload').addEventListener('change', (e) => uploadSitePhoto(e.target, 'about'));
}

async function uploadSitePhoto(input, which) {
  const file = input.files && input.files[0];
  if (!file) return;
  try {
    const prepared = await preparePhoto(file);
    await api('uploadSitePhoto', { which, ...prepared });
    toast(`${which === 'hero' ? 'Hero' : 'About'} photo updated.`);
    renderManage();
  } catch (err) { toast(err.message, true); }
  input.value = '';
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1]);
    r.onerror = () => reject(new Error('Could not read the file.'));
    r.readAsDataURL(file);
  });
}

// Phone photos are often 5-15 MB, which is too large to send to the
// backend in one request and used to pop an error. Shrink large photos
// in the browser first (max 1920px, JPEG) so they save reliably; small
// photos are sent as they are. PNG/WebP are handled the same way.
async function preparePhoto(file) {
  const fallback = async () => {
    if (file.size > 4.5 * 1024 * 1024) {
      throw new Error(`"${file.name}" is too large to upload. Please choose a smaller photo (under 5 MB).`);
    }
    return { filename: file.name, contentType: file.type || '', data: await fileToBase64(file) };
  };
  try {
    if (!/^image\//.test(file.type || '') && !/\.(jpe?g|png|webp|gif|heic|heif|avif)$/i.test(file.name)) {
      throw new Error(`"${file.name}" is not a photo. Please choose a JPG, PNG or WebP photo.`);
    }
    if (file.size <= 1.5 * 1024 * 1024 && /image\/(jpeg|png|webp|gif)/.test(file.type || '')) return fallback();
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1920 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    if (bitmap.close) bitmap.close();
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
    if (!blob) return fallback();
    return {
      filename: file.name.replace(/\.[^.]+$/, '') + '.jpg',
      contentType: 'image/jpeg',
      data: await fileToBase64(blob),
    };
  } catch (err) {
    if (err && /not a photo|too large/.test(err.message)) throw err;
    return fallback();
  }
}

// Upload photos one by one so one bad photo never blocks the others.
async function uploadPhotos(cabanaId, files) {
  let saved = 0;
  let failed = 0;
  let lastError = '';
  for (const file of files) {
    try {
      const prepared = await preparePhoto(file);
      await api('uploadPhoto', { cabanaId, ...prepared });
      saved += 1;
    } catch (err) {
      failed += 1;
      lastError = err.message;
    }
  }
  return { saved, failed, lastError };
}

function readPkgRow(row, cabanaId, pkgId) {
  const get = (f) => { const el = row.querySelector(`[data-f="${f}"]`); return el ? el.value : ''; };
  return {
    id: pkgId, cabanaId,
    name: get('name'), price: parsePriceInput(get('price')),
    checkIn: get('checkIn'), checkOut: get('checkOut'),
    badge: get('badge'), perks: get('perks'),
  };
}

let brandTaps = [];

// ---- Global events ---------------------------------------------------------

document.addEventListener('click', async (e) => {
  const t = e.target.closest('[data-nav], [data-open-cabana], [data-thumb], [data-cabana-save], [data-cabana-del], [data-cabana-move], [data-pkg-save], [data-pkg-del], [data-pkg-move], [data-pkg-add], [data-photo-del], [data-photo-move], [data-car], [data-car-dot], [data-detail-car], #manage-done, #manage-logout, #login-back, #detail-back, #brand-home');
  if (!t) return;

  if (t.id === 'brand-home') {
    e.preventDefault();
    const now = Date.now();
    brandTaps = brandTaps.filter((ts) => now - ts < 3000);
    brandTaps.push(now);
    if (brandTaps.length >= 5) { brandTaps = []; openAdmin(); return; }
    show('website');
    return;
  }
  if (t.id === 'manage-done') { show('website'); return; }
  if (t.id === 'login-back') { history.replaceState(null, '', location.pathname); show('website'); return; }
  if (t.id === 'manage-logout') {
    try { await authApi('logout'); } catch (err) { /* token cleared below regardless */ }
    setAuthToken('');
    history.replaceState(null, '', location.pathname);
    toast('Logged out.');
    show('website');
    return;
  }
  if (t.dataset.car) {
    const c = state.site.cabanas.find((x) => x.id === Number(t.dataset.car));
    const n = c && c.images ? c.images.length : 1;
    state.cardImg[t.dataset.car] = ((state.cardImg[t.dataset.car] || 0) + Number(t.dataset.dir) + n) % n;
    carouselPausedUntil[t.dataset.car] = Date.now() + 8000;
    updateCardCarousel(t.dataset.car);
    return;
  }
  if (t.dataset.carDot) {
    state.cardImg[t.dataset.carDot] = Number(t.dataset.idx);
    carouselPausedUntil[t.dataset.carDot] = Date.now() + 8000;
    updateCardCarousel(t.dataset.carDot);
    return;
  }
  if (t.dataset.detailCar) {
    const c = state.site.cabanas.find((x) => x.id === state.detailId);
    const n = c && c.images && c.images.length ? c.images.length : 1;
    state.detailImg = (state.detailImg + Number(t.dataset.detailCar) + n) % n;
    carouselPausedUntil.detail = Date.now() + 8000;
    renderDetail();
    return;
  }
  if (t.id === 'detail-back') { show('website'); scrollToId('cabanas'); return; }

  if (t.dataset.nav) {
    e.preventDefault();
    const navEl = $('#main-nav'); if (navEl) navEl.classList.remove('open');
    const hb = $('#hamburger'); if (hb) hb.setAttribute('aria-expanded', 'false');
    show('website');
    setTimeout(() => { if (t.dataset.nav === 'home') window.scrollTo({ top: 0, behavior: 'smooth' }); else scrollToId(t.dataset.nav); }, 60);
    return;
  }
  if (t.dataset.openCabana) {
    state.detailId = Number(t.dataset.openCabana);
    state.detailImg = 0;
    show('detail');
    return;
  }
  if (t.dataset.thumb !== undefined && t.dataset.thumb !== '') {
    state.detailImg = Number(t.dataset.thumb);
    renderDetail();
    return;
  }

  const cabanaId = Number(t.dataset.cabana || t.dataset.cabanaSave || t.dataset.cabanaDel
    || t.dataset.cabanaMove || t.dataset.pkgAdd
    || (t.closest('[data-cabana-panel]') || {}).dataset?.cabanaPanel);
  const cabana = state.site.cabanas.find((c) => c.id === cabanaId);

  const run = async (fn, okMsg, clearPrefixes) => {
    t.disabled = true;
    try { await fn(); if (okMsg) toast(okMsg); renderManage(clearPrefixes); }
    catch (err) { toast(err.message, true); }
    finally { t.disabled = false; }
  };

  if (t.dataset.cabanaSave) {
    const panel = t.closest('[data-cabana-panel]');
    if (!panel.querySelector('[data-cf="name"]').value.trim()) {
      toast('Please enter a cabana name.', true);
      return;
    }
    const get = (f) => { const el = panel.querySelector(`[data-cf="${f}"]`); return el ? el.value : ''; };
    return run(() => api('updateCabana', { cabana: {
      id: cabanaId, name: get('name'), tagline: get('tagline'),
      pax: Number(get('pax')), description: get('description'), amenities: get('amenities'),
      packages: cabana.packages, images: cabana.images,
    } }), 'Cabana details saved.');
  }
  if (t.dataset.cabanaDel) {
    if (!confirm(`Delete “${cabana ? cabana.name : ''}” and all its packages and photos?`)) return;
    return run(() => api('deleteCabana', { id: cabanaId }), 'Cabana deleted.');
  }
  if (t.dataset.cabanaMove) {
    return run(() => api('moveCabana', { id: cabanaId, direction: t.dataset.dir }));
  }
  if (t.dataset.pkgSave) {
    const row = t.closest('[data-pkg]');
    const pkg = readPkgRow(row, cabanaId, Number(t.dataset.pkgSave));
    if (!pkg.name.trim()) { toast('Please enter a package name.', true); return; }
    if (!Number.isFinite(pkg.price)) { toast('Please enter a valid price (for example 15000 or 15,000).', true); return; }
    return run(() => api('updatePackage', { cabanaId, pkg }), 'Package saved — price range updated.');
  }
  if (t.dataset.pkgDel) {
    if (!confirm('Delete this package?')) return;
    return run(() => api('deletePackage', { cabanaId, packageId: Number(t.dataset.pkgDel) }), 'Package deleted.');
  }
  if (t.dataset.pkgMove) {
    return run(() => api('movePackage', { cabanaId, packageId: Number(t.dataset.pkgMove), direction: t.dataset.dir }));
  }
  if (t.dataset.pkgAdd) {
    const panel = t.closest('[data-cabana-panel]');
    const name = panel.querySelector('[data-newpkg="name"]').value.trim();
    const price = parsePriceInput(panel.querySelector('[data-newpkg="price"]').value);
    if (!name) { toast('Enter a package name first.', true); panel.querySelector('[data-newpkg="name"]').focus(); return; }
    if (!Number.isFinite(price)) { toast('Enter a valid package price (for example 15000 or 15,000).', true); panel.querySelector('[data-newpkg="price"]').focus(); return; }
    return run(
      () => api('createPackage', { cabanaId, pkg: { name, price, checkIn: '2:00 PM', checkOut: '12:00 PM (next day)', badge: '', perks: ['Welcome drink'] } }),
      'Package added.',
      [`newpkg:${cabanaId}:`],
    );
  }
  if (t.dataset.photoDel) {
    if (!confirm('Remove this photo?')) return;
    return run(() => api('deletePhoto', { cabanaId, imageId: Number(t.dataset.photoDel) }), 'Photo removed.');
  }
  if (t.dataset.photoMove) {
    return run(() => api('movePhoto', { cabanaId, imageId: Number(t.dataset.photoMove), direction: t.dataset.dir }));
  }
});

document.addEventListener('change', async (e) => {
  const input = e.target.closest('[data-photo-upload]');
  if (!input) return;
  const files = Array.from(input.files || []);
  if (!files.length) return;
  const cabanaId = Number(input.dataset.photoUpload);
  input.disabled = true;
  try {
    const result = await uploadPhotos(cabanaId, files);
    if (result.saved && !result.failed) toast(result.saved === 1 ? 'Photo uploaded.' : `${result.saved} photos uploaded.`);
    else if (result.saved) toast(`${result.saved} photo(s) uploaded. ${result.failed} could not be uploaded: ${result.lastError}`, true);
    else toast(result.lastError || 'Those photos could not be uploaded.', true);
    if (result.saved) renderManage();
  } catch (err) { toast(err.message, true); }
  input.disabled = false;
  input.value = '';
});

const hamburgerEl = $('#hamburger');
if (hamburgerEl) hamburgerEl.addEventListener('click', () => {
  const navEl = $('#main-nav');
  const open = navEl.classList.toggle('open');
  hamburgerEl.setAttribute('aria-expanded', String(open));
});
document.addEventListener('mouseover', (e) => {
  const car = e.target.closest('[data-carousel]');
  hoveredCarousel = car ? car.dataset.carousel : null;
});
document.addEventListener('focusin', (e) => {
  const car = e.target.closest('[data-carousel]');
  if (car) carouselPausedUntil[car.dataset.carousel] = Date.now() + 8000;
});

// ---- Boot ------------------------------------------------------------------

window.addEventListener('scroll', () => {
  $('#site-header').classList.toggle('scrolled', window.scrollY > 40);
}, { passive: true });

$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('#login-submit');
  const password = $('#login-password').value;
  if (state.setupRequired && password !== $('#login-confirm').value) {
    toast('Passwords do not match.', true);
    return;
  }
  btn.disabled = true;
  try {
    const data = await authApi(state.setupRequired ? 'setupAdmin' : 'login', { password });
    setAuthToken(data.token);
    $('#login-password').value = '';
    $('#login-confirm').value = '';
    toast(state.setupRequired ? 'Admin password created. Welcome!' : 'Welcome back!');
    show('manage');
  } catch (err) {
    if (err.data && err.data.setupRequired) { openAdmin(); }
    toast(err.message, true);
  } finally { btn.disabled = false; }
});

const reserveCabanaEl = $('#reserve-cabana');
if (reserveCabanaEl) reserveCabanaEl.addEventListener('change', fillReservePackages);
const reserveFormEl = $('#reserve-form');
if (reserveFormEl) {
  reserveFormEl.addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const cabana = state.site.cabanas.find((c) => String(c.id) === String(fd.get('cabana')));
    const pkgName = fd.get('package');
    const pkg = cabana && (cabana.packages || []).find((pkg2) => pkg2.name === pkgName);
    const msg = `Hello Sola Amithirigala! I would like to reserve the ${cabana ? cabana.name : ''} — ${pkgName}${pkg ? ` (${fmt(pkg.price)})` : ''}. Check-in: ${fd.get('checkin')}, Check-out: ${fd.get('checkout')}.`;
    window.open(`https://wa.me/${state.site.settings.whatsapp}?text=${encodeURIComponent(msg)}`, '_blank');
  });
}

window.addEventListener('hashchange', () => {
  if (location.hash === '#admin') openAdmin();
});

(async function boot() {
  try {
    await loadSite();
    if (location.hash === '#admin') { show('website'); openAdmin(); }
    else show('website');
  } catch (err) {
    $('#loading').innerHTML = `<p><strong>Could not load the site.</strong></p><p>${esc(err.message)}</p><p>On Netlify this usually means the Functions have not finished deploying yet — please wait a moment and refresh.</p>`;
  }
})();
