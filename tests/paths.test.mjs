import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  validatePath, isValidPath, serializeContent, guessRepo, toUploadPath, StoreError, CONTENT_PATH,
} from '../admin/store.js';

test('validatePath accepts the content file and safe upload names', () => {
  for (const p of [
    CONTENT_PATH, 'uploads/a.webp', 'uploads/0.png', 'uploads/my-photo_2.final.jpg', 'uploads/x.jpeg',
    'uploads/a.gif', 'uploads/logo.svg', 'uploads/a.avif', 'uploads/reel-01.mp4', 'uploads/clip.webm', 'uploads/f.woff2', 'uploads/f.ttf',
    `uploads/${'a'.repeat(116)}.webp`,
  ]) {
    assert.equal(validatePath(p), p, p);
  }
});

test('validatePath rejects traversal, encodings, dotfiles and other paths', () => {
  const bad = [
    '', 'uploads/', 'uploads', 'site.json', '/content/site.json', 'content/site.json/', 'content/other.json',
    'content/../content/site.json', './content/site.json', 'uploads/../index.html', 'uploads/../../etc/passwd.png',
    'uploads/..png', 'uploads/a..png', 'uploads/.env.png', 'uploads/.png', 'uploads/-a.png', 'uploads/_a.png',
    'uploads/%2e%2e%2fa.png', 'uploads/..%2fa.png', 'uploads%2f..%2fa.png', 'uploads/a%20b.png', 'uploads/a\\b.png',
    'uploads\\a.png', 'uploads/a/b.png', 'uploads//a.png', 'uploads/A.png', 'uploads/a.PNG', 'uploads/a.exe',
    'uploads/a.html', 'uploads/a.js', 'uploads/a.png.html', 'uploads/a', 'uploads/a.png\0', 'uploads/ a.png',
    'assets/x.png', '.git/config', 'uploads/.git', `uploads/${'a'.repeat(118)}.webp`, 'UPLOADS/a.png',
  ];
  for (const p of bad) {
    assert.throws(() => validatePath(p), (e) => e instanceof StoreError && e.code === 'invalid', JSON.stringify(p));
    assert.equal(isValidPath(p), false);
  }
  for (const p of [null, undefined, 42, {}, ['uploads/a.png']]) {
    assert.throws(() => validatePath(p), (e) => e.code === 'invalid');
  }
});

test('toUploadPath produces valid paths', () => {
  assert.equal(toUploadPath('My Photo (1).PNG'), 'uploads/my-photo-1.png');
  assert.equal(toUploadPath('.hidden.webp'), 'uploads/hidden.webp');
  assert.equal(toUploadPath('../../x.mp4', { suffix: 'Ab12' }), 'uploads/x-ab12.mp4');
  assert.equal(toUploadPath('صورة.jpg'), 'uploads/file.jpg');
  assert.ok(isValidPath(toUploadPath(`${'x'.repeat(500)}.webm`)));
  assert.throws(() => toUploadPath('evil.html'), (e) => e.code === 'invalid');
});

test('serializeContent uses 2-space indent and a trailing newline', () => {
  assert.equal(serializeContent({ a: [1], b: 'م' }), '{\n  "a": [\n    1\n  ],\n  "b": "م"\n}\n');
});

test('guessRepo', () => {
  const def = { owner: 'C0derM0hamed', repo: 'Portfolio', branch: 'main' };
  assert.deepEqual(guessRepo('https://c0derm0hamed.github.io/Portfolio/admin/'), { owner: 'c0derm0hamed', repo: 'Portfolio', branch: 'main' });
  assert.deepEqual(guessRepo(new URL('https://someone.github.io/site/')), { owner: 'someone', repo: 'site', branch: 'main' });
  assert.deepEqual(guessRepo({ href: 'https://someone.github.io/admin/' }), { owner: 'someone', repo: 'someone.github.io', branch: 'main' });
  assert.deepEqual(guessRepo('https://someone.github.io/'), { owner: 'someone', repo: 'someone.github.io', branch: 'main' });
  assert.deepEqual(guessRepo('http://127.0.0.1:5173/admin/'), def);
  assert.deepEqual(guessRepo('https://example.com/Portfolio/'), def);
  assert.deepEqual(guessRepo('not a url'), def);
});
