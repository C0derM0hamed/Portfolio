#!/usr/bin/env node
// Local editing server: serves the static site and the dashboard API used by
// createLocalStore() in admin/store.js. Node 20+, built-in modules only.
//
//   npm run dev            (PORT=5173 by default, tries the next free port)
//   ROOT=/some/dir PORT=0 node server.mjs
//
// Security model: bound to 127.0.0.1; Host must be localhost/127.0.0.1 (DNS rebinding);
// writes need a same-origin Origin plus the X-Portfolio-Admin header (CSRF); only
// content/site.json and uploads/<safe-name> are writable; dotfiles are never served.

import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CONTENT_PATH, MAX_FILE_BYTES, StoreError, serializeContent, validatePath } from './admin/store.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MAX_JSON_BYTES = 10 * 1024 * 1024;
const STAGING_TTL_MS = 60 * 60 * 1000;
const ADMIN_HEADER = 'x-portfolio-admin';

const MIME = {
  html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8',
  json: 'application/json; charset=utf-8', map: 'application/json; charset=utf-8',
  webmanifest: 'application/manifest+json; charset=utf-8', txt: 'text/plain; charset=utf-8',
  md: 'text/markdown; charset=utf-8', xml: 'application/xml; charset=utf-8',
  svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', pdf: 'application/pdf', wasm: 'application/wasm',
};

class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const within = (parent, child) => child === parent || child.startsWith(parent.endsWith(path.sep) ? parent : parent + path.sep);
const exists = (p) => fsp.lstat(p).then(() => true, (e) => (e.code === 'ENOENT' ? false : Promise.reject(e)));

function baseHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
}

function sendJson(res, status, data) {
  const body = Buffer.from(JSON.stringify(data));
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': body.length });
  res.end(body);
}

function sendError(res, status, code, message) {
  if (res.headersSent) { res.destroy(); return; }
  sendJson(res, status, { ok: false, error: code, message });
}

function sendText(res, status, text, extra = {}) {
  const body = Buffer.from(text);
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': body.length, ...extra });
  res.end(body);
}

function hostAllowed(host) {
  return typeof host === 'string' && /^(localhost|127\.0\.0\.1)(:\d{1,5})?$/i.test(host);
}

function parseRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header).trim());
  if (!m || (m[1] === '' && m[2] === '')) return null; // unsupported/multi-range: send the whole file
  let start;
  let end;
  if (m[1] === '') {
    const suffix = Number(m[2]);
    if (suffix === 0 || size === 0) return 'unsatisfiable';
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === '' ? size - 1 : Number(m[2]);
    if (m[2] !== '' && end < start) return null;
    if (start >= size) return 'unsatisfiable';
    end = Math.min(end, size - 1);
  }
  return { start, end };
}

async function readJsonBody(req, limit) {
  const declared = Number(req.headers['content-length']);
  if (declared > limit) throw new HttpError(413, 'too_large', 'Request body too large.');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, 'too_large', 'Request body too large.');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'invalid', 'Body must be JSON.');
  }
}

async function writeFileAtomic(target, data) {
  const tmp = path.join(path.dirname(target), `.${path.basename(target)}.${crypto.randomBytes(6).toString('hex')}.tmp`);
  try {
    const fh = await fsp.open(tmp, 'wx', 0o644);
    try {
      await fh.writeFile(data);
      await fh.sync();
    } finally {
      await fh.close();
    }
    await fsp.rename(tmp, target);
  } catch (err) {
    await fsp.rm(tmp, { force: true });
    throw err;
  }
}

async function moveFile(from, to) {
  try {
    await fsp.rename(from, to);
  } catch (err) {
    if (err.code !== 'EXDEV') throw err;
    const tmp = path.join(path.dirname(to), `.${path.basename(to)}.${crypto.randomBytes(6).toString('hex')}.tmp`);
    try {
      await fsp.copyFile(from, tmp);
      await fsp.rename(tmp, to);
    } catch (e) {
      await fsp.rm(tmp, { force: true });
      throw e;
    }
    await fsp.rm(from, { force: true });
  }
}

export function createApp({ root, maxUploadBytes = MAX_FILE_BYTES, log = () => {} }) {
  const rootDir = path.resolve(root);
  const realRoot = fs.realpathSync(rootDir);
  const stagingParent = path.join(realRoot, '.staging');
  const stagingDir = path.join(stagingParent, `${process.pid}-${crypto.randomBytes(4).toString('hex')}`);
  const staged = new Map(); // id -> {path, file, size, created}
  let saveChain = Promise.resolve();

  const exclusive = (fn) => {
    const run = saveChain.then(fn);
    saveChain = run.catch(() => {});
    return run;
  };

  async function init() {
    // Remove staging areas left behind by crashed servers (older than a day).
    const dirs = await fsp.readdir(stagingParent).catch(() => []);
    await Promise.all(dirs.map(async (d) => {
      const p = path.join(stagingParent, d);
      const st = await fsp.stat(p).catch(() => null);
      if (st && Date.now() - st.mtimeMs > 24 * 3600 * 1000) await fsp.rm(p, { recursive: true, force: true });
    }));
    await fsp.mkdir(stagingDir, { recursive: true });
  }

  async function sweepStaging(maxAge = STAGING_TTL_MS) {
    const now = Date.now();
    for (const [id, s] of staged) {
      if (now - s.created > maxAge) {
        staged.delete(id);
        await fsp.rm(s.file, { force: true });
      }
    }
  }

  async function dispose() {
    staged.clear();
    await fsp.rm(stagingDir, { recursive: true, force: true });
    await fsp.rmdir(stagingParent).catch(() => {}); // only if empty
  }

  // Resolves a directory inside the root, creating it if needed, and refuses symlink escapes.
  async function safeDir(rel) {
    const dir = path.join(realRoot, rel);
    await fsp.mkdir(dir, { recursive: true });
    const real = await fsp.realpath(dir);
    if (!within(realRoot, real)) throw new HttpError(403, 'permission', `${rel} points outside the site folder.`);
    return real;
  }

  async function readContent() {
    let buf;
    try {
      buf = await fsp.readFile(path.join(await safeDir('content'), 'site.json'));
    } catch (err) {
      if (err instanceof HttpError) throw err;
      if (err.code === 'ENOENT') throw new HttpError(404, 'not_found', `${CONTENT_PATH} does not exist.`);
      throw err;
    }
    let content;
    try { content = JSON.parse(buf.toString('utf8')); } catch { throw new HttpError(500, 'invalid', `${CONTENT_PATH} is not valid JSON.`); }
    return { content, revision: sha256(buf) };
  }

  function checkWrite(req) {
    const origin = req.headers.origin;
    if (!origin || origin !== `http://${req.headers.host}`) {
      throw new HttpError(403, 'permission', 'Cross-origin write refused.');
    }
    const site = req.headers['sec-fetch-site'];
    if (site && site !== 'same-origin') throw new HttpError(403, 'permission', 'Cross-site write refused.');
    if (req.headers[ADMIN_HEADER] !== '1') throw new HttpError(403, 'permission', 'Missing X-Portfolio-Admin header.');
  }

  async function handleUpload(req, res, url) {
    let rel;
    try { rel = validatePath(url.searchParams.get('path')); } catch (e) { throw new HttpError(400, 'invalid', e.message); }
    if (rel === CONTENT_PATH) throw new HttpError(400, 'invalid', 'Use /api/save for the content file.');
    const declared = Number(req.headers['content-length']);
    if (declared > maxUploadBytes) {
      res.setHeader('Connection', 'close');
      throw new HttpError(413, 'too_large', `File is larger than ${Math.round(maxUploadBytes / 1048576)} MB.`);
    }
    await fsp.mkdir(stagingDir, { recursive: true });
    const id = crypto.randomBytes(16).toString('hex');
    const file = path.join(stagingDir, `${id}.part`);
    let size = 0;
    let tooLarge = false;
    const limiter = new Transform({
      transform(chunk, _enc, cb) {
        size += chunk.length;
        if (size > maxUploadBytes) { tooLarge = true; cb(new Error('too large')); } else cb(null, chunk);
      },
    });
    try {
      await pipeline(req, limiter, fs.createWriteStream(file, { flags: 'wx', mode: 0o644 }));
    } catch (err) {
      await fsp.rm(file, { force: true });
      if (tooLarge) {
        res.setHeader('Connection', 'close');
        sendError(res, 413, 'too_large', `File is larger than ${Math.round(maxUploadBytes / 1048576)} MB.`);
        req.destroy();
        return;
      }
      if (req.destroyed || req.aborted || res.destroyed) return; // client went away; staging already cleaned
      throw err;
    }
    if (res.destroyed) { await fsp.rm(file, { force: true }); return; }
    staged.set(id, { path: rel, file, size, created: Date.now() });
    sendJson(res, 201, { ok: true, id, size });
  }

  async function handleDiscard(res, url) {
    const id = url.searchParams.get('id') || '';
    const s = staged.get(id);
    if (s) {
      staged.delete(id);
      await fsp.rm(s.file, { force: true });
    }
    sendJson(res, 200, { ok: true });
  }

  async function handleSave(req, res) {
    if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) {
      throw new HttpError(415, 'invalid', 'Content-Type must be application/json.');
    }
    const body = await readJsonBody(req, MAX_JSON_BYTES);
    const { content, revision, files = [], deletes = [] } = body || {};
    if (typeof revision !== 'string' || !revision) throw new HttpError(400, 'invalid', 'revision is required.');
    if (content !== undefined && (!content || typeof content !== 'object' || Array.isArray(content))) {
      throw new HttpError(400, 'invalid', 'content must be a JSON object.');
    }
    if (!Array.isArray(files) || !Array.isArray(deletes)) throw new HttpError(400, 'invalid', 'files and deletes must be arrays.');

    const seen = new Set();
    const moves = [];
    const removals = [];
    try {
      for (const f of files) {
        const rel = validatePath(f && f.path);
        const s = staged.get(f.id);
        if (rel === CONTENT_PATH || seen.has(rel)) throw new StoreError('invalid', `Path not allowed here: ${rel}`);
        if (!s || s.path !== rel) throw new StoreError('invalid', `Upload for ${rel} is missing or expired; please retry.`);
        seen.add(rel);
        moves.push({ rel, id: f.id, staged: s });
      }
      for (const d of deletes) {
        const rel = validatePath(d);
        if (rel === CONTENT_PATH || seen.has(rel)) throw new StoreError('invalid', `Cannot delete ${rel}.`);
        seen.add(rel);
        removals.push(rel);
      }
    } catch (e) {
      throw new HttpError(400, 'invalid', e.message);
    }

    return exclusive(async () => {
      const current = await readContent();
      if (current.revision !== revision) {
        throw new HttpError(409, 'conflict', 'The content changed since it was loaded. Reload and apply your edits again.');
      }
      const uploadsDir = moves.length || removals.length ? await safeDir('uploads') : null;
      const contentDir = await safeDir('content');
      const txnDir = path.join(stagingDir, `txn-${crypto.randomBytes(6).toString('hex')}`);
      await fsp.mkdir(txnDir, { recursive: true });
      const undo = [];
      try {
        for (const m of moves) {
          const target = path.join(uploadsDir, path.basename(m.rel));
          if (await exists(target)) {
            const backup = path.join(txnDir, path.basename(m.rel));
            await fsp.link(target, backup).catch(() => fsp.copyFile(target, backup));
            undo.push(() => fsp.rename(backup, target));
          } else {
            undo.push(() => fsp.rm(target, { force: true }));
          }
          await moveFile(m.staged.file, target);
        }
        for (const rel of removals) {
          const target = path.join(uploadsDir, path.basename(rel));
          if (!(await exists(target))) continue; // already gone
          const backup = path.join(txnDir, `del-${path.basename(rel)}`);
          await fsp.rename(target, backup);
          undo.push(() => fsp.rename(backup, target));
        }
        let newRevision = current.revision;
        if (content !== undefined) {
          const text = serializeContent(content);
          await writeFileAtomic(path.join(contentDir, 'site.json'), text); // last step: no undo needed
          newRevision = sha256(Buffer.from(text));
        }
        for (const m of moves) staged.delete(m.id);
        log(`saved: content=${content !== undefined} files=${moves.length} deletes=${removals.length}`);
        sendJson(res, 200, { ok: true, revision: newRevision });
      } catch (err) {
        for (const fn of undo.reverse()) await fn().catch(() => {});
        throw err;
      } finally {
        await fsp.rm(txnDir, { recursive: true, force: true });
      }
    });
  }

  async function handleApi(req, res, url) {
    const route = url.pathname.slice('/api/'.length);
    const method = req.method;
    if (method !== 'GET' && method !== 'HEAD') checkWrite(req);
    if (route === 'ping' && method === 'GET') return sendJson(res, 200, { ok: true, mode: 'local' });
    if (route === 'content' && method === 'GET') return sendJson(res, 200, await readContent());
    if (route === 'upload' && method === 'PUT') return handleUpload(req, res, url);
    if (route === 'upload' && method === 'DELETE') return handleDiscard(res, url);
    if (route === 'save' && method === 'POST') return handleSave(req, res);
    throw new HttpError(404, 'not_found', 'Unknown API endpoint.');
  }

  async function serveStatic(req, res, rawPath, search) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return sendText(res, 405, 'Method not allowed', { Allow: 'GET, HEAD' });
    }
    let segments;
    try {
      segments = rawPath.split('/').filter(Boolean).map((s) => decodeURIComponent(s));
    } catch {
      return sendText(res, 400, 'Bad request');
    }
    if (segments.some((s) => /[\\/\0]/.test(s))) return sendText(res, 400, 'Bad request');
    // Dotfiles and dot-directories (.git, .env, .staging, ..) are never served.
    if (segments.some((s) => s.startsWith('.'))) return sendText(res, 404, 'Not found');

    let filePath = path.join(realRoot, ...segments);
    if (!within(realRoot, filePath)) return sendText(res, 404, 'Not found');
    let real;
    let st;
    try {
      real = await fsp.realpath(filePath);
      if (!within(realRoot, real)) return sendText(res, 404, 'Not found');
      st = await fsp.stat(real);
      if (st.isDirectory()) {
        if (!rawPath.endsWith('/')) {
          const location = '/' + segments.map(encodeURIComponent).join('/') + '/' + search;
          res.writeHead(301, { Location: location, 'Content-Length': 0 });
          return res.end();
        }
        filePath = path.join(real, 'index.html');
        real = await fsp.realpath(filePath);
        if (!within(realRoot, real)) return sendText(res, 404, 'Not found');
        st = await fsp.stat(real);
      }
      if (!st.isFile()) return sendText(res, 404, 'Not found');
    } catch (err) {
      if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return sendText(res, 404, 'Not found');
      throw err;
    }

    const ext = path.extname(real).slice(1).toLowerCase();
    const size = st.size;
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Accept-Ranges': 'bytes',
      'Last-Modified': st.mtime.toUTCString(),
    };
    let start = 0;
    let end = size - 1;
    let status = 200;
    if (req.headers.range) {
      const range = parseRange(req.headers.range, size);
      if (range === 'unsatisfiable') {
        res.writeHead(416, { 'Content-Range': `bytes */${size}`, 'Content-Length': 0 });
        return res.end();
      }
      if (range) {
        ({ start, end } = range);
        status = 206;
        headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
      }
    }
    headers['Content-Length'] = size === 0 ? 0 : end - start + 1;
    res.writeHead(status, headers);
    if (req.method === 'HEAD' || size === 0) return res.end();
    try {
      await pipeline(fs.createReadStream(real, { start, end }), res);
    } catch {
      res.destroy(); // client aborted (normal while seeking video)
    }
  }

  async function handler(req, res) {
    baseHeaders(res);
    try {
      if (!hostAllowed(req.headers.host)) {
        res.setHeader('Connection', 'close');
        return sendText(res, 403, 'Forbidden host');
      }
      const raw = req.url || '/';
      if (!raw.startsWith('/')) return sendText(res, 400, 'Bad request');
      const q = raw.indexOf('?');
      const rawPath = q < 0 ? raw : raw.slice(0, q);
      const search = q < 0 ? '' : raw.slice(q);
      if (rawPath === '/api' || rawPath.startsWith('/api/')) {
        const url = new URL(rawPath + search, 'http://localhost');
        return await handleApi(req, res, url);
      }
      return await serveStatic(req, res, rawPath, search);
    } catch (err) {
      if (err instanceof HttpError) return sendError(res, err.status, err.code, err.message);
      log(`error: ${err && err.stack ? err.stack : err}`);
      return sendError(res, 500, 'network', 'Internal server error.');
    }
  }

  return { handler, init, dispose, sweepStaging, stagingDir, root: realRoot };
}

function listenOn(server, port, host) {
  return new Promise((resolve, reject) => {
    const onError = (err) => { server.off('listening', onListening); reject(err); };
    const onListening = () => { server.off('error', onError); resolve(server.address().port); };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, host);
  });
}

export async function startServer({
  root = process.env.ROOT || HERE,
  port = process.env.PORT !== undefined && process.env.PORT !== '' ? Number(process.env.PORT) : 5173,
  maxUploadBytes = MAX_FILE_BYTES,
  log = () => {},
  maxPortTries = 20,
} = {}) {
  const app = createApp({ root, maxUploadBytes, log });
  await app.init();
  const server = http.createServer(app.handler);
  server.requestTimeout = 0; // large uploads over slow disks must not be cut off
  let actual;
  for (let i = 0; ; i++) {
    try {
      actual = await listenOn(server, port === 0 ? 0 : port + i, '127.0.0.1');
      break;
    } catch (err) {
      if (err.code !== 'EADDRINUSE' || port === 0 || i + 1 >= maxPortTries) { await app.dispose(); throw err; }
    }
  }
  const sweeper = setInterval(() => app.sweepStaging().catch(() => {}), 10 * 60 * 1000);
  sweeper.unref();
  const url = `http://127.0.0.1:${actual}/`;
  return {
    server, port: actual, url, app,
    async close() {
      clearInterval(sweeper);
      await new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      });
      await app.dispose();
    },
  };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  const running = await startServer({ log: (m) => console.log(m) }).catch((err) => {
    console.error(`Could not start server: ${err.message}`);
    process.exit(1);
  });
  console.log(`Serving ${running.app.root}`);
  console.log(`  Site:  ${running.url}`);
  console.log(`  Admin: ${running.url}admin/`);
  let closing = false;
  const shutdown = () => {
    if (closing) return;
    closing = true;
    running.close().finally(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
