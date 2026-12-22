// Checks the password lock of a published address: does anything get through without the password?
// Usage: node scripts/check-preview-lock.mjs <address> [--password <pw>]
// Better than --password: set PREVIEW_PASSWORD in the environment, so it is not kept in the shell history.
// Run it in the site's folder after a build: it takes the page, picture and script names from dist/.
// Exit 0 only if nothing is let in, every answer has noindex, the password is set, and the right
// password (when given) opens the site.
import { randomBytes } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';

const args = process.argv.slice(2);
let baseUrl = '';
let password = process.env.PREVIEW_PASSWORD || '';
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--password') password = args[++i] || '';
  else if (!baseUrl) baseUrl = args[i];
}
if (!baseUrl) {
  console.error('Usage: node scripts/check-preview-lock.mjs <baseUrl> [--password <pw>]');
  process.exit(2);
}
baseUrl = baseUrl.replace(/\/+$/, '');
// An address with a user name or password in it is refused without printing it.
let address;
try { address = new URL(baseUrl); } catch { address = null; }
if (!address || address.username || address.password) {
  console.error('Give a plain address such as https://name.pages.dev, without a user name or password in it.');
  process.exit(2);
}
if (password && address.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(address.hostname)) {
  console.error('Refusing to send the password without https.');
  process.exit(2);
}

const basic = (user, pass) => 'Basic ' + Buffer.from(`${user}:${pass}`, 'utf-8').toString('base64');
const wrong = basic('x', randomBytes(8).toString('hex'));

/** The first file in dist/ that fits, as an address; else a made-up one (the lock must stop that too). */
const files = existsSync('dist') ? readdirSync('dist', { recursive: true }).map((f) => String(f).replaceAll('\\', '/')).sort() : [];
const first = (pattern, otherwise) => {
  const found = files.find((f) => pattern.test(f));
  return found === undefined ? otherwise : `/${found.replace(/index\.html$/, '')}`;
};
const paths = [
  '/',
  first(/^[^_]+\/[^/]+\/index\.html$/, '/services/example-service/'),
  first(/^_img\//, '/_img/picture.jpg'),
  first(/(^|\/)rss\.xml$/, '/blog/rss.xml'),
  '/sitemap.xml',
  first(/^assets\/.+\.\w+$/, '/assets/file.js'),
];

const probes = [
  ...paths.map((path) => ({ label: `GET ${path} no password`, path })),
  { label: 'GET / wrong password', path: '/', headers: { Authorization: wrong } },
  { label: 'GET / Googlebot no password', path: '/', headers: { 'User-Agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' } },
  // The lock's own robots.txt is the one thing answered without a password.
  { label: 'GET /robots.txt', path: '/robots.txt', robots: true },
];
if (password) probes.push({ label: 'GET / right password', path: '/', headers: { Authorization: basic('x', password) }, opens: true });

let letIn = 0;
let failed = 0;
let notSet = 0;
for (const p of probes) {
  let status = 0;
  let tag = '';
  let body = '';
  let note = '';
  try {
    const res = await fetch(address.origin + p.path, { redirect: 'manual', headers: p.headers || {} });
    status = res.status;
    tag = res.headers.get('x-robots-tag') || '';
    body = await res.text();
  } catch (err) {
    note = ` (request failed: ${err && err.message ? err.message : err})`;
  }
  const missing = status === 503 && body.includes('password is not set');
  if (missing) notSet++;
  const hasNoindex = /noindex/i.test(tag);
  const stopped = missing || (p.robots ? status === 200 && body.trim() === 'User-agent: *\nDisallow: /' : status === 401);
  const ok = hasNoindex && (p.opens ? status === 200 : stopped);
  if (!p.opens && !stopped && status !== 0) letIn++;
  if (!ok || missing) failed++;
  if (missing) note += ' locked, password missing';
  console.log(`${ok && !missing ? 'PASS' : 'FAIL'} ${p.label}: status ${status || 'none'}${hasNoindex ? '' : ' [no noindex]'}${note}`);
}

console.log(`let in without password: ${letIn}`);
if (notSet) console.log('State: locked, password missing. Add the secret PREVIEW_PASSWORD (at least 12 characters) and deploy again.');
if (failed) {
  console.error('Preview lock check FAILED. See docs/PUBLISH.md, part H.');
  process.exit(1);
}
console.log('Preview lock check passed.');
