// Collects the site for ordinary PHP hosting into dist-hosting/ (the contents of public_html).
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
const dist = path.join(root, 'dist-hosting');
await fs.rm(dist, { recursive: true, force: true });
await fs.mkdir(path.join(dist, 'api'), { recursive: true });
for (const item of ['index.html', 'assets', 'admin', 'content', 'uploads']) {
  await fs.cp(path.join(root, item), path.join(dist, item), { recursive: true });
}
await fs.rm(path.join(dist, 'uploads/.gitkeep'), { force: true });
const adminPage = path.join(dist, 'admin/index.html');
const html = await fs.readFile(adminPage, 'utf8');
await fs.writeFile(adminPage, html.replace('<head>', '<head>\n  <meta name="portfolio-backend" content="cloud">\n  <meta name="robots" content="noindex">'));
await fs.copyFile(path.join(root, 'php/api.php'), path.join(dist, 'api/index.php'));
await fs.copyFile(path.join(root, 'php/htaccess'), path.join(dist, '.htaccess'));
await fs.copyFile(path.join(root, 'php/uploads.htaccess'), path.join(dist, 'uploads/.htaccess'));
console.log('dist-hosting/ is ready');
