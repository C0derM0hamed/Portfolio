import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startServer } from '../server.mjs';
import { createLocalStore, detectMode, serializeContent, StoreError } from '../admin/store.js';

const REPO = fileURLToPath(new URL('..', import.meta.url));
const MAX_UPLOAD = 2 * 1024 * 1024;
let tmp;
let root;
let srv;
let origin;
let video;

before(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'portfolio-test-'));
  root = path.join(tmp, 'site');
  for (const d of ['content', 'admin', 'uploads', 'assets', '.git']) await fs.mkdir(path.join(root, d), { recursive: true });
  await fs.copyFile(path.join(REPO, 'content/site.json'), path.join(root, 'content/site.json'));
  await fs.writeFile(path.join(root, 'index.html'), '<!doctype html><title>site</title>');
  await fs.writeFile(path.join(root, 'admin/index.html'), '<!doctype html><title>admin</title>');
  await fs.writeFile(path.join(root, 'uploads/old.png'), 'old-png');
  await fs.writeFile(path.join(root, 'uploads/keep.png'), 'keep-png');
  video = crypto.randomBytes(300 * 1024);
  await fs.writeFile(path.join(root, 'assets/clip.mp4'), video);
  await fs.writeFile(path.join(root, '.git/config'), 'secret');
  await fs.writeFile(path.join(root, '.env'), 'TOKEN=secret');
  await fs.writeFile(path.join(tmp, 'outside.txt'), 'outside secret');
  await fs.symlink(path.join(tmp, 'outside.txt'), path.join(root, 'link.txt'));
  await fs.symlink(tmp, path.join(root, 'linkdir'));
  srv = await startServer({ root, port: 0, maxUploadBytes: MAX_UPLOAD });
  origin = srv.url.replace(/\/$/, '');
});

after(async () => {
  await srv?.close();
  await fs.rm(tmp, { recursive: true, force: true });
});

function raw(pathname, { method = 'GET', headers = {}, body, noHost = false } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1', port: srv.port, path: pathname, method, setHost: !noHost,
      headers: noHost ? headers : { Host: `127.0.0.1:${srv.port}`, ...headers },
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

// What a browser does for same-origin requests: it adds Origin to writes.
const browserFetch = (input, init = {}) => {
  const headers = new Headers(init.headers);
  if (init.method && !['GET', 'HEAD'].includes(init.method)) headers.set('Origin', origin);
  return fetch(input, { ...init, headers });
};
const localStore = () => createLocalStore({ fetch: browserFetch, baseUrl: `${srv.url}api/` });
const stagingFiles = async () => (await fs.readdir(srv.app.stagingDir).catch(() => [])).filter((n) => n !== '.' && n !== '..');
const writeHeaders = (extra = {}) => ({ Origin: origin, 'X-Portfolio-Admin': '1', ...extra });

test('serves static files with correct types and security headers', async () => {
  const r = await raw('/');
  assert.equal(r.status, 200);
  assert.equal(r.headers['content-type'], 'text/html; charset=utf-8');
  assert.equal(r.headers['x-content-type-options'], 'nosniff');
  assert.equal(r.headers['cache-control'], 'no-store');
  assert.match(r.body.toString(), /<title>site/);

  assert.equal((await raw('/content/site.json')).headers['content-type'], 'application/json; charset=utf-8');
  assert.equal((await raw('/assets/clip.mp4')).headers['content-type'], 'video/mp4');
  assert.equal((await raw('/uploads/old.png')).headers['content-type'], 'image/png');
  assert.equal((await raw('/missing.css')).status, 404);
  assert.equal((await raw('/', { method: 'POST' })).status, 405);

  const redirect = await raw('/admin?x=1');
  assert.equal(redirect.status, 301);
  assert.equal(redirect.headers.location, '/admin/?x=1');
  assert.match((await raw('/admin/')).body.toString(), /<title>admin/);
  // Protocol-relative open redirects are impossible.
  const evil = await raw('//admin');
  assert.ok(evil.status !== 301 || evil.headers.location === '/admin/');
});

test('HTTP Range requests', async () => {
  const size = video.length;
  let r = await raw('/assets/clip.mp4', { headers: { Range: 'bytes=0-99' } });
  assert.equal(r.status, 206);
  assert.equal(r.headers['content-range'], `bytes 0-99/${size}`);
  assert.equal(r.headers['content-length'], '100');
  assert.ok(r.body.equals(video.subarray(0, 100)));

  r = await raw('/assets/clip.mp4', { headers: { Range: 'bytes=1000-' } });
  assert.equal(r.status, 206);
  assert.ok(r.body.equals(video.subarray(1000)));

  r = await raw('/assets/clip.mp4', { headers: { Range: 'bytes=-500' } });
  assert.equal(r.headers['content-range'], `bytes ${size - 500}-${size - 1}/${size}`);
  assert.ok(r.body.equals(video.subarray(size - 500)));

  r = await raw('/assets/clip.mp4', { headers: { Range: `bytes=100-${size + 5000}` } });
  assert.equal(r.status, 206);
  assert.equal(r.body.length, size - 100);

  r = await raw('/assets/clip.mp4', { headers: { Range: `bytes=${size}-` } });
  assert.equal(r.status, 416);
  assert.equal(r.headers['content-range'], `bytes */${size}`);

  r = await raw('/assets/clip.mp4', { headers: { Range: 'bytes=0-1,5-6' } });
  assert.equal(r.status, 200, 'multi-range falls back to the full body');
  assert.equal(r.body.length, size);

  r = await raw('/assets/clip.mp4', { method: 'HEAD' });
  assert.equal(r.status, 200);
  assert.equal(r.headers['accept-ranges'], 'bytes');
  assert.equal(r.headers['content-length'], String(size));
  assert.equal(r.body.length, 0);
});

test('never serves dotfiles, traversal or symlink escapes', async () => {
  for (const p of [
    '/.git/config', '/.git/', '/.env', '/%2egit/config', '/.staging/', '/content/.site.json.tmp',
    '/../outside.txt', '/%2e%2e/outside.txt', '/assets/%2e%2e/%2e%2e/outside.txt', '/link.txt', '/linkdir/outside.txt',
  ]) {
    const r = await raw(p);
    assert.ok(r.status === 404 || r.status === 400, `${p} -> ${r.status}`);
    assert.ok(!r.body.toString().includes('secret'), p);
  }
  assert.equal((await raw('/assets/%2e%2e%2f%2e%2e%2foutside.txt')).status, 400);
  assert.equal((await raw('/%E0%A4%A')).status, 400);
});

test('rejects foreign Host headers (DNS rebinding)', async () => {
  for (const host of ['evil.example', 'evil.example:5173', '127.0.0.1.evil.example', 'localhost.evil.example', 'localhost@evil.example']) {
    const r = await raw('/api/content', { headers: { Host: host } });
    assert.equal(r.status, 403, host);
    assert.ok(!r.body.toString().includes('"content"'));
  }
  const missing = await raw('/api/content', { noHost: true });
  assert.ok(missing.status === 400 || missing.status === 403, `missing Host -> ${missing.status}`);
  assert.equal((await raw('/api/ping', { headers: { Host: `localhost:${srv.port}` } })).status, 200);
});

test('writes require same Origin and the custom header (CSRF)', async () => {
  const { revision } = JSON.parse((await raw('/api/content')).body);
  const body = JSON.stringify({ revision, content: { hacked: true } });
  const json = { 'Content-Type': 'application/json' };
  const cases = [
    { ...json, 'X-Portfolio-Admin': '1' },
    { ...json, 'X-Portfolio-Admin': '1', Origin: 'http://evil.example' },
    { ...json, 'X-Portfolio-Admin': '1', Origin: 'null' },
    { ...json, 'X-Portfolio-Admin': '1', Origin: `http://localhost:${srv.port}` }, // Host says 127.0.0.1
    { ...json, Origin: origin },
    { ...json, ...writeHeaders({ 'Sec-Fetch-Site': 'cross-site' }) },
  ];
  for (const headers of cases) {
    const r = await raw('/api/save', { method: 'POST', headers, body });
    assert.equal(r.status, 403, JSON.stringify(headers));
  }
  const up = await raw('/api/upload?path=uploads/x.png', { method: 'PUT', headers: { Origin: 'http://evil.example', 'X-Portfolio-Admin': '1' }, body: 'x' });
  assert.equal(up.status, 403);
  assert.deepEqual(await stagingFiles(), []);
  const after = JSON.parse((await raw('/api/content')).body);
  assert.equal(after.revision, revision);
  assert.equal(after.content.hacked, undefined);
});

test('upload validates paths and size, and cleans staging on abort', async () => {
  for (const p of ['uploads/../server.mjs', 'uploads%2F..%2Fx.png', 'uploads/.env.png', 'content/site.json', 'uploads/a.html', 'uploads/%2e%2e%2fa.png']) {
    const r = await raw(`/api/upload?path=${p}`, { method: 'PUT', headers: writeHeaders(), body: 'x' });
    assert.equal(r.status, 400, p);
  }
  const big = await raw('/api/upload?path=uploads/big.mp4', { method: 'PUT', headers: writeHeaders(), body: Buffer.alloc(MAX_UPLOAD + 1) });
  assert.equal(big.status, 413);

  // Client disconnects mid-upload.
  await new Promise((resolve) => {
    const req = http.request({
      host: '127.0.0.1', port: srv.port, method: 'PUT', path: '/api/upload?path=uploads/partial.mp4',
      headers: { Host: `127.0.0.1:${srv.port}`, ...writeHeaders(), 'Content-Length': 100000 },
    });
    req.on('error', () => resolve());
    req.write(Buffer.alloc(5000));
    setTimeout(() => { req.destroy(); resolve(); }, 50);
  });
  for (let i = 0; i < 40 && (await stagingFiles()).length; i++) await new Promise((r) => setTimeout(r, 25));
  assert.deepEqual(await stagingFiles(), []);
  await assert.rejects(fs.access(path.join(root, 'uploads/partial.mp4')));
});

test('local store round trip: save, upload, delete, conflict', async () => {
  assert.equal(await detectMode({ fetch: browserFetch, baseUrl: `${srv.url}api/` }), 'local');
  assert.equal(await detectMode({ fetch: async () => { throw new TypeError('offline'); } }), 'github');
  assert.equal(await detectMode({ fetch: async () => new Response('<html>404</html>', { status: 404 }) }), 'github');

  const store = localStore();
  assert.deepEqual(await store.verify(), { ok: true, label: 'Local server' });
  const { content, revision } = await store.load();
  const original = await fs.readFile(path.join(root, 'content/site.json'));
  assert.equal(revision, crypto.createHash('sha256').update(original).digest('hex'));

  const clip = crypto.randomBytes(256 * 1024);
  const next = { ...content, brand: { ...content.brand, name: 'Local' } };
  const progress = [];
  const saved = await store.save({
    content: next,
    files: [{ path: 'uploads/new-clip.mp4', blob: new Blob([clip]) }, { path: 'uploads/keep.png', blob: new Blob(['replaced']) }],
    deletes: ['uploads/old.png', 'uploads/not-there.png'],
    revision,
    onProgress: (p) => progress.push(p),
  });
  const text = await fs.readFile(path.join(root, 'content/site.json'), 'utf8');
  assert.equal(text, serializeContent(next));
  assert.equal(saved.revision, crypto.createHash('sha256').update(text).digest('hex'));
  assert.ok((await fs.readFile(path.join(root, 'uploads/new-clip.mp4'))).equals(clip));
  assert.equal(await fs.readFile(path.join(root, 'uploads/keep.png'), 'utf8'), 'replaced');
  await assert.rejects(fs.access(path.join(root, 'uploads/old.png')));
  assert.equal(progress[0], 0);
  assert.equal(progress.at(-1), 1);
  assert.deepEqual(await stagingFiles(), []);
  assert.deepEqual((await fs.readdir(path.join(root, 'content'))).sort(), ['site.json'], 'no temp files left');

  // Served back with Range support.
  const r = await raw('/uploads/new-clip.mp4', { headers: { Range: 'bytes=10-19' } });
  assert.ok(r.body.equals(clip.subarray(10, 20)));

  // Stale revision -> conflict; nothing written, staged upload discarded.
  await assert.rejects(
    store.save({ content: { ...next, stale: true }, files: [{ path: 'uploads/stale.png', blob: new Blob(['s']) }], revision }),
    (e) => e instanceof StoreError && e.code === 'conflict',
  );
  assert.equal(await fs.readFile(path.join(root, 'content/site.json'), 'utf8'), text);
  await assert.rejects(fs.access(path.join(root, 'uploads/stale.png')));
  assert.deepEqual(await stagingFiles(), []);

  // Too large for the server limit -> too_large.
  await assert.rejects(
    store.save({ files: [{ path: 'uploads/huge.mp4', blob: new Blob([Buffer.alloc(MAX_UPLOAD + 10)]) }], revision: saved.revision }),
    (e) => e.code === 'too_large',
  );
  // Invalid path -> invalid, before any request.
  await assert.rejects(store.save({ files: [{ path: 'uploads/../x.png', blob: new Blob(['x']) }], revision: saved.revision }), (e) => e.code === 'invalid');

  const reloaded = await store.load();
  assert.equal(reloaded.revision, saved.revision);
  assert.equal(reloaded.content.brand.name, 'Local');
});

test('server.mjs CLI honours ROOT and PORT', async () => {
  const child = spawn(process.execPath, [path.join(REPO, 'server.mjs')], { env: { ...process.env, ROOT: root, PORT: '0' }, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    const out = await new Promise((resolve, reject) => {
      let buf = '';
      const timer = setTimeout(() => reject(new Error(`timeout: ${buf}`)), 5000);
      child.stdout.on('data', (d) => {
        buf += d;
        if (/Admin:\s+\S+/.test(buf)) { clearTimeout(timer); resolve(buf); }
      });
      child.on('exit', (code) => reject(new Error(`exited ${code}: ${buf}`)));
    });
    const admin = /Admin:\s+(\S+)/.exec(out)[1];
    assert.match(admin, /^http:\/\/127\.0\.0\.1:\d+\/admin\/$/);
    const ping = await fetch(new URL('../api/ping', admin));
    assert.deepEqual(await ping.json(), { ok: true, mode: 'local' });
  } finally {
    child.kill('SIGTERM');
  }
});
