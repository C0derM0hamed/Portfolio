// Prints the Cloudflare secrets for a dashboard login as JSON (for `wrangler pages secret bulk`).
//   node scripts/set-login.mjs <email-file> <password-file>
// Values come from files so they never appear in the shell history or process list.
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import { deriveLoginKey } from '../admin/store.js';

const [email, password] = await Promise.all(process.argv.slice(2, 4).map(async (f) => (await fs.readFile(f, 'utf8')).replace(/\r?\n$/, '')));
if (!/^\S+@\S+\.\S+$/.test((email || '').trim())) throw new Error('The email is not valid.');
if (!password || password.length < 10) throw new Error('The password must have at least 10 characters.');
const key = await deriveLoginKey(email, password);
process.stdout.write(JSON.stringify({
  ADMIN_EMAIL: email.trim().toLowerCase(),
  ADMIN_KEY_HASH: crypto.createHash('sha256').update(key).digest('hex'),
  SESSION_SECRET: crypto.randomBytes(32).toString('hex'),
}));
