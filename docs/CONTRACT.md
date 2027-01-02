# عقد المشروع / Project contract

Static site, no build step, no runtime dependencies. Must work from a sub-path (`/Portfolio/`), so **every URL is relative**.

- `index.html` + `assets/css/style.css` + `assets/js/main.js` – public site. Everything visible is rendered from `content/site.json`.
- `assets/js/crumple.js` – paper crumple sprite generator.
- `admin/` – dashboard. `admin/store.js` – persistence. `server.mjs` – local editing server.
- `previews/` (PHP hosting only) – reduced copies of the pictures in `uploads/`, made on first request by `php/api.php`. `.htaccess` answers `uploads/x.webp` with them, so visitors never receive a full-size design. Safe to delete; they are made again.
- `uploads/` – files uploaded from the dashboard. `assets/sample/` – placeholder artwork.

## content/site.json
The committed file is the schema by example. Asset paths are relative to the site root (`uploads/x.webp`) or absolute `https://` URLs. Empty string = none.
- `sections.*` booleans show/hide sections. `theme.*` are `#RRGGBB` colours.
- Page background = gradient `theme.bgTop` → `bg` → `bgDeep`. `light.*` (optional booleans) puts a section on the light background, coloured by `theme.altBg/altText/altAccent`.
- `order` (optional): section ids in page order; the hero is always first and the menu follows it.
- `design`: `{arabicFont, displayFont, intro, cursor}` (fonts from the list in `render.js`). `work.minTiles`: designs repeat on the sphere up to this many tiles; every project always has a tile.
- `work.projects[]`: `{title, categoryEn, images:[{src, ratio}]}`; ratio = width/height.
- `videos.items[]`: `{title, type, src, poster, ratio:"9:16"|"16:9"|"1:1"|"4:5"}`.
- `clients.items[]`: `{text, role}`. `services.items[].icon` is 1–6.
- Settings added later have defaults in `assets/js/defaults.js`; the site and the dashboard both pass content through `withDefaults()`, so deploying new code never requires rewriting the live `site.json`.
- `logos.items[]` and `reports.items[]` have the shape of `work.projects[]`; a report also has `direction: "rtl"|"ltr"` and its images are its pages. Reports show as one endless moving row (`data-loop` with `data-hold`: pauses under the pointer, has arrows). `partners.logos[]`: `{src, ratio, bg?}`: a picture with its own background shows untouched; a transparent one gets `bg`, else `partners.paleBg`/`colorBg` (white/coloured logos), else no colour unless it would be invisible.
- `theme.title/number/altTitle/altNumber`: title and number colours on dark/light sections. `design.customFonts[]`: `{name, weight, src, size?}`, scaled automatically to the height of the default font, then by `size` percent; files with the same name are weights of one font.
- `contact.notifyEmail`: each contact message is also mailed here by `php/api.php` (empty = off; the same default is in `defaults.js` and `api.php`).
- `contact.form` texts of the contact box. Messages are stored by `php/api.php` in `portfolio-data/messages.json`, outside the public folder: `POST api/message` (public, 6 per hour per visitor), `GET/POST api/messages` (login).
- `contact.socials[].icon`: instagram | whatsapp | facebook | behance | linkedin | youtube | tiktok | x | email | link.

## Crumple – `assets/js/crumple.js` (ES module)
`export async function crumpleSprite(imageSource, {width, height, frames = 12, pad, seed = 1, scale = 1.5}) -> Promise<string>`

The site itself calls `crumpleInBackground(image, opts)`: same result, drawn in a worker, falling back to `crumpleSprite()`.
Returns an object URL of a horizontal PNG/WebP sprite, `frames` cells wide. A cell is `(width+2*pad) × (height+2*pad)` CSS px times `scale`. Frame 0 = flat image exactly filling the inner `width×height` rect at offset `pad`; last frame = fully crumpled ball. Transparent background. `imageSource` = HTMLImageElement | HTMLCanvasElement | ImageBitmap (same-origin/CORS-clean).

## Store – `admin/store.js` (ES module)
```js
export async function detectMode()            // 'local' | 'cloud' | 'github'  (GET ../api/ping -> {ok:true,mode})
export function createLocalStore()            // Store
export function createCloudStore()            // Store + isLoggedIn(), login({email,password,remember}), logout()
export function createGitHubStore({owner, repo, branch, token}) // Store
export function guessRepo(location)           // {owner, repo, branch:'main'}; from *.github.io URL, else C0derM0hamed/Portfolio
// Store:
//   async verify() -> {ok:true,label} ; throws StoreError
//   async load()   -> {content, revision}
//   async save({content, files:[{path, blob}], deletes:[path], revision, message, onProgress(0..1)}) -> {revision, url?}
export class StoreError extends Error { code } // 'auth' | 'not_found' | 'permission' | 'conflict' | 'network' | 'too_large' | 'invalid' | 'rate_limited'
```
Only `content/site.json` and `uploads/<safe-name>` can be written or deleted. A stale `revision` throws `conflict` rather than overwriting.

## Live preview (dashboard iframe → `../index.html?preview=1`)
Same-origin `postMessage`, origin checked both ways.
- page → parent `{type:'preview-ready'}` every time it loads, then waits for content.
- parent → page `{type:'preview-content', content, assets, scrollTo?}`; `assets` maps an unsaved `uploads/...` path to a blob URL. If already rendered, the page keeps its scroll position, reloads itself and asks again. `scrollTo` = optional section id.
- parent → page `{type:'preview-theme', theme}` applies colours instantly without reloading.
