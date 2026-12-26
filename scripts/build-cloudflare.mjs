// Collects the files to publish on Cloudflare Pages into dist/ (nothing else is uploaded).
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
const dist = path.join(root, 'dist');
await fs.rm(dist, { recursive: true, force: true });
await fs.mkdir(dist);
for (const item of ['index.html', 'assets', 'admin', 'content', 'uploads']) {
  await fs.cp(path.join(root, item), path.join(dist, item), { recursive: true });
}
const adminPage = path.join(dist, 'admin/index.html');
const html = await fs.readFile(adminPage, 'utf8');
await fs.writeFile(adminPage, html.replace('<head>', '<head>\n  <meta name="portfolio-backend" content="cloud">'));
await fs.copyFile(path.join(root, 'cloudflare/worker.js'), path.join(dist, '_worker.js'));
await fs.writeFile(path.join(dist, '_routes.json'), JSON.stringify({
  version: 1, include: ['/api/*', '/content/*', '/uploads/*'], exclude: [],
}));
await fs.writeFile(path.join(dist, '_headers'), `/*
  X-Content-Type-Options: nosniff
  X-Frame-Options: SAMEORIGIN
  Referrer-Policy: strict-origin-when-cross-origin
/admin/*
  X-Robots-Tag: noindex
`);
console.log('dist/ is ready');
