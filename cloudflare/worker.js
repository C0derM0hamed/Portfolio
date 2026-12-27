// Cloudflare Pages backend for the online dashboard (deployed as _worker.js).
// Same protocol idea as server.mjs, but with an email/password login.
//   DB (D1)    content, upload records, failed logins
//   FILES (KV) uploaded bytes, split into CHUNK-sized parts: "<file id>/<part>"
//   ASSETS     the deployed static site; also the initial content and uploads
// Secrets: ADMIN_EMAIL, ADMIN_KEY_HASH, SESSION_SECRET (see scripts/set-login.mjs).
import { CONTENT_PATH, MAX_FILE_BYTES, serializeContent, validatePath } from './admin/store.js';

const CHUNK = 4 * 1024 * 1024;
const MAX_JSON_BYTES = 1024 * 1024; // a D1 row holds at most 2 MB
const MAX_FAILS = 8;
const FAIL_WINDOW_MS = 15 * 60 * 1000;
const STAGING_TTL_MS = 24 * 3600 * 1000;
const REMEMBER_S = 30 * 24 * 3600;
const SESSION_S = 12 * 3600;
const COOKIE = '__Host-admin';
const TYPES = {
  webp: 'image/webp', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  svg: 'image/svg+xml', avif: 'image/avif', mp4: 'video/mp4', webm: 'video/webm',
  woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf', otf: 'font/otf',
};

class HttpError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha256 = async (data) => hex(await crypto.subtle.digest('SHA-256', typeof data === 'string' ? enc.encode(data) : data));
const randomId = () => hex(crypto.getRandomValues(new Uint8Array(16)));

const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status,
  headers: {
    'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers,
  },
});

function sameText(a, b) {
  const x = enc.encode(a);
  const y = enc.encode(b);
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

// --- Session ---------------------------------------------------------------

async function sign(env, payload) {
  // The password hash is part of the key, so changing the password ends every session.
  const key = await crypto.subtle.importKey(
    'raw', enc.encode(`${env.SESSION_SECRET}:${env.ADMIN_KEY_HASH}`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  );
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(payload)));
}

const configured = (env) => Boolean(env.ADMIN_EMAIL && env.ADMIN_KEY_HASH && env.SESSION_SECRET);

async function isLoggedIn(request, env) {
  if (!configured(env)) return false;
  const m = new RegExp(`(?:^|;\\s*)${COOKIE}=(\\d+)\\.([0-9a-f]{64})(?:;|$)`).exec(request.headers.get('Cookie') || '');
  if (!m || Number(m[1]) < Date.now()) return false;
  return sameText(m[2], await sign(env, m[1]));
}

function clientKey(request) {
  const ip = request.headers.get('CF-Connecting-IP') || 'local';
  return ip.includes(':') ? ip.split(':').slice(0, 4).join(':') : ip; // one IPv6 customer owns a whole /64
}

async function login(request, env) {
  if (!configured(env)) throw new HttpError(503, 'network', 'Login is not configured yet.');
  const { email, key, remember } = await readJson(request, 4096);
  if (typeof email !== 'string' || typeof key !== 'string') throw new HttpError(400, 'invalid', 'email and key are required.');
  const now = Date.now();
  const who = clientKey(request);
  // Counted before checking, so parallel guesses cannot slip past the limit.
  const row = await env.DB.prepare(
    `INSERT INTO login_fails (client, fails, since) VALUES (?1, 1, ?2)
     ON CONFLICT (client) DO UPDATE SET
       fails = CASE WHEN since < ?3 THEN 1 ELSE fails + 1 END,
       since = CASE WHEN since < ?3 THEN ?2 ELSE since END
     RETURNING fails`,
  ).bind(who, now, now - FAIL_WINDOW_MS).first();
  if (row.fails > MAX_FAILS) throw new HttpError(429, 'rate_limited', 'Too many attempts. Try again in 15 minutes.');
  const okEmail = sameText(email.trim().toLowerCase(), env.ADMIN_EMAIL.trim().toLowerCase());
  const okKey = sameText(await sha256(key), env.ADMIN_KEY_HASH);
  if (!okEmail || !okKey) throw new HttpError(401, 'auth', 'Wrong email or password.');
  await env.DB.prepare('DELETE FROM login_fails WHERE client = ?1 OR since < ?2').bind(who, now - FAIL_WINDOW_MS).run();
  const seconds = remember ? REMEMBER_S : SESSION_S;
  const exp = String(now + seconds * 1000);
  return json({ ok: true }, 200, {
    'Set-Cookie': `${COOKIE}=${exp}.${await sign(env, exp)}; Path=/; HttpOnly; Secure; SameSite=Strict${remember ? `; Max-Age=${seconds}` : ''}`,
  });
}

// --- Content ---------------------------------------------------------------

async function readJson(request, limit) {
  if (!/^application\/json\b/i.test(request.headers.get('Content-Type') || '')) {
    throw new HttpError(415, 'invalid', 'Content-Type must be application/json.');
  }
  if (Number(request.headers.get('Content-Length')) > limit) throw new HttpError(413, 'too_large', 'Request body too large.');
  const buf = await request.arrayBuffer();
  if (buf.byteLength > limit) throw new HttpError(413, 'too_large', 'Request body too large.');
  try {
    const value = JSON.parse(new TextDecoder().decode(buf));
    if (value && typeof value === 'object') return value;
  } catch { /* below */ }
  throw new HttpError(400, 'invalid', 'Body must be a JSON object.');
}

/** Current content; the deployed content/site.json is copied to the database the first time only. */
async function readContent(env, origin) {
  const select = () => env.DB.prepare('SELECT body, revision FROM content WHERE id = 1').first();
  const row = await select();
  if (row) return row;
  const res = await env.ASSETS.fetch(new URL(`/${CONTENT_PATH}`, origin));
  if (!res.ok) throw new HttpError(404, 'not_found', `${CONTENT_PATH} does not exist.`);
  const body = await res.text();
  await env.DB.prepare('INSERT OR IGNORE INTO content (id, body, revision, save_id) VALUES (1, ?1, ?2, ?3)')
    .bind(body, await sha256(body), 'seed').run();
  return select();
}

const uploadPath = (value) => {
  let path;
  try { path = validatePath(value); } catch (e) { throw new HttpError(400, 'invalid', e.message); }
  if (path === CONTENT_PATH) throw new HttpError(400, 'invalid', 'Use /api/save for the content file.');
  return path;
};

const partCount = (size) => Math.ceil(size / CHUNK);

async function dropFiles(env, rows) {
  for (const { id, size } of rows) {
    await Promise.all(Array.from({ length: partCount(size) }, (_, i) => env.FILES.delete(`${id}/${i}`)));
    await env.DB.batch([
      env.DB.prepare('DELETE FROM parts WHERE file = ?1').bind(id),
      env.DB.prepare('DELETE FROM files WHERE id = ?1').bind(id),
    ]);
  }
}

async function startUpload(env, url) {
  const path = uploadPath(url.searchParams.get('path'));
  const size = Number(url.searchParams.get('size'));
  if (!Number.isSafeInteger(size) || size <= 0) throw new HttpError(400, 'invalid', 'size is required.');
  if (size > MAX_FILE_BYTES) throw new HttpError(413, 'too_large', 'File is larger than 100 MB.');
  const id = randomId();
  await env.DB.prepare("INSERT INTO files (id, path, size, state, created) VALUES (?1, ?2, ?3, 'staged', ?4)")
    .bind(id, path, size, Date.now()).run();
  return json({ ok: true, id, chunk: CHUNK }, 201);
}

async function putPart(request, env, url) {
  const id = url.searchParams.get('id') || '';
  const n = Number(url.searchParams.get('part'));
  const file = await env.DB.prepare("SELECT size FROM files WHERE id = ?1 AND state = 'staged'").bind(id).first();
  if (!file || !Number.isInteger(n) || n < 0 || n >= partCount(file.size)) throw new HttpError(400, 'invalid', 'Unknown upload.');
  const expected = Math.min(CHUNK, file.size - n * CHUNK);
  if (Number(request.headers.get('Content-Length')) > expected) throw new HttpError(413, 'too_large', 'Part is too large.');
  const body = await request.arrayBuffer();
  if (body.byteLength !== expected) throw new HttpError(400, 'invalid', 'Part has the wrong size.');
  await env.FILES.put(`${id}/${n}`, body);
  await env.DB.prepare('INSERT OR IGNORE INTO parts (file, n) VALUES (?1, ?2)').bind(id, n).run();
  return json({ ok: true });
}

async function discardUpload(env, url) {
  const { results } = await env.DB.prepare("SELECT id, size FROM files WHERE id = ?1 AND state = 'staged'")
    .bind(url.searchParams.get('id') || '').all();
  await dropFiles(env, results);
  return json({ ok: true });
}

async function save(request, env, ctx, origin) {
  const { content, revision, files = [], deletes = [] } = await readJson(request, MAX_JSON_BYTES);
  if (typeof revision !== 'string' || !revision) throw new HttpError(400, 'invalid', 'revision is required.');
  if (!content || typeof content !== 'object' || Array.isArray(content)) throw new HttpError(400, 'invalid', 'content must be a JSON object.');
  if (!Array.isArray(files) || !Array.isArray(deletes)) throw new HttpError(400, 'invalid', 'files and deletes must be arrays.');

  const seen = new Set();
  const once = (value) => {
    const path = uploadPath(value);
    if (seen.has(path)) throw new HttpError(400, 'invalid', `Path used twice: ${path}`);
    seen.add(path);
    return path;
  };
  const uploads = files.map((f) => ({ path: once(f && f.path), id: String(f.id) }));
  const removals = deletes.map(once);

  const known = await env.DB.prepare(
    `SELECT id, path, size, (SELECT COUNT(*) FROM parts WHERE file = files.id) AS got
     FROM files WHERE state = 'staged' AND id IN (SELECT value FROM json_each(?1))`,
  ).bind(JSON.stringify(uploads.map((u) => u.id))).all();
  for (const u of uploads) {
    const f = known.results.find((r) => r.id === u.id);
    if (!f || f.path !== u.path || f.got !== partCount(f.size)) {
      throw new HttpError(400, 'invalid', `Upload for ${u.path} is missing or incomplete; please retry.`);
    }
  }

  await readContent(env, origin); // makes sure the row exists
  const body = serializeContent(content);
  const next = await sha256(body);
  const saveId = randomId();
  // One transaction. Everything after the first statement only applies if that statement did.
  const mine = 'EXISTS (SELECT 1 FROM content WHERE id = 1 AND save_id = ?1)';
  const [updated] = await env.DB.batch([
    env.DB.prepare('UPDATE content SET body = ?1, revision = ?2, save_id = ?3 WHERE id = 1 AND revision = ?4')
      .bind(body, next, saveId, revision),
    env.DB.prepare(`UPDATE files SET state = 'dropped' WHERE state = 'live' AND path IN (SELECT value FROM json_each(?2)) AND ${mine}`)
      .bind(saveId, JSON.stringify([...seen])),
    env.DB.prepare(`UPDATE files SET state = 'live' WHERE state = 'staged' AND id IN (SELECT value FROM json_each(?2)) AND ${mine}`)
      .bind(saveId, JSON.stringify(uploads.map((u) => u.id))),
  ]);
  if (!updated.meta.changes) {
    throw new HttpError(409, 'conflict', 'The content changed since it was loaded. Reload and apply your edits again.');
  }
  ctx.waitUntil((async () => {
    const { results } = await env.DB.prepare(
      "SELECT id, size FROM files WHERE state = 'dropped' OR (state = 'staged' AND created < ?1) LIMIT 5",
    ).bind(Date.now() - STAGING_TTL_MS).all();
    await dropFiles(env, results);
  })().catch((e) => console.error('cleanup', e)));
  return json({ ok: true, revision: next, removed: removals.length });
}

// --- Uploaded files ----------------------------------------------------------

function parseRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec((header || '').trim());
  if (!m || (!m[1] && !m[2])) return null;
  if (!m[1]) return Number(m[2]) === 0 ? 'bad' : { start: Math.max(0, size - Number(m[2])), end: size - 1 };
  const start = Number(m[1]);
  if (start >= size) return 'bad';
  const end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  return end < start ? null : { start, end };
}

async function serveUpload(request, env, url) {
  const path = url.pathname.slice(1);
  let file = null;
  try {
    validatePath(path);
    file = await env.DB.prepare("SELECT id, size FROM files WHERE path = ?1 AND state = 'live'").bind(path).first();
  } catch { /* not a possible upload name */ }
  if (!file) return env.ASSETS.fetch(request); // shipped with the site

  const ext = path.slice(path.lastIndexOf('.') + 1);
  const etag = `"${file.id}"`;
  const headers = new Headers({
    'Content-Type': TYPES[ext], ETag: etag, 'Accept-Ranges': 'bytes',
    'Cache-Control': 'public, max-age=86400', 'X-Content-Type-Options': 'nosniff',
  });
  // An SVG opened directly is a document on our origin: never let it run scripts.
  if (ext === 'svg') headers.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox");
  if (request.headers.get('If-None-Match')?.includes(etag)) return new Response(null, { status: 304, headers });

  let start = 0;
  let end = file.size - 1;
  let status = 200;
  const ifRange = request.headers.get('If-Range');
  const range = !ifRange || ifRange === etag ? parseRange(request.headers.get('Range'), file.size) : null;
  if (range === 'bad') return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${file.size}` } });
  if (range) {
    ({ start, end } = range);
    status = 206;
    headers.set('Content-Range', `bytes ${start}-${end}/${file.size}`);
  }
  headers.set('Content-Length', String(end - start + 1));
  if (request.method === 'HEAD') return new Response(null, { status, headers });

  let n = Math.floor(start / CHUNK);
  const last = Math.floor(end / CHUNK);
  const readPart = async () => {
    const buf = await env.FILES.get(`${file.id}/${n}`, { type: 'arrayBuffer', cacheTtl: 86400 });
    if (!buf) throw new Error(`Missing part ${n} of ${path}`);
    const base = n * CHUNK;
    n += 1;
    return new Uint8Array(buf).subarray(Math.max(0, start - base), Math.min(buf.byteLength, end - base + 1));
  };
  const first = await readPart(); // a missing file fails before the headers are sent
  const { readable, writable } = new FixedLengthStream(end - start + 1);
  (async () => {
    const writer = writable.getWriter();
    try {
      await writer.write(first);
      while (n <= last) await writer.write(await readPart());
      await writer.close();
    } catch (e) {
      await writer.abort(e).catch(() => {}); // also reached when the visitor stops a video
    }
  })();
  return new Response(readable, { status, headers });
}

// --- Routing -----------------------------------------------------------------

async function handleApi(request, env, ctx, url) {
  const route = `${request.method} ${url.pathname.slice('/api/'.length)}`;
  if (request.method !== 'GET') {
    if (request.headers.get('Origin') !== url.origin || request.headers.get('X-Portfolio-Admin') !== '1') {
      throw new HttpError(403, 'permission', 'Cross-origin write refused.');
    }
  }
  if (route === 'GET ping') return json({ ok: true, mode: 'cloud', loggedIn: await isLoggedIn(request, env) });
  if (route === 'POST login') return login(request, env);
  if (route === 'POST logout') return json({ ok: true }, 200, { 'Set-Cookie': `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0` });
  if (!(await isLoggedIn(request, env))) throw new HttpError(401, 'auth', 'Please log in.');
  if (route === 'GET content') {
    const { body, revision } = await readContent(env, url.origin);
    return json({ content: JSON.parse(body), revision });
  }
  if (route === 'POST upload') return startUpload(env, url);
  if (route === 'PUT upload') return putPart(request, env, url);
  if (route === 'DELETE upload') return discardUpload(env, url);
  if (route === 'POST save') return save(request, env, ctx, url.origin);
  throw new HttpError(404, 'not_found', 'Unknown API endpoint.');
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const reading = request.method === 'GET' || request.method === 'HEAD';
    try {
      if (url.pathname.startsWith('/api/')) return await handleApi(request, env, ctx, url);
      if (reading && url.pathname === `/${CONTENT_PATH}`) {
        const { body, revision } = await readContent(env, url.origin);
        const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache', ETag: `"${revision}"` };
        if (request.headers.get('If-None-Match')?.includes(revision)) return new Response(null, { status: 304, headers });
        return new Response(request.method === 'HEAD' ? null : body, { headers });
      }
      if (reading && url.pathname.startsWith('/uploads/')) return await serveUpload(request, env, url);
      return await env.ASSETS.fetch(request);
    } catch (err) {
      if (err instanceof HttpError) return json({ ok: false, error: err.code, message: err.message }, err.status);
      console.error(err);
      // The public site must still open if the database is unavailable.
      if (reading && url.pathname === `/${CONTENT_PATH}`) return env.ASSETS.fetch(request);
      return json({ ok: false, error: 'network', message: 'Internal server error.' }, 500);
    }
  },
};
