// Paper crumple sprite generator (see docs/CONTRACT.md, "Crumple").
//
// crumpleSprite(image, {width, height, frames, pad, seed, scale}) renders a
// horizontal sprite in which a flat sheet showing `image` is crumpled into a
// faceted paper ball. Frame 0 is the untouched image; the last frame is the ball.
// Rendering uses raw WebGL (one shared offscreen context) with a 2D-canvas
// fallback. No dependencies.

const MAX_SPRITE = 8192;
const FACET = 30; // CSS px
const SHRINK = 0.38, SPREAD = 0.74, RELIEF = 1.3;

// Lighting (pixel space, y down, +z towards the viewer).
const LIGHT = norm3([-0.45, -0.6, 0.66]);
const HALF = norm3([LIGHT[0], LIGHT[1], LIGHT[2] + 1]);
const DIF = 0.95;
const ambient = (e) => 0.75 - 0.52 * e; // shadows deepen as the paper folds up
const SPEC = 0.2;
const SHINE = 30;
const SPEC_BASE = Math.pow(HALF[2], SHINE);
const PAPER = [0.74, 0.73, 0.72]; // the unprinted back

let queue = Promise.resolve();

const IN_WORKER = typeof document === 'undefined';
const makeCanvas = (w, h) => IN_WORKER ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });

export async function crumpleSprite(imageSource, opts = {}) {
  return URL.createObjectURL(await enqueue(imageSource, opts));
}
function enqueue(imageSource, opts) {
  const job = queue.then(() => build(imageSource, opts));
  queue = job.catch(() => {});
  return job;
}

/* ----------------------------------------------------------------- worker */

if (IN_WORKER) {
  self.onmessage = async ({ data: { id, bitmap, opts } }) => {
    try { self.postMessage({ id, blob: await enqueue(bitmap, opts) }); }
    catch (err) { self.postMessage({ id, error: String(err) }); }
    bitmap.close();
  };
}

let worker, jobs = new Map(), lastId = 0;
function inWorker(bitmap, opts) {
  if (!worker) {
    worker = new Worker(new URL(import.meta.url), { type: 'module' });
    worker.onmessage = ({ data: { id, blob, error } }) => {
      const job = jobs.get(id);
      jobs.delete(id);
      if (blob) job?.resolve(blob); else job?.reject(new Error(error));
    };
    worker.onerror = (event) => {
      jobs.forEach((job) => job.reject(new Error(event.message || 'worker')));
      jobs.clear();
      worker = null;
    };
  }
  return new Promise((resolve, reject) => {
    jobs.set(++lastId, { resolve, reject });
    worker.postMessage({ id: lastId, bitmap, opts }, [bitmap]);
  });
}

/** Same result as crumpleSprite(), without holding up the page where workers can draw. */
export async function crumpleInBackground(image, opts) {
  if (typeof OffscreenCanvas !== 'undefined' && typeof Worker !== 'undefined') {
    try { return URL.createObjectURL(await inWorker(await createImageBitmap(image), opts)); }
    catch { /* draw it on the page instead */ }
  }
  return crumpleSprite(image, opts);
}

/* ------------------------------------------------------------------ setup */

async function build(src, opts) {
  const nat = await sourceSize(src);
  const width = +opts.width > 0 ? +opts.width : nat.w;
  const height = +opts.height > 0 ? +opts.height : nat.h;
  if (!(width > 0 && height > 0)) throw new Error('crumpleSprite: zero-size output');
  const frames = Math.max(2, Math.floor(opts.frames ?? 12));
  const pad = opts.pad != null && +opts.pad >= 0 ? +opts.pad : Math.round(Math.min(width, height) * 0.08);
  const seed = Math.floor(opts.seed ?? 1) >>> 0;
  let scale = +opts.scale > 0 ? +opts.scale : 1.5;

  const cellCssW = width + 2 * pad;
  const cellCssH = height + 2 * pad;
  scale = Math.min(scale, MAX_SPRITE / (cellCssW * frames), MAX_SPRITE / cellCssH);

  const gl = getGL();
  if (gl) {
    const vp = gl.getParameter(gl.MAX_VIEWPORT_DIMS);
    const maxRb = gl.getParameter(gl.MAX_RENDERBUFFER_SIZE);
    const lim = Math.min(vp[0], vp[1], maxRb);
    scale = Math.min(scale, lim / cellCssW, lim / cellCssH);
  }

  const padX = Math.round(pad * scale);
  const padY = Math.round(pad * scale);
  const cw = Math.max(1, Math.floor(cellCssW * scale));
  const ch = Math.max(1, Math.floor(cellCssH * scale));
  const iw = cw - 2 * padX;
  const ih = ch - 2 * padY;
  if (iw < 2 || ih < 2) throw new Error('crumpleSprite: output too small');

  const sprite = makeCanvas(cw * frames, ch);
  const sctx = sprite.getContext('2d');
  if (!sctx) throw new Error('crumpleSprite: 2D canvas unavailable');
  sctx.imageSmoothingEnabled = true;
  sctx.imageSmoothingQuality = 'high';

  // Frame 0: the flat, unshaded image exactly filling the inner rect.
  sctx.drawImage(src, padX, padY, iw, ih);

  const maxTex = gl ? gl.getParameter(gl.MAX_TEXTURE_SIZE) : 4096;
  const tex = textureCanvas(src, Math.min(iw, maxTex), Math.min(ih, maxTex));
  const mesh = makeMesh(width, height, seed);
  const geo = { cw, ch, iw, ih };

  let done = false;
  if (gl) {
    try {
      renderGL(gl, sctx, tex, mesh, geo, frames);
      done = true;
    } catch (err) {
      if (err && err.name === 'SecurityError') throw err;
      dropGL();
      sctx.clearRect(cw, 0, cw * (frames - 1), ch);
    }
  }
  if (!done) render2D(sctx, tex, mesh, geo, frames);

  tex.width = tex.height = 0;
  const blob = await encode(sprite);
  sprite.width = sprite.height = 0;
  return blob;
}

async function sourceSize(src) {
  if (!src) throw new Error('crumpleSprite: no image');
  if (typeof HTMLImageElement !== 'undefined' && src instanceof HTMLImageElement) {
    if (!src.complete || !src.naturalWidth) {
      try { await src.decode(); } catch { throw new Error('crumpleSprite: image failed to load'); }
    }
    const w = src.naturalWidth || src.width;
    const h = src.naturalHeight || src.height;
    if (!w || !h) throw new Error('crumpleSprite: image has zero size');
    return { w, h };
  }
  const w = src.width;
  const h = src.height;
  if (!(w > 0 && h > 0)) throw new Error('crumpleSprite: image has zero size');
  return { w, h };
}

function textureCanvas(src, w, h) {
  const c = makeCanvas(w, h);
  const x = c.getContext('2d');
  x.imageSmoothingEnabled = true;
  x.imageSmoothingQuality = 'high';
  x.drawImage(src, 0, 0, w, h);
  return c;
}

function encode(canvas) {
  if (canvas.convertToBlob) return canvas.convertToBlob({ type: 'image/webp', quality: 0.9 });
  const as = (type, q) => new Promise((res) => {
    try { canvas.toBlob(res, type, q); } catch (e) { res(e); }
  });
  return as('image/webp', 0.9).then((b) => {
    if (b instanceof Error) throw b;
    if (b && b.type === 'image/webp') return b;
    return as('image/png').then((p) => {
      if (p instanceof Error) throw p;
      if (!p) throw new Error('crumpleSprite: encoding failed');
      return p;
    });
  });
}

/* ------------------------------------------------------------------- mesh */

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeMesh(width, height, seed) {
  const rnd = mulberry32(seed * 2654435761 + 12345);
  const r2 = () => rnd() * 2 - 1;
  const nx = Math.max(3, Math.round(width / FACET));
  const ny = Math.max(3, Math.round(height / FACET));
  const J = 0.36;

  const verts = [];
  for (let j = 0; j <= ny; j++) {
    for (let i = 0; i <= nx; i++) {
      let u = i / nx;
      let v = j / ny;
      const edgeX = i === 0 || i === nx;
      const edgeY = j === 0 || j === ny;
      if (!edgeX) u += (r2() * J) / nx;
      if (!edgeY) v += (r2() * J) / ny;
      const nu = u * 2 - 1;
      const nv = v * 2 - 1;
      const spike = Math.max(Math.abs(nu), Math.abs(nv)) > 0.6 && rnd() < 0.16 ? 0.9 + rnd() * 1.3 : 0; // a few vertices stick out much further
      verts.push({
        u, v, nu, nv,
        rx: r2(), ry: r2(), rz: r2(),
        spike,
      });
    }
  }

  const tris = [];
  const id = (i, j) => j * (nx + 1) + i;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const a = id(i, j), b = id(i + 1, j), c = id(i + 1, j + 1), d = id(i, j + 1);
      // Winding chosen so that, with y pointing down, the flat front normal is +z.
      if (rnd() < 0.5) tris.push(a, b, c, a, c, d);
      else tris.push(a, b, d, b, c, d);
    }
  }

  // Low-frequency waves group the facets into larger folds.
  const waves = [];
  for (let k = 0; k < 4; k++) {
    const ang = rnd() * Math.PI;
    const f = 2.2 + rnd() * 3.5;
    waves.push({ fx: Math.cos(ang) * f, fy: Math.sin(ang) * f, ph: rnd() * 6.283, a: 0.5 + rnd() * 0.5 });
  }
  return { verts, tris, nx, ny, waves };
}

/* --------------------------------------------------------------- geometry */

const ease = (t) => { const k = Math.min(1, t * 1.1); return k * k * (3 - 2 * k); };

// Vertex positions for progress t in (0,1], in pixels relative to the cell centre.
// The sheet is drawn in evenly towards its middle while every vertex wanders off on its own.
function framePositions(mesh, geo, t) {
  const { verts, nx, ny, waves } = mesh;
  const { iw, ih, cw, ch } = geo;
  const e = ease(t);
  const cell = (iw / nx + ih / ny) / 2;
  const size = 1 - SHRINK * e;
  const out = new Float32Array(verts.length * 3);
  let mx = 0, my = 0;
  for (let k = 0; k < verts.length; k++) {
    const p = verts[k];
    let w = 0;
    for (const q of waves) w += q.a * Math.sin(q.fx * p.nu + q.fy * p.nv + q.ph);
    const reach = cell * e * (1 + p.spike);
    const X = p.nu * iw / 2 * size + p.rx * reach * SPREAD;
    const Y = p.nv * ih / 2 * size + p.ry * reach * SPREAD;
    out[k * 3] = X;
    out[k * 3 + 1] = Y;
    out[k * 3 + 2] = (p.rz * reach * RELIEF + w * cell * 0.3 * e) * Math.pow(e, 0.6);
    mx = Math.max(mx, Math.abs(X));
    my = Math.max(my, Math.abs(Y));
  }

  // Never leave the padded cell: shrink about the centre if needed.
  const fit = Math.min(1, (cw / 2 - 1.5) / (mx || 1), (ch / 2 - 1.5) / (my || 1));
  if (fit < 1) for (let k = 0; k < out.length; k++) out[k] *= fit;
  return out;
}

// Flat per-triangle normal with front-face flag; returns lighting terms.
function faceShade(ax, ay, az, bx, by, bz, cx, cy, cz, n) {
  const ux = bx - ax, uy = by - ay, uz = bz - az;
  const vx = cx - ax, vy = cy - ay, vz = cz - az;
  let nx = uy * vz - uz * vy;
  let ny = uz * vx - ux * vz;
  let nz = ux * vy - uy * vx;
  const l = Math.hypot(nx, ny, nz) || 1;
  nx /= l; ny /= l; nz /= l;
  n[0] = nx; n[1] = ny; n[2] = nz;
  return n;
}

/* ------------------------------------------------------------------ WebGL */

let glState = null;

const VS = `
attribute vec3 aPos;
attribute vec2 aUv;
attribute vec3 aN;
uniform vec3 uScale;
varying vec2 vUv;
varying vec3 vN;
void main() {
  vUv = aUv;
  vN = aN;
  gl_Position = vec4(aPos * uScale, 1.0);
}`;

const FS = `
precision mediump float;
uniform sampler2D uTex;
uniform vec3 uL;
uniform vec3 uH;
uniform vec4 uK;      // amb, dif, flatLit, spec
uniform vec2 uS;      // shine, specBase
uniform vec3 uPaper;
varying vec2 vUv;
varying vec3 vN;
void main() {
  vec4 t = texture2D(uTex, vUv);           // premultiplied
  vec3 n = normalize(vN);
  bool front = n.z >= 0.0;
  if (!front) n = -n;
  float lit = (uK.x + uK.y * max(dot(n, uL), 0.0)) / uK.z;
  float sp = uK.w * max(pow(max(dot(n, uH), 0.0), uS.x) - uS.y, 0.0);
  vec3 base = front ? t.rgb : uPaper * t.a;
  vec3 c = base * lit + vec3(sp) * t.a;
  gl_FragColor = vec4(min(c, vec3(t.a)), t.a);
}`;

function getGL() {
  if (glState) {
    if (!glState.gl.isContextLost()) return glState.gl;
    glState = null;
  }
  if (glState === false) return null;
  try {
    const canvas = makeCanvas(1, 1);
    const attrs = { alpha: true, antialias: true, depth: true, premultipliedAlpha: true, preserveDrawingBuffer: true, stencil: false };
    const gl = canvas.getContext('webgl', attrs) || canvas.getContext('experimental-webgl', attrs);
    if (!gl) { glState = false; return null; }
    const prog = program(gl, VS, FS);
    const loc = {
      aPos: gl.getAttribLocation(prog, 'aPos'),
      aUv: gl.getAttribLocation(prog, 'aUv'),
      aN: gl.getAttribLocation(prog, 'aN'),
    };
    for (const u of ['uScale', 'uTex', 'uL', 'uH', 'uK', 'uS', 'uPaper']) loc[u] = gl.getUniformLocation(prog, u);
    canvas.addEventListener('webglcontextlost', (ev) => { ev.preventDefault(); glState = null; });
    glState = { gl, canvas, prog, loc };
    return gl;
  } catch {
    glState = false;
    return null;
  }
}

function dropGL() { glState = false; }

function program(gl, vs, fs) {
  const sh = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'shader');
    return s;
  };
  const p = gl.createProgram();
  const a = sh(gl.VERTEX_SHADER, vs), b = sh(gl.FRAGMENT_SHADER, fs);
  gl.attachShader(p, a);
  gl.attachShader(p, b);
  gl.linkProgram(p);
  gl.deleteShader(a);
  gl.deleteShader(b);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || 'link');
  return p;
}

function renderGL(gl, sctx, texCanvas, mesh, geo, frames) {
  const { canvas, prog, loc } = glState;
  const { cw, ch, iw, ih } = geo;
  // Supersample when the context has no MSAA.
  const ss = gl.getParameter(gl.SAMPLES) > 0 ? 1 : 2;
  const lim = Math.min(...gl.getParameter(gl.MAX_VIEWPORT_DIMS));
  const k = Math.min(ss, lim / cw, lim / ch);
  const gw = Math.max(1, Math.floor(cw * k));
  const gh = Math.max(1, Math.floor(ch * k));
  if (canvas.width !== gw || canvas.height !== gh) { canvas.width = gw; canvas.height = gh; }

  const tex = gl.createTexture();
  const buf = gl.createBuffer();
  try {
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, texCanvas);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    gl.useProgram(prog);
    gl.viewport(0, 0, gw, gh);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
    gl.clearColor(0, 0, 0, 0);
    gl.clearDepth(1);

    const zr = (iw + ih) * 3;
    gl.uniform3f(loc.uScale, 2 / cw, -2 / ch, -1 / zr);
    gl.uniform1i(loc.uTex, 0);
    gl.uniform3fv(loc.uL, LIGHT);
    gl.uniform3fv(loc.uH, HALF);
    gl.uniform3fv(loc.uPaper, PAPER);

    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    const stride = 8 * 4;
    gl.enableVertexAttribArray(loc.aPos);
    gl.enableVertexAttribArray(loc.aUv);
    gl.enableVertexAttribArray(loc.aN);
    gl.vertexAttribPointer(loc.aPos, 3, gl.FLOAT, false, stride, 0);
    gl.vertexAttribPointer(loc.aUv, 2, gl.FLOAT, false, stride, 12);
    gl.vertexAttribPointer(loc.aN, 3, gl.FLOAT, false, stride, 20);

    const { tris, verts } = mesh;
    const data = new Float32Array(tris.length * 8);
    const n = [0, 0, 0];
    for (let f = 1; f < frames; f++) {
      const t = f / (frames - 1);
      const P = framePositions(mesh, geo, t);
      for (let i = 0, o = 0; i < tris.length; i += 3) {
        const a = tris[i] * 3, b = tris[i + 1] * 3, c = tris[i + 2] * 3;
        faceShade(P[a], P[a + 1], P[a + 2], P[b], P[b + 1], P[b + 2], P[c], P[c + 1], P[c + 2], n);
        for (let q = 0; q < 3; q++) {
          const vi = tris[i + q];
          data[o++] = P[vi * 3]; data[o++] = P[vi * 3 + 1]; data[o++] = P[vi * 3 + 2];
          data[o++] = verts[vi].u; data[o++] = verts[vi].v;
          data[o++] = n[0]; data[o++] = n[1]; data[o++] = n[2];
        }
      }
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
      const e = ease(t);
      gl.uniform4f(loc.uK, ambient(e), DIF, ambient(e) + DIF * LIGHT[2], SPEC * Math.min(1, e * 2.5));
      gl.uniform2f(loc.uS, SHINE, SPEC_BASE);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLES, 0, tris.length);
      sctx.drawImage(canvas, 0, 0, gw, gh, f * cw, 0, cw, ch);
    }
    const err = gl.getError();
    if (err !== gl.NO_ERROR && err !== gl.CONTEXT_LOST_WEBGL) throw new Error('WebGL error ' + err);
  } finally {
    gl.disableVertexAttribArray(loc.aPos);
    gl.disableVertexAttribArray(loc.aUv);
    gl.disableVertexAttribArray(loc.aN);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.deleteBuffer(buf);
    gl.deleteTexture(tex);
    // Release the drawing buffer memory between calls.
    canvas.width = canvas.height = 1;
  }
}

/* -------------------------------------------------------------- 2D canvas */

function render2D(ctx, tex, mesh, geo, frames) {
  const { cw, ch } = geo;
  const { tris, verts } = mesh;
  const tw = tex.width, th = tex.height;
  const nT = tris.length / 3;
  const order = new Array(nT);
  const depth = new Float32Array(nT);
  const n = [0, 0, 0];
  const paper = `rgb(${PAPER.map((c) => Math.round(c * 255)).join(',')})`;

  for (let f = 1; f < frames; f++) {
    const t = f / (frames - 1);
    const e = ease(t);
    const P = framePositions(mesh, geo, t);
    for (let i = 0; i < nT; i++) {
      order[i] = i;
      depth[i] = P[tris[i * 3] * 3 + 2] + P[tris[i * 3 + 1] * 3 + 2] + P[tris[i * 3 + 2] * 3 + 2];
    }
    order.sort((a, b) => depth[a] - depth[b]); // far first

    ctx.save();
    ctx.beginPath();
    ctx.rect(f * cw, 0, cw, ch);
    ctx.clip();
    const ox = f * cw + cw / 2, oy = ch / 2;

    for (const ti of order) {
      const ia = tris[ti * 3], ib = tris[ti * 3 + 1], ic = tris[ti * 3 + 2];
      const ax = P[ia * 3] + ox, ay = P[ia * 3 + 1] + oy;
      const bx = P[ib * 3] + ox, by = P[ib * 3 + 1] + oy;
      const cx = P[ic * 3] + ox, cy = P[ic * 3 + 1] + oy;
      faceShade(P[ia * 3], P[ia * 3 + 1], P[ia * 3 + 2], P[ib * 3], P[ib * 3 + 1], P[ib * 3 + 2], P[ic * 3], P[ic * 3 + 1], P[ic * 3 + 2], n);
      const front = n[2] >= 0;
      if (!front) { n[0] = -n[0]; n[1] = -n[1]; n[2] = -n[2]; }
      const lit = (ambient(e) + DIF * Math.max(0, n[0] * LIGHT[0] + n[1] * LIGHT[1] + n[2] * LIGHT[2])) / (ambient(e) + DIF * LIGHT[2]);
      const nh = Math.max(0, n[0] * HALF[0] + n[1] * HALF[1] + n[2] * HALF[2]);
      const sp = SPEC * Math.min(1, e * 2.5) * Math.max(0, Math.pow(nh, SHINE) - SPEC_BASE);

      // Slightly enlarged triangle hides seams between neighbours.
      const gx = (ax + bx + cx) / 3, gy = (ay + by + cy) / 3;
      const grow = (x, y) => {
        const dx = x - gx, dy = y - gy, l = Math.hypot(dx, dy) || 1;
        return [x + (dx / l) * 0.7, y + (dy / l) * 0.7];
      };
      const A = grow(ax, ay), B = grow(bx, by), C = grow(cx, cy);

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(A[0], A[1]); ctx.lineTo(B[0], B[1]); ctx.lineTo(C[0], C[1]);
      ctx.closePath();
      ctx.clip();
      if (front) {
        const s0x = verts[ia].u * tw, s0y = verts[ia].v * th;
        const s1x = verts[ib].u * tw, s1y = verts[ib].v * th;
        const s2x = verts[ic].u * tw, s2y = verts[ic].v * th;
        const den = (s1x - s0x) * (s2y - s0y) - (s2x - s0x) * (s1y - s0y);
        if (Math.abs(den) > 1e-9) {
          const m11 = ((bx - ax) * (s2y - s0y) - (cx - ax) * (s1y - s0y)) / den;
          const m21 = ((cx - ax) * (s1x - s0x) - (bx - ax) * (s2x - s0x)) / den;
          const m12 = ((by - ay) * (s2y - s0y) - (cy - ay) * (s1y - s0y)) / den;
          const m22 = ((cy - ay) * (s1x - s0x) - (by - ay) * (s2x - s0x)) / den;
          ctx.setTransform(m11, m12, m21, m22, ax - m11 * s0x - m21 * s0y, ay - m12 * s0x - m22 * s0y);
          ctx.drawImage(tex, 0, 0);
          ctx.setTransform(1, 0, 0, 1, 0, 0);
        }
      } else {
        ctx.fillStyle = paper;
        ctx.fill();
      }
      if (lit < 1) { ctx.fillStyle = `rgba(0,0,0,${(1 - lit).toFixed(3)})`; ctx.fill(); }
      const hi = Math.max(0, lit - 1) * 0.6 + sp;
      if (hi > 0) { ctx.fillStyle = `rgba(255,255,255,${Math.min(1, hi).toFixed(3)})`; ctx.fill(); }
      ctx.restore();
    }
    ctx.restore();
  }
}

/* ---------------------------------------------------------------- helpers */

function norm3(v) {
  const l = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / l, v[1] / l, v[2] / l];
}
