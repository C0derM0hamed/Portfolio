import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { createGitHubStore, serializeContent, StoreError } from '../admin/store.js';

const TOKEN = 'ghp_TESTsecretTOKEN0123456789abcdef';
const SITE = JSON.parse(await fs.readFile(new URL('../content/site.json', import.meta.url), 'utf8'));
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0xff, 0xfe, 0x00, 0x80]);

const gitSha = (type, buf) => crypto.createHash('sha1').update(`${type} ${buf.length}\0`).update(buf).digest('hex');

// Minimal in-memory model of the GitHub git-data REST API.
class FakeGitHub {
  constructor({ owner = 'me', repo = 'site', branch = 'main', token = TOKEN, files } = {}) {
    Object.assign(this, { owner, repo, branch, token });
    this.blobs = new Map();
    this.trees = new Map();
    this.commits = new Map();
    this.refs = new Map();
    this.calls = [];
    this.hooks = [];
    this.scopes = null; // value for x-oauth-scopes (classic tokens), null = header absent
    this.repoInfo = { full_name: `${owner}/${repo}`, private: false, archived: false, permissions: { admin: false, push: true, pull: true } };
    const initial = files || {
      'content/site.json': serializeContent(SITE),
      'uploads/old.png': PNG,
      'index.html': '<!doctype html>',
      'assets/js/main.js': 'console.log(1)',
    };
    const flat = new Map(Object.entries(initial).map(([p, d]) => [p, this.putBlob(Buffer.from(d))]));
    this.refs.set(branch, this.makeCommit(this.writeTree(flat), [], 'initial'));
  }

  putBlob(buf) {
    const sha = gitSha('blob', buf);
    this.blobs.set(sha, buf);
    return sha;
  }

  writeTree(flat) {
    const entries = new Map();
    const sub = new Map();
    for (const [p, sha] of flat) {
      const i = p.indexOf('/');
      if (i < 0) entries.set(p, { path: p, mode: '100644', type: 'blob', sha });
      else {
        const dir = p.slice(0, i);
        if (!sub.has(dir)) sub.set(dir, new Map());
        sub.get(dir).set(p.slice(i + 1), sha);
      }
    }
    for (const [dir, m] of sub) entries.set(dir, { path: dir, mode: '040000', type: 'tree', sha: this.writeTree(m) });
    const list = [...entries.values()].sort((a, b) => (a.path < b.path ? -1 : 1));
    const sha = gitSha('tree', Buffer.from(JSON.stringify(list)));
    this.trees.set(sha, list);
    return sha;
  }

  flatten(treeSha, prefix = '', out = new Map()) {
    for (const e of this.trees.get(treeSha)) {
      if (e.type === 'tree') this.flatten(e.sha, `${prefix}${e.path}/`, out);
      else out.set(prefix + e.path, e.sha);
    }
    return out;
  }

  makeCommit(tree, parents, message) {
    const sha = gitSha('commit', Buffer.from(JSON.stringify({ tree, parents, message, n: this.commits.size })));
    this.commits.set(sha, { tree, parents, message });
    return sha;
  }

  head() { return this.refs.get(this.branch); }

  filesAt(commitSha = this.head()) {
    const flat = this.flatten(this.commits.get(commitSha).tree);
    return new Map([...flat].map(([p, sha]) => [p, this.blobs.get(sha)]));
  }

  /** Someone else pushes to the branch. */
  push(changes, message = 'external') {
    const flat = this.flatten(this.commits.get(this.head()).tree);
    for (const [p, d] of Object.entries(changes)) {
      if (d === null) flat.delete(p);
      else flat.set(p, this.putBlob(Buffer.from(d)));
    }
    const sha = this.makeCommit(this.writeTree(flat), [this.head()], message);
    this.refs.set(this.branch, sha);
    return sha;
  }

  isAncestor(ancestor, sha) {
    const stack = [sha];
    while (stack.length) {
      const s = stack.pop();
      if (s === ancestor) return true;
      const c = this.commits.get(s);
      if (c) stack.push(...c.parents);
    }
    return false;
  }

  count(method, suffix) { return this.calls.filter((c) => c.method === method && c.path.endsWith(suffix)).length; }

  fetch = async (url, init = {}) => {
    const u = new URL(url);
    const method = init.method || 'GET';
    const raw = init.body == null ? null : typeof init.body === 'string' ? init.body : await init.body.text();
    const req = { method, url: String(url), path: u.pathname, headers: init.headers || {}, init, body: raw ? JSON.parse(raw) : null };
    this.calls.push(req);
    for (const hook of this.hooks) {
      const r = await hook(req, this);
      if (r) return r;
    }
    return this.route(req);
  };

  json(status, data, headers = {}) {
    return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', ...headers } });
  }

  route(req) {
    const { method, headers, body } = req;
    if (headers.Authorization !== `Bearer ${this.token}`) return this.json(401, { message: 'Bad credentials' });
    if (!headers['X-GitHub-Api-Version'] || req.init.cache !== 'no-store') return this.json(400, { message: 'missing headers' });
    const prefix = `/repos/${this.owner}/${this.repo}`;
    if (req.path !== prefix && !req.path.startsWith(`${prefix}/`)) return this.json(404, { message: 'Not Found' });
    const p = req.path.slice(prefix.length);
    const notFound = () => this.json(404, { message: 'Not Found' });
    const unprocessable = (message) => this.json(422, { message });
    let m;
    if (method === 'GET' && p === '') {
      return this.json(200, this.repoInfo, this.scopes === null ? {} : { 'x-oauth-scopes': this.scopes });
    }
    if (method === 'GET' && (m = /^\/git\/ref\/heads\/(.+)$/.exec(p))) {
      const sha = this.refs.get(decodeURIComponent(m[1]));
      return sha ? this.json(200, { ref: `refs/heads/${m[1]}`, object: { type: 'commit', sha } }) : notFound();
    }
    if (method === 'GET' && (m = /^\/git\/commits\/([0-9a-f]{40})$/.exec(p))) {
      const c = this.commits.get(m[1]);
      return c ? this.json(200, { sha: m[1], tree: { sha: c.tree }, parents: c.parents.map((sha) => ({ sha })), message: c.message }) : notFound();
    }
    if (method === 'GET' && (m = /^\/git\/trees\/([0-9a-f]{40})$/.exec(p))) {
      const t = this.trees.get(m[1]);
      return t ? this.json(200, { sha: m[1], tree: t, truncated: false }) : notFound();
    }
    if (method === 'GET' && (m = /^\/git\/blobs\/([0-9a-f]{40})$/.exec(p))) {
      const b = this.blobs.get(m[1]);
      return b ? this.json(200, { sha: m[1], size: b.length, encoding: 'base64', content: b.toString('base64').replace(/.{60}/g, '$&\n') }) : notFound();
    }
    if (method === 'POST' && p === '/git/blobs') {
      if (body.encoding !== 'base64' || typeof body.content !== 'string') return unprocessable('bad encoding');
      const buf = Buffer.from(body.content, 'base64');
      if (buf.toString('base64') !== body.content) return unprocessable('malformed base64');
      return this.json(201, { sha: this.putBlob(buf) });
    }
    if (method === 'POST' && p === '/git/trees') {
      if (body.base_tree && !this.trees.has(body.base_tree)) return unprocessable('base_tree not found');
      const flat = body.base_tree ? this.flatten(body.base_tree) : new Map();
      for (const e of body.tree) {
        if (e.sha === null) {
          if (!flat.has(e.path)) return unprocessable('GitRPC::BadObjectState');
          flat.delete(e.path);
        } else {
          if (!this.blobs.has(e.sha)) return unprocessable('blob not found');
          flat.set(e.path, e.sha);
        }
      }
      return this.json(201, { sha: this.writeTree(flat) });
    }
    if (method === 'POST' && p === '/git/commits') {
      if (!this.trees.has(body.tree) || !body.parents.every((s) => this.commits.has(s))) return unprocessable('bad commit');
      const sha = this.makeCommit(body.tree, body.parents, body.message);
      return this.json(201, { sha, html_url: `https://github.com/${this.owner}/${this.repo}/commit/${sha}` });
    }
    if (method === 'PATCH' && (m = /^\/git\/refs\/heads\/(.+)$/.exec(p))) {
      const name = decodeURIComponent(m[1]);
      const current = this.refs.get(name);
      if (!current || !this.commits.has(body.sha)) return unprocessable('Reference does not exist');
      if (!body.force && !this.isAncestor(current, body.sha)) return unprocessable('Update is not a fast forward');
      this.refs.set(name, body.sha);
      return this.json(200, { ref: `refs/heads/${name}`, object: { type: 'commit', sha: body.sha } });
    }
    return notFound();
  }
}

const setup = (opts = {}) => {
  const fake = new FakeGitHub(opts.fake);
  const store = createGitHubStore({ owner: 'me', repo: 'site', branch: 'main', token: TOKEN, fetch: fake.fetch, ...opts.store });
  return { fake, store };
};

const isCode = (code) => (e) => {
  assert.ok(e instanceof StoreError, `expected StoreError, got ${e}`);
  assert.equal(e.code, code, e.message);
  assert.ok(!`${e.message}\n${e.stack}\n${JSON.stringify(e)}`.includes(TOKEN), 'token leaked into error');
  return true;
};

test('verify confirms repo access and push permission', async () => {
  const { fake, store } = setup();
  const v = await store.verify();
  assert.equal(v.ok, true);
  assert.match(v.label, /me\/site/);
  assert.equal(v.canPush, true);

  fake.repoInfo.permissions.push = false;
  await assert.rejects(store.verify(), isCode('permission'));
  fake.repoInfo.permissions.push = true;

  fake.scopes = 'gist, read:user';
  await assert.rejects(store.verify(), isCode('permission'));
  fake.scopes = 'public_repo';
  assert.equal((await store.verify()).ok, true);
  fake.repoInfo.private = true;
  await assert.rejects(store.verify(), isCode('permission'));
  fake.scopes = 'repo, workflow';
  assert.equal((await store.verify()).ok, true);

  const other = createGitHubStore({ owner: 'me', repo: 'site', branch: 'nope', token: TOKEN, fetch: fake.fetch });
  await assert.rejects(other.verify(), isCode('not_found'));

  // A metadata-only token can read /repos but not git data: verify must fail.
  fake.scopes = null;
  fake.hooks.push((req) => (req.path.includes('/git/') ? fake.json(403, { message: 'Resource not accessible by personal access token' }) : undefined));
  await assert.rejects(store.verify(), isCode('permission'));
});

test('load returns content and head commit sha', async () => {
  const { fake, store } = setup();
  const { content, revision } = await store.load();
  assert.deepEqual(content, SITE);
  assert.equal(revision, fake.head());
  for (const c of fake.calls) {
    assert.ok(!c.url.includes(TOKEN));
    assert.equal(c.init.cache, 'no-store');
    assert.equal(c.headers.Authorization, `Bearer ${TOKEN}`);
  }
});

test('save writes content and files in one atomic commit with byte-weighted progress', async () => {
  const { fake, store } = setup();
  const { content, revision } = await store.load();
  const big = crypto.randomBytes(1024 * 1024);
  const next = { ...content, brand: { ...content.brand, name: 'Updated' } };
  const progress = [];
  const result = await store.save({
    content: next,
    files: [{ path: 'uploads/clip.mp4', blob: new Blob([big]) }, { path: 'uploads/logo.png', blob: new Blob([PNG]) }],
    revision,
    message: 'Dashboard update',
    onProgress: (p) => progress.push(p),
  });
  assert.equal(result.revision, fake.head());
  assert.equal(result.url, `https://github.com/me/site/commit/${result.revision}`);
  assert.deepEqual(fake.commits.get(result.revision).parents, [revision]);
  assert.equal(fake.commits.get(result.revision).message, 'Dashboard update');
  assert.equal(fake.count('POST', '/git/commits'), 1);
  assert.equal(fake.count('POST', '/git/trees'), 1);
  assert.equal(fake.count('PATCH', '/git/refs/heads/main'), 1);
  const files = fake.filesAt();
  assert.equal(files.get('content/site.json').toString('utf8'), serializeContent(next));
  assert.ok(files.get('uploads/clip.mp4').equals(big));
  assert.ok(files.get('uploads/logo.png').equals(PNG));
  assert.ok(files.get('uploads/old.png').equals(PNG), 'unrelated files kept');
  assert.equal(files.get('index.html').toString(), '<!doctype html>');

  assert.equal(progress[0], 0);
  assert.equal(progress.at(-1), 1);
  for (let i = 1; i < progress.length; i++) assert.ok(progress[i] >= progress[i - 1], 'monotonic');
  // After the small content blob, progress is tiny; after the 1 MB video it is almost done.
  assert.ok(progress[1] < 0.05, `content blob weight ${progress[1]}`);
  assert.ok(progress[2] > 0.9 && progress[2] <= 0.95, `video blob weight ${progress[2]}`);
});

test('save deletes files, skipping paths that do not exist', async () => {
  const { fake, store } = setup();
  const { revision } = await store.load();
  const result = await store.save({ files: [], deletes: ['uploads/old.png', 'uploads/never-existed.webp'], revision });
  const files = fake.filesAt(result.revision);
  assert.equal(files.has('uploads/old.png'), false);
  assert.ok(files.has('content/site.json'));
  const treeCall = fake.calls.find((c) => c.method === 'POST' && c.path.endsWith('/git/trees'));
  assert.deepEqual(treeCall.body.tree, [{ path: 'uploads/old.png', mode: '100644', type: 'blob', sha: null }]);

  // Nothing to change -> no commit at all.
  const before = fake.count('POST', '/git/commits');
  const noop = await store.save({ deletes: ['uploads/never-existed.webp'], revision: result.revision });
  assert.equal(noop.revision, result.revision);
  assert.equal(fake.count('POST', '/git/commits'), before);
});

test('save rebases onto unrelated commits', async () => {
  const { fake, store } = setup();
  const { content, revision } = await store.load();
  const external = fake.push({ 'uploads/other.png': PNG, 'assets/js/main.js': 'console.log(2)' });
  fake.push({ 'README.md': '# hi' });
  const head = fake.head();
  const next = { ...content, hero: { ...content.hero, word: 'REBASED' } };
  const result = await store.save({ content: next, revision });
  assert.notEqual(result.revision, external);
  assert.deepEqual(fake.commits.get(result.revision).parents, [head]);
  const files = fake.filesAt();
  assert.equal(JSON.parse(files.get('content/site.json')).hero.word, 'REBASED');
  assert.ok(files.has('uploads/other.png'));
  assert.equal(files.get('assets/js/main.js').toString(), 'console.log(2)');
  assert.equal(files.get('README.md').toString(), '# hi');
});

test('save throws conflict when the content file changed remotely', async () => {
  const { fake, store } = setup();
  const { content, revision } = await store.load();
  const theirs = fake.push({ 'content/site.json': serializeContent({ ...content, changed: true }) });
  await assert.rejects(store.save({ content, revision }), isCode('conflict'));
  assert.equal(fake.head(), theirs);
  assert.equal(fake.count('POST', '/git/blobs'), 0, 'nothing uploaded before detecting the conflict');
  // An unknown revision is also a conflict, never an overwrite.
  await assert.rejects(store.save({ content, revision: 'f'.repeat(40) }), isCode('conflict'));
});

test('a racing push between commit and ref update is a conflict (422)', async () => {
  const { fake, store } = setup();
  const { content, revision } = await store.load();
  let raced;
  fake.hooks.push((req, f) => {
    if (req.method === 'PATCH' && !raced) raced = f.push({ 'uploads/race.png': PNG });
  });
  await assert.rejects(store.save({ content: { ...content, x: 1 }, revision }), isCode('conflict'));
  assert.equal(fake.head(), raced, 'ref not force-updated');
  const patch = fake.calls.find((c) => c.method === 'PATCH');
  assert.equal(patch.body.force, false);
});

test('HTTP errors map to StoreError codes without leaking the token', async () => {
  // 401
  {
    const fake = new FakeGitHub();
    const store = createGitHubStore({ owner: 'me', repo: 'site', token: `${TOKEN}-wrong`, fetch: fake.fetch });
    await assert.rejects(store.load(), (e) => e.code === 'auth' && !e.message.includes(TOKEN));
  }
  // 403 permission, with the token echoed back by the server (must be redacted)
  {
    const { fake, store } = setup();
    const { revision } = await store.load();
    fake.hooks.push((req) => (req.method === 'POST' ? fake.json(403, { message: `Resource not accessible for ${TOKEN}` }) : undefined));
    await assert.rejects(store.save({ files: [{ path: 'uploads/a.png', blob: new Blob([PNG]) }], revision }), isCode('permission'));
  }
  // 403 rate limit -> network with a clear message
  {
    const { fake, store } = setup();
    fake.hooks.push(() => fake.json(403, { message: 'API rate limit exceeded' }, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1700000000' }));
    await assert.rejects(store.load(), (e) => isCode('network')(e) && /rate limit/i.test(e.message));
  }
  // 404
  {
    const fake = new FakeGitHub();
    const store = createGitHubStore({ owner: 'me', repo: 'missing', token: TOKEN, fetch: fake.fetch });
    await assert.rejects(store.load(), isCode('not_found'));
    await assert.rejects(store.verify(), isCode('not_found'));
  }
  // network failure
  {
    const store = createGitHubStore({ owner: 'me', repo: 'site', token: TOKEN, fetch: async () => { throw new TypeError(`Failed to fetch ${TOKEN}`); } });
    await assert.rejects(store.load(), isCode('network'));
    await assert.rejects(store.verify(), isCode('network'));
    await assert.rejects(store.save({ content: SITE, revision: 'a'.repeat(40) }), isCode('network'));
  }
  // missing token
  {
    const store = createGitHubStore({ owner: 'me', repo: 'site', token: '', fetch: async () => { throw new Error('should not be called'); } });
    await assert.rejects(store.verify(), isCode('auth'));
  }
});

test('invalid paths are rejected before any request', async () => {
  const { fake, store } = setup();
  const blob = new Blob([PNG]);
  for (const args of [
    { files: [{ path: 'uploads/../index.html', blob }] },
    { files: [{ path: 'index.html', blob }] },
    { files: [{ path: 'uploads/.env.png', blob }] },
    { files: [{ path: 'uploads/a%2e%2e.png', blob }] },
    { deletes: ['content/site.json'] },
    { deletes: ['assets/js/main.js'] },
    { files: [{ path: 'uploads/a.png', blob }], deletes: ['uploads/a.png'] },
    { content: 'not an object' },
  ]) {
    await assert.rejects(store.save({ revision: 'a'.repeat(40), ...args }), isCode('invalid'));
  }
  assert.equal(fake.calls.length, 0);
});

test('binary integrity of a 5 MB blob', async () => {
  const { fake, store } = setup();
  const { revision } = await store.load();
  const data = crypto.randomBytes(5 * 1024 * 1024);
  const result = await store.save({ files: [{ path: 'uploads/big.webm', blob: new Blob([data]) }], revision });
  const stored = fake.filesAt(result.revision).get('uploads/big.webm');
  assert.equal(stored.length, data.length);
  assert.equal(gitSha('blob', stored), gitSha('blob', data));
});
