# Sola Amithirigala — Netlify Site (Website + Admin Backend)

A complete, deploy-ready copy of the Sola Amithirigala luxury villa website,
with the full admin backend, built to run on **Netlify** — no other hosting,
database, or credentials needed.

- **Website view:** hero, About, cabana cards showing the full price range,
  cabana detail pages with galleries and Available Packages (price,
  check-in/out times, perks), Luxury Packages cards and gold Package
  Pricing panel, contact section with map,
  and a WhatsApp reservation form that includes the chosen cabana and package.
- **Manage view (hidden admin login, see below):** add / edit / delete /
  reorder cabanas; edit / add / reorder / delete **package prices** (the
  card price range is worked out from the package prices automatically);
  upload / remove / reorder photos; edit phone, WhatsApp, email, address
  and reception hours; change the admin password; log out.
- **Look:** an exact copy of the original site
  (https://solaamithirigala.vercel.app) — transparent header over the
  full-screen hero with white nav links and the full transparent logo,
  switching on scroll to a blurred dark header with gold links and gold
  mark; bold/ExtraBold Inter headings (“Luxury Redefined” and section,
  cabana, package, contact and footer headings — the original headings
  carry a font-playfair class with no CSS definition, so they render bold
  Inter, not serif) with Inter body text; flat black/40 hero overlay;
  cabana card descriptions truncated as on the original; gold
  `#D4AF37` and gray-900 colours; staggered hero entrance animation,
  scroll-reveal sections, auto-playing cabana photo carousels (dots/arrows
  still work, pausing on hover/interaction), smooth-scroll nav, original
  Luxury Packages cards and gold Package Pricing panel, dark contact section
  with map and reservation form, footer with the transparent logo directly
  on the dark background, and a mobile hamburger menu.
- **This zip supersedes the earlier 2026-12-09 zips** uploaded to Netlify
  (melodic-sprite-d7556c.netlify.app, then ubiquitous-manatee-60d1cd.netlify.app).
  The first predated the exact-theme restoration; the second had the exact
  theme but only one photo per cabana; the third had all photos but the
  cabana detail pages and several homepage details still differed from the
  original, and a later version wrongly used serif Playfair headings. This
  zip is the systematic exact-copy version with bold Inter headings, flat
  black/40 hero overlay and truncated card descriptions: original
  container/typography/spacing, full About copy, all amenities on cards,
  original cabana detail hero + mosaic gallery + amenity/package/booking
  layout, and all 31 original cabana photos. See comparison/DIFFERENCES.md
  in the project folder for the section-by-section list. Re-upload this zip
  (CLI or Git, below)
  to replace it.
- **Adding items fixed (2026-12-09):** the Add package, Save cabana,
  Delete/move cabana buttons were not sending the cabana id, so those
  adds/saves popped “Cabana not found”. Prices can now be typed as
  `15000`, `15,000` or `Rs 15,000`; empty optional fields keep sensible
  defaults instead of wiping values; large phone photos are shrunk in the
  browser before upload and several photos can be chosen at once; typed
  Manage edits are kept when the page re-renders after a save; a new
  cabana can be added together with its amenities, first package and
  photos. Upload this zip the same way as before — that upload method
  already runs the backend correctly; no CLI or Git is needed.
- **Backend:** Netlify Functions (`netlify/functions/`) backed by
  **Netlify Blobs** for persistence. No external database and no secrets to
  set up — Blobs is enabled automatically for Netlify sites that use
  Functions. The data is seeded from `netlify/functions/seed.json` on the
  very first request; later edits are stored in Blobs and are never
  overwritten by a re-deploy.

## Prices and content (seeded data)

All prices are exactly as on the original site:

| Cabana | Guests | Range | Packages |
|---|---|---|---|
| Triple Cabana | 3 | Rs 17,000 – 28,500 | Room Only 17,000; Bed & Breakfast 21,000; Half Board 24,000; Full Board 28,500 |
| Cabana A | 2 | Rs 10,000 – 27,000 | Couple Day Outing 13,750; Room Only 10,000; Bed & Breakfast 13,750; Half Board 16,000; Full Board 19,000; Honeymoon 27,000 (Most Popular) |
| DK 16 Private Pool | 2 | Rs 22,000 – 43,500 | Couple Day Outing 22,000; Room Only 25,000; Bed & Breakfast 28,500; Half Board 32,500; Full Board 36,500; Honeymoon 43,500 (Most Popular) |
| ANJI 69 Private Pool Cabana | 2 | Rs 22,000 – 43,500 | Same six prices as DK 16 |

Contact: +94 741168476 · WhatsApp 94741168476 · solaamithirigala@gmail.com ·
Sola Amithirigala, Halgahahena, Udakanugala, Amithirigala, Sri Lanka ·
Reception 08:00–21:00.

## Photos

All 33 original photos are included in `public/images/`, recovered from the
original site's homepage galleries in their original order: `hero.jpg`,
`about.jpg`, Triple Cabana `triple-1.jpg` … `triple-9.jpg` (9), Cabana A
`cabanaa-1.jpg` … `cabanaa-10.jpg` (10), DK 16 `dk16-1.jpg` …
`dk16-5.jpg` (5), and ANJI 69 `anji-1.jpg` … `anji-7.jpg` (7). The first
photo of each cabana is its original cover (Triple: veranda; Cabana A:
bathroom — that is genuinely the original's first Cabana A photo; DK 16:
stone exterior; ANJI 69: private pool), so the auto-playing carousels
rotate through the same galleries as the original.
`public/images/placeholder.svg` is only shown for a cabana with no photos
at all (for example a newly added cabana).

**Already deployed an earlier zip?** This version is seed version 2. On
the first request after re-deploying, the site automatically restores the
full original galleries above in place of the old single-cover galleries.
Owner-uploaded photos are kept after the originals, and package prices,
settings edits and the admin password are not touched. You do not need to
delete your Netlify data or re-create your password.

## Deploy to Netlify

You need a Netlify account (free tier is enough). Pick one method.

### Option A — Netlify CLI (recommended)

```bash
cd sola-amithirigala-netlify
npm install
npm run build        # validates the seed data and files
netlify login        # opens netlify.com in your browser to sign in
netlify deploy --build --prod
```

The first deploy creates the site. Netlify prints the live URL
(`https://<random-name>.netlify.app`). Rename it under **Site settings →
Site details → Change site name**, and point your own domain there if you
have one. **Open the live site once** — that first visit seeds the Blobs
store with the cabanas and prices above. (Blobs only activates after the
first deploy; the seed happens on the first API request.)

### Option B — Git-based deploy

1. Push this folder to a GitHub / GitLab / Bitbucket repo.
2. In Netlify: **Add new site → Import an existing project** → pick the repo.
3. Build settings: **Build command** `npm run build`, **Publish directory**
   `public`, **Functions directory** `netlify/functions`. (Netlify usually
   detects these from `netlify.toml` automatically.)
4. **Deploy site**, then open the live URL once to seed the data (see above).

### Option C — Netlify Drop (drag-and-drop)

1. Make a zip of this folder (excluding `node_modules` — a ready-made one is
   `sola-amithirigala-netlify.zip` next to this README).
2. Go to https://app.netlify.com/drop while signed in and drag the zip in.
3. Open the live URL once to seed the data (see above).

> Note: Netlify Drop may not include Functions. If the Functions do not
> appear after a Drop deploy (the site will not load its data and the admin
> login will not work), use Option A (CLI) or B (Git) instead — those always
> include Functions. CLI or Git deploy is recommended.

## After deploying

- **Website:** open the live URL. Check the four price ranges and open
  Cabana A — Couple Day Outing should read **Rs 13,750**. Customers see only
  the website — there is **no visible Manage or admin link** anywhere.
- **Log in as admin (hidden):** tap/click the **Sola Amithirigala logo at
  the top five times**, or open the site with **`#admin`** at the end of the
  URL (for example `https://your-site.netlify.app/#admin`).
  - **First time:** it asks you to **create your admin password** (at least
    8 characters, typed twice). There is no pre-set or default password in
    this project — the password you create is the only one. Keep it
    somewhere safe.
  - **After that:** the same hidden login asks for that password and opens
    **Manage**, which has **Log out** and a change-password panel.
- Edit a package price in Manage, save, and check the card range updates.
- Check each cabana card: the photos should auto-play through the full
  original gallery (Triple 9, Cabana A 10, DK 16 5, ANJI 69 7).
- **Custom domain:** Site settings → Domain management → Add a domain.

## Admin login security

Every editing action in the Netlify Functions is checked on the server:
writes without a valid admin session are rejected, a wrong password is
rejected, first-time password setup refuses to run a second time, and
logging out invalidates the session token. Only a salted hash of the
password and hashed session tokens are stored in Netlify Blobs — the
password itself is never stored, logged or sent back. Owner edits and the
admin password live in Blobs, so they survive re-deploys and are never
overwritten by the seed data.

> **Status:** Muse has **not deployed** this updated version. An earlier
> zip was uploaded to Netlify by the site owner; re-uploading this zip
> replaces it. Production Netlify Blobs behaviour can only be confirmed
> after that real deploy. The steps above are for deploying to your own
> Netlify account.

## Local development and tests

```bash
npm install
npm run build   # validates seed data, prices and files
npm test        # API tests: seeding, admin login/auth, price-range updates, photo upload/serve/delete, persistence
npm run dev     # local server at http://localhost:8888 (serves public/ + real Functions)
```

`npm run dev` keeps its data in `.local-data/` inside this folder (ignored by
git) — it does not touch the live Netlify data.

## Project layout

```
netlify.toml                  # publish = public, functions = netlify/functions
package.json                  # scripts + @netlify/blobs dependency
README.md                     # this file
public/
  index.html  styles.css  app.js        # the whole frontend (no framework)
  images/                     # hero, about, 31 original cabana photos, transparent logo + logo-light, placeholder.svg
netlify/functions/
  api.js                      # all admin actions (GET site + POST mutations)
  photo.js                    # serves uploaded photos from Blobs
  store.js                    # Blobs storage (local-file fallback for tests)
  seed.json                   # seed v2: 4 cabanas, 22 packages, 31 photos, contact settings
scripts/
  validate.js  test-api.js  dev-server.js
```

## How the backend works

- `GET /.netlify/functions/api?action=get` returns the whole site.
- Auth actions (`authStatus`, `setupAdmin`, `login`, `logout`,
  `changePassword`) manage the hidden admin login.
- `POST /.netlify/functions/api` with `{ "action": ... }` and an
  `Authorization: Bearer <session token>` header performs one change
  (`updateSettings`, `createCabana`, `updateCabana`, `deleteCabana`,
  `moveCabana`, `createPackage`, `updatePackage`, `deletePackage`,
  `movePackage`, `uploadPhoto`, `deletePhoto`, `movePhoto`,
  `uploadSitePhoto`) and returns the updated site. Without a valid token
  every one of these is rejected with 401.
- Every package change re-computes that cabana's `priceFrom`/`priceTo` from
  the package prices, so the card range can never drift from the packages.
- Uploaded photos are stored in the `sola-photos` Blob store and served by
  `GET /.netlify/functions/photo?key=...`. Seeded photos are plain files in
  `public/images/`.
