// Persistence layer for the dashboard. Browser ES module, no dependencies.
// Three back-ends share one interface (see docs/CONTRACT.md):
//   createLocalStore()  – talks to server.mjs (../api/*)
//   createCloudStore()  – talks to cloudflare/worker.js or php/api.php (../api/*) after an email/password login
//   createGitHubStore() – talks to the GitHub REST API and commits atomically
// Node can import this file too (server.mjs reuses the path validation).

export const CONTENT_PATH = 'content/site.json';
export const MAX_FILE_BYTES = 100 * 1024 * 1024; // per file, both back-ends
export const UPLOAD_EXTENSIONS = Object.freeze(['webp', 'png', 'jpg', 'jpeg', 'gif', 'svg', 'avif', 'mp4', 'webm', 'woff2', 'woff', 'ttf', 'otf']);

const GITHUB_API = 'https://api.github.com';
const GITHUB_API_VERSION = '2022-11-28';
const DEFAULT_REPO = { owner: 'C0derM0hamed', repo: 'Portfolio' };
const UPLOAD_NAME_RE = /^[a-z0-9][a-z0-9._-]{0,120}$/;
const ADMIN_HEADER = 'X-Portfolio-Admin';
const ERROR_CODES = new Set(['auth', 'not_found', 'permission', 'conflict', 'network', 'too_large', 'invalid', 'rate_limited']);

const DEFAULT_MESSAGES = {
  auth: 'Authentication failed.',
  not_found: 'Not found.',
  permission: 'Permission denied.',
  conflict: 'The content was changed elsewhere since it was loaded. Reload and apply your edits again.',
  network: 'Network error. Check your connection and try again.',
  too_large: 'File is too large (maximum 100 MB).',
  invalid: 'Invalid request.',
  rate_limited: 'Too many attempts. Try again later.',
};

export class StoreError extends Error {
  constructor(code, message, { status } = {}) {
    super(message || DEFAULT_MESSAGES[code] || 'Store error');
    this.name = 'StoreError';
    this.code = ERROR_CODES.has(code) ? code : 'network';
    if (status) this.status = status;
  }
}

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

/** Returns the path if it may be written/deleted, otherwise throws StoreError('invalid'). */
export function validatePath(path) {
  if (typeof path !== 'string') throw new StoreError('invalid', 'Path must be a string.');
  if (path === CONTENT_PATH) return path;
  const m = /^uploads\/([^/]*)$/.exec(path);
  const name = m && m[1];
  // The name regex already excludes '/', '\\', '%', NUL, upper case and leading dots.
  if (!name || !UPLOAD_NAME_RE.test(name) || name.includes('..')) {
    throw new StoreError('invalid', `Path not allowed: ${JSON.stringify(path).slice(0, 160)}`);
  }
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot + 1) : '';
  if (!UPLOAD_EXTENSIONS.includes(ext)) {
    throw new StoreError('invalid', `File type not allowed: ${JSON.stringify(path).slice(0, 160)}`);
  }
  return path;
}

export function isValidPath(path) {
  try { validatePath(path); return true; } catch { return false; }
}

/** Turns an arbitrary file name into a valid `uploads/<name>` path (or throws for unsupported types). */
export function toUploadPath(fileName, { suffix = '' } = {}) {
  const raw = String(fileName || '').toLowerCase();
  const dot = raw.lastIndexOf('.');
  const ext = dot >= 0 ? raw.slice(dot + 1) : '';
  if (!UPLOAD_EXTENSIONS.includes(ext)) throw new StoreError('invalid', `File type not allowed: .${ext}`);
  let base = (dot >= 0 ? raw.slice(0, dot) : raw)
    .normalize('NFKD').replace(/[^a-z0-9._-]+/g, '-').replace(/\.{2,}/g, '.')
    .replace(/^[^a-z0-9]+/, '').replace(/[-.]+$/, '');
  if (!base) base = 'file';
  const tail = (suffix ? `-${String(suffix).toLowerCase().replace(/[^a-z0-9]+/g, '')}` : '') + '.' + ext;
  base = base.slice(0, 121 - tail.length).replace(/[-.]+$/, '') || 'file';
  return validatePath(`uploads/${base}${tail}`);
}

export function serializeContent(content) {
  return JSON.stringify(content, null, 2) + '\n';
}

export function guessRepo(location = globalThis.location) {
  const fallback = { ...DEFAULT_REPO, branch: 'main' };
  let url;
  try { url = new URL(String(location && location.href ? location.href : location)); } catch { return fallback; }
  const host = url.hostname.toLowerCase();
  const m = /^([a-z0-9-]+)\.github\.io$/.exec(host);
  if (!m) return fallback;
  const owner = m[1];
  const first = url.pathname.split('/').filter(Boolean)[0];
  // User/organisation sites live at the domain root, where the dashboard is /admin/.
  const repo = first && first !== 'admin' && !first.includes('.') ? decodeURIComponent(first) : `${owner}.github.io`;
  return { owner, repo, branch: 'main' };
}

function defaultFetch() {
  if (typeof globalThis.fetch !== 'function') throw new StoreError('network', 'fetch is not available.');
  return globalThis.fetch.bind(globalThis);
}

function toBlob(data) {
  if (typeof Blob !== 'undefined' && data instanceof Blob) return data;
  if (data == null) throw new StoreError('invalid', 'File data is missing.');
  return new Blob([data]);
}

function contentToBlob(content) {
  if (!content || typeof content !== 'object' || Array.isArray(content)) {
    throw new StoreError('invalid', 'Content must be a JSON object.');
  }
  return new Blob([serializeContent(content)], { type: 'application/json' });
}

/** Validates a save() request; returns {writes:[{path, blob}], deletes:[path]}. */
function planSave({ content, files = [], deletes = [] }) {
  if (!Array.isArray(files) || !Array.isArray(deletes)) throw new StoreError('invalid', 'files and deletes must be arrays.');
  const writes = [];
  const seen = new Set();
  if (content !== undefined) {
    writes.push({ path: CONTENT_PATH, blob: contentToBlob(content) });
    seen.add(CONTENT_PATH);
  }
  for (const file of files) {
    const path = validatePath(file && file.path);
    if (seen.has(path)) throw new StoreError('invalid', `Duplicate path: ${path}`);
    seen.add(path);
    const blob = toBlob(file.blob);
    if (blob.size > MAX_FILE_BYTES) throw new StoreError('too_large', `${path} is larger than 100 MB.`);
    writes.push({ path, blob });
  }
  const dels = [];
  for (const d of deletes) {
    const path = validatePath(d);
    if (path === CONTENT_PATH) throw new StoreError('invalid', 'content/site.json cannot be deleted.');
    if (seen.has(path)) throw new StoreError('invalid', `Path is both written and deleted: ${path}`);
    seen.add(path);
    dels.push(path);
  }
  return { writes, deletes: dels };
}

function progressReporter(onProgress) {
  let last = -1;
  return (value) => {
    if (typeof onProgress !== 'function') return;
    const v = Math.min(1, Math.max(0, value));
    if (v < last) return; // monotonic
    last = v;
    try { onProgress(v); } catch { /* a UI callback must never break a save */ }
  };
}

// Base64 without building one giant binary string or exceeding the argument limit of
// String.fromCharCode.apply. Slices are multiples of 3 bytes so the parts concatenate.
async function base64Parts(blob) {
  const SLICE = 3 * 256 * 1024; // 768 KiB read at a time
  const STEP = 3 * 8192; // bytes per fromCharCode call
  const parts = [];
  for (let off = 0; off < blob.size; off += SLICE) {
    const bytes = new Uint8Array(await blob.slice(off, off + SLICE).arrayBuffer());
    let bin = '';
    for (let i = 0; i < bytes.length; i += STEP) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + STEP));
    parts.push(btoa(bin));
  }
  return parts;
}

function base64ToText(b64) {
  const bin = atob(String(b64 || '').replace(/\s+/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder('utf-8').decode(bytes);
}

function parseContent(text) {
  try {
    const value = JSON.parse(text);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('not an object');
    return value;
  } catch {
    throw new StoreError('invalid', 'content/site.json is not valid JSON.');
  }
}

// ---------------------------------------------------------------------------
// Mode detection
// ---------------------------------------------------------------------------

function apiBase(baseUrl) {
  const base = baseUrl
    ? new URL(baseUrl, globalThis.location ? globalThis.location.href : undefined)
    : new URL('../api/', import.meta.url);
  if (!base.pathname.endsWith('/')) base.pathname += '/';
  return base;
}

export async function detectMode({ fetch: fetchImpl, baseUrl, timeoutMs = 3000 } = {}) {
  const f = fetchImpl || (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null);
  if (!f) return 'github';
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  try {
    const res = await f(new URL('ping', apiBase(baseUrl)).href, {
      cache: 'no-store', headers: { Accept: 'application/json' }, signal: ctrl ? ctrl.signal : undefined,
    });
    if (!res.ok) return 'github';
    const data = await res.json();
    return data && data.ok === true && ['local', 'cloud'].includes(data.mode) ? data.mode : 'github';
  } catch {
    return 'github';
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// Local store (server.mjs)
// ---------------------------------------------------------------------------
// GET  ping                    -> {ok:true, mode:'local'}
// GET  content                 -> {content, revision}       revision = sha256 of site.json
// PUT  upload?path=uploads/x   raw body, streamed to a staging area -> {id, size}
// DELETE upload?id=...         discard a staged upload
// POST save  {content, revision, files:[{path,id}], deletes, message} -> {revision}
// Every request carries X-Portfolio-Admin: 1; the browser adds Origin to writes.

export function createLocalStore(options = {}) {
  return createServerStore({ ...options, kind: 'local' });
}

// ---------------------------------------------------------------------------
// Online store (cloudflare/worker.js or php/api.php)
// ---------------------------------------------------------------------------
// Same API as the local server, except:
// GET  ping                    -> {ok:true, mode:'cloud', loggedIn}
// POST login {email, key, remember} sets an HttpOnly session cookie; POST logout clears it
// POST upload?path=..&size=..  -> {id, chunk}, then PUT upload?id=..&part=n for every chunk

export function createCloudStore(options = {}) {
  return createServerStore({ ...options, kind: 'cloud' });
}

/** Slow hash computed in the browser: the password itself is never sent or stored. */
export async function deriveLoginKey(email, password) {
  const text = new TextEncoder();
  const base = await crypto.subtle.importKey('raw', text.encode(String(password).normalize('NFC')), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({
    name: 'PBKDF2', hash: 'SHA-256', iterations: 600000,
    salt: text.encode(`portfolio-admin:v1:${String(email).trim().toLowerCase()}`),
  }, base, 256);
  return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function createServerStore({ kind, fetch: fetchImpl, baseUrl } = {}) {
  const serverName = kind === 'cloud' ? 'server' : 'local server';
  const f = fetchImpl || defaultFetch();
  const useXhr = !fetchImpl && typeof XMLHttpRequest !== 'undefined';
  const base = apiBase(baseUrl);
  const url = (p) => new URL(p, base).href;

  async function errorFrom(res) {
    let data = null;
    try { data = await res.json(); } catch { /* not JSON */ }
    const serverCode = data && typeof data.error === 'string' && ERROR_CODES.has(data.error) ? data.error : null;
    const byStatus = { 400: 'invalid', 401: 'auth', 403: 'permission', 404: 'not_found', 409: 'conflict', 413: 'too_large', 429: 'rate_limited' };
    const code = serverCode || byStatus[res.status] || 'network';
    const message = (data && typeof data.message === 'string' && data.message) || `The ${serverName} returned an error (HTTP ${res.status}).`;
    return new StoreError(code, message, { status: res.status });
  }

  async function request(path, { method = 'GET', body, headers = {} } = {}) {
    let res;
    try {
      res = await f(url(path), {
        method, body, cache: 'no-store', credentials: 'same-origin',
        headers: { Accept: 'application/json', [ADMIN_HEADER]: '1', ...headers },
      });
    } catch {
      throw new StoreError('network', kind === 'cloud' ? 'Cannot reach the server.' : 'Cannot reach the local server. Is `npm run dev` still running?');
    }
    if (!res.ok) throw await errorFrom(res);
    try { return await res.json(); } catch { throw new StoreError('network', `Unexpected response from the ${serverName}.`); }
  }

  function uploadXhr(query, blob, onBytes) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('PUT', url(`upload?${query}`));
      xhr.setRequestHeader(ADMIN_HEADER, '1');
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');
      xhr.upload.onprogress = (e) => onBytes(e.loaded);
      xhr.onerror = () => reject(new StoreError('network', `Upload to the ${serverName} failed.`));
      xhr.onload = () => {
        let data = null;
        try { data = JSON.parse(xhr.responseText); } catch { /* ignore */ }
        if (xhr.status >= 200 && xhr.status < 300 && data) return resolve(data);
        const res = { status: xhr.status, json: async () => { if (!data) throw new Error('no json'); return data; } };
        errorFrom(res).then(reject);
      };
      xhr.send(blob);
    });
  }

  async function put(query, blob, onBytes) {
    if (useXhr) return uploadXhr(query, blob, onBytes);
    const data = await request(`upload?${query}`, {
      method: 'PUT', body: blob, headers: { 'Content-Type': 'application/octet-stream' },
    });
    onBytes(blob.size);
    return data;
  }

  async function upload(path, blob, onBytes) {
    const query = `path=${encodeURIComponent(path)}`;
    if (kind === 'local') return put(query, blob, onBytes);
    const { id, chunk } = await request(`upload?${query}&size=${blob.size}`, { method: 'POST' });
    try {
      for (let n = 0; n * chunk < blob.size; n++) {
        const part = blob.slice(n * chunk, (n + 1) * chunk);
        const send = () => put(`id=${id}&part=${n}`, part, (loaded) => onBytes(n * chunk + Math.min(loaded, part.size)));
        await send().catch((err) => { // one retry: phones drop connections
          if (err.code !== 'network') throw err;
          return send();
        });
      }
    } catch (err) {
      await request(`upload?id=${id}`, { method: 'DELETE' }).catch(() => {});
      throw err;
    }
    return { id };
  }

  return {
    kind,
    ...(kind === 'cloud' && {
      async isLoggedIn() { return (await request('ping')).loggedIn === true; },
      async login({ email, password, remember }) {
        const key = await deriveLoginKey(email, password);
        await request('login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, key, remember: Boolean(remember) }),
        });
      },
      async logout() { await request('logout', { method: 'POST' }); },
      /** Contact box messages, newest first; null when this server does not collect them. */
      async messages() {
        if ((await request('ping')).messages !== true) return null;
        return (await request('messages')).messages;
      },
      /** change: {read: true} or {delete: id} */
      async updateMessages(change) {
        return (await request('messages', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(change) })).messages;
      },
    }),
    async verify() {
      const data = await request('ping');
      if (!data || data.ok !== true || data.mode !== kind) throw new StoreError('not_found', 'Editing server not found.');
      return { ok: true, label: kind === 'cloud' ? 'Online' : 'Local server' };
    },
    async load() {
      const data = await request('content');
      if (!data || typeof data.revision !== 'string' || !data.content) throw new StoreError('invalid', `Unexpected response from the ${serverName}.`);
      return { content: data.content, revision: data.revision };
    },
    async save({ content, files = [], deletes = [], revision, message, onProgress } = {}) {
      const plan = planSave({ content, files, deletes });
      if (typeof revision !== 'string' || !revision) throw new StoreError('invalid', 'A revision is required to save.');
      const progress = progressReporter(onProgress);
      const uploads = plan.writes.filter((w) => w.path !== CONTENT_PATH);
      const contentBytes = content !== undefined ? plan.writes[0].blob.size : 0;
      const total = uploads.reduce((n, w) => n + w.blob.size, 0) + contentBytes + 1;
      progress(0);
      const staged = [];
      let done = 0;
      try {
        for (const w of uploads) {
          const r = await upload(w.path, w.blob, (loaded) => progress((done + Math.min(loaded, w.blob.size)) / total));
          if (!r || typeof r.id !== 'string') throw new StoreError('network', `Unexpected response from the ${serverName}.`);
          staged.push({ path: w.path, id: r.id });
          done += w.blob.size;
          progress(done / total);
        }
        const result = await request('save', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ content, revision, files: staged, deletes: plan.deletes, message: message || '' }),
        });
        progress(1);
        return { revision: result.revision };
      } catch (err) {
        // Best effort: drop anything we staged so it does not linger until the server's TTL.
        await Promise.all(staged.map((s) => request(`upload?id=${encodeURIComponent(s.id)}`, { method: 'DELETE' }).catch(() => {})));
        throw err;
      }
    },
  };
}

// ---------------------------------------------------------------------------
// GitHub store
// ---------------------------------------------------------------------------

export function createGitHubStore({ owner, repo, branch = 'main', token, fetch: fetchImpl, apiBase: api = GITHUB_API } = {}) {
  if (!owner || !repo) throw new StoreError('invalid', 'Repository owner and name are required.');
  const f = fetchImpl || defaultFetch();
  const fullName = `${owner}/${repo}`;
  const repoUrl = `${api.replace(/\/+$/, '')}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const refPath = String(branch).split('/').map(encodeURIComponent).join('/');
  const scrub = (s) => (token ? String(s).split(token).join('[redacted]') : String(s));

  function httpError(res, data, notFoundMessage) {
    const status = res.status;
    const ghMessage = data && typeof data.message === 'string' ? scrub(data.message).slice(0, 300) : '';
    const remaining = res.headers.get('x-ratelimit-remaining');
    if (status === 429 || (status === 403 && (remaining === '0' || /rate limit/i.test(ghMessage)))) {
      const reset = Number(res.headers.get('x-ratelimit-reset'));
      const when = reset ? ` after ${new Date(reset * 1000).toLocaleTimeString()}` : ' in a few minutes';
      return new StoreError('network', `GitHub API rate limit reached. Try again${when}.`, { status });
    }
    if (status === 401) return new StoreError('auth', 'GitHub rejected the token (expired, revoked or mistyped).', { status });
    if (status === 403) {
      return new StoreError('permission', `The token is not allowed to do this on ${fullName}. It needs "Contents: Read and write" access to this repository.${ghMessage ? ` (${ghMessage})` : ''}`, { status });
    }
    if (status === 404) return new StoreError('not_found', notFoundMessage || `${fullName} was not found, or the token cannot access it.`, { status });
    if (status === 409) return new StoreError('conflict', `GitHub reported a conflict${ghMessage ? `: ${ghMessage}` : '.'}`, { status });
    if (status === 413) return new StoreError('too_large', 'GitHub rejected the upload as too large.', { status });
    if (status === 422) return new StoreError('invalid', `GitHub rejected the request${ghMessage ? `: ${ghMessage}` : '.'}`, { status });
    return new StoreError('network', `GitHub error (HTTP ${status})${ghMessage ? `: ${ghMessage}` : ''}. Try again later.`, { status });
  }

  async function ghRaw(method, path, { body, notFound } = {}) {
    if (!token) throw new StoreError('auth', 'A GitHub token is required.');
    const headers = {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': GITHUB_API_VERSION,
    };
    let payload;
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      payload = typeof body === 'string' || (typeof Blob !== 'undefined' && body instanceof Blob) ? body : JSON.stringify(body);
    }
    let res;
    try {
      res = await f(repoUrl + path, { method, headers, body: payload, cache: 'no-store' });
    } catch {
      throw new StoreError('network', 'Could not reach GitHub. Check your internet connection and try again.');
    }
    let data = null;
    if (res.status !== 204) {
      try { data = await res.json(); } catch { data = null; }
    }
    if (!res.ok) throw httpError(res, data, notFound);
    if (res.status !== 204 && data === null) throw new StoreError('network', 'Unexpected response from GitHub.');
    return { data, res };
  }
  const gh = async (method, path, opts) => (await ghRaw(method, path, opts)).data;

  const branchNotFound = `Branch "${branch}" was not found in ${fullName}, or the token cannot read it.`;
  async function headSha() {
    const ref = await gh('GET', `/git/ref/heads/${refPath}`, { notFound: branchNotFound });
    if (!ref || !ref.object || typeof ref.object.sha !== 'string') throw new StoreError('not_found', branchNotFound);
    return ref.object.sha;
  }
  const getCommit = (sha, notFound) => gh('GET', `/git/commits/${sha}`, { notFound });

  async function findEntry(treeSha, path, cache) {
    const parts = path.split('/');
    let current = treeSha;
    for (let i = 0; i < parts.length; i++) {
      let tree = cache.get(current);
      if (!tree) {
        tree = await gh('GET', `/git/trees/${current}`);
        cache.set(current, tree);
      }
      const entry = (tree.tree || []).find((e) => e.path === parts[i]);
      if (!entry) return null;
      if (i === parts.length - 1) return entry;
      if (entry.type !== 'tree') return null;
      current = entry.sha;
    }
    return null;
  }

  /** Blob sha of content/site.json at a commit; undefined if the commit itself is unknown. */
  async function contentShaAt(commitSha, cache) {
    let commit;
    try {
      commit = await getCommit(commitSha);
    } catch (err) {
      if (err.code === 'not_found') return undefined;
      throw err;
    }
    const entry = await findEntry(commit.tree.sha, CONTENT_PATH, cache);
    return entry ? entry.sha : null;
  }

  async function createBlob(blob) {
    const parts = await base64Parts(blob);
    const body = new Blob(['{"encoding":"base64","content":"', ...parts, '"}']);
    const data = await gh('POST', '/git/blobs', { body });
    return data.sha;
  }

  return {
    kind: 'github',
    owner, repo, branch,

    async verify() {
      const { data: info, res } = await ghRaw('GET', '', { notFound: `${fullName} was not found, or the token cannot access it.` });
      // Classic tokens expose their scopes; fine-grained tokens do not send this header.
      const scopesHeader = res.headers.get('x-oauth-scopes');
      if (scopesHeader !== null) {
        const scopes = scopesHeader.split(',').map((s) => s.trim()).filter(Boolean);
        const ok = scopes.includes('repo') || (!info.private && scopes.includes('public_repo'));
        if (!ok) throw new StoreError('permission', `The token lacks the "${info.private ? 'repo' : 'public_repo'}" scope needed to commit to ${fullName}.`);
      }
      if (info.archived) throw new StoreError('permission', `${fullName} is archived and read-only.`);
      if (info.permissions && info.permissions.push === false) {
        throw new StoreError('permission', `This account can read ${fullName} but cannot push to it.`);
      }
      // Proves the token can read repository contents (metadata-only tokens fail here).
      await headSha();
      return { ok: true, label: `${info.full_name || fullName} · ${branch}`, canPush: info.permissions ? !!info.permissions.push : null };
    },

    async load() {
      const sha = await headSha();
      const commit = await getCommit(sha);
      const entry = await findEntry(commit.tree.sha, CONTENT_PATH, new Map());
      if (!entry) throw new StoreError('not_found', `${CONTENT_PATH} does not exist on ${branch}.`);
      const blob = await gh('GET', `/git/blobs/${entry.sha}`);
      return { content: parseContent(base64ToText(blob.content)), revision: sha };
    },

    async save({ content, files = [], deletes = [], revision, message, onProgress } = {}) {
      const plan = planSave({ content, files, deletes });
      if (typeof revision !== 'string' || !revision) throw new StoreError('invalid', 'A revision is required to save.');
      const progress = progressReporter(onProgress);
      progress(0);
      const cache = new Map();

      let base = await headSha();
      if (base !== revision) {
        // The branch moved. Only a change to the content file itself is a conflict;
        // unrelated commits (e.g. code pushes) are fine and we rebase onto them.
        const [mine, theirs] = await Promise.all([contentShaAt(revision, cache), contentShaAt(base, cache)]);
        if (mine === undefined || mine !== theirs) throw new StoreError('conflict');
      }
      const baseCommit = await getCommit(base);
      const baseTree = baseCommit.tree.sha;

      const totalBytes = plan.writes.reduce((n, w) => n + w.blob.size, 0) || 1;
      let doneBytes = 0;
      const entries = [];
      for (const w of plan.writes) {
        const sha = await createBlob(w.blob);
        entries.push({ path: w.path, mode: '100644', type: 'blob', sha });
        doneBytes += w.blob.size;
        progress(0.95 * (doneBytes / totalBytes));
      }
      for (const path of plan.deletes) {
        const entry = await findEntry(baseTree, path, cache);
        if (entry && entry.type === 'blob') entries.push({ path, mode: entry.mode || '100644', type: 'blob', sha: null });
      }
      if (entries.length === 0) { progress(1); return { revision: base }; }

      const tree = await gh('POST', '/git/trees', { body: { base_tree: baseTree, tree: entries } });
      if (tree.sha === baseTree) { progress(1); return { revision: base }; }
      progress(0.97);
      const commit = await gh('POST', '/git/commits', {
        body: { message: message || 'Update site content from dashboard', tree: tree.sha, parents: [base] },
      });
      progress(0.99);
      try {
        await gh('PATCH', `/git/refs/heads/${refPath}`, { body: { sha: commit.sha, force: false } });
      } catch (err) {
        if (err.status === 422 || err.status === 409) throw new StoreError('conflict', undefined, { status: err.status });
        throw err;
      }
      progress(1);
      return { revision: commit.sha, url: commit.html_url };
    },
  };
}
