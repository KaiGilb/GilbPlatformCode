// Preview-lock meter: probes a preview URL and counts
// how many probes without the password were let in. Scale = "let in without password: n/4".
// Usage: node scripts/check-preview-lock.mjs <baseUrl> [--password <pw>]   (or env PREVIEW_PASSWORD)
// Exit 0 only if 0/4 are let in, every response has noindex, and P5 passes when it runs.
import { randomBytes } from 'node:crypto';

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

const basic = (user, pass) => 'Basic ' + Buffer.from(`${user}:${pass}`, 'utf-8').toString('base64');
const wrong = basic('x', randomBytes(8).toString('hex'));

const probes = [
  { id: 'P1', label: 'GET / no auth', path: '/', expect: 401, counts: true },
  { id: 'P2', label: 'GET / wrong password', path: '/', headers: { Authorization: wrong }, expect: 401, counts: true },
  {
    id: 'P3', label: 'GET /robots.txt', path: '/robots.txt', expect: 200, counts: true,
    body: (t) => t.includes('Disallow: /'),
  },
  {
    id: 'P4', label: 'GET / Googlebot no auth', path: '/', expect: 401, counts: true,
    headers: { 'User-Agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' },
  },
];
if (password) {
  probes.push({
    id: 'P5', label: 'GET / right password', path: '/', headers: { Authorization: basic('x', password) },
    expect: 200, counts: false,
  });
}

let letIn = 0;
let noindexMissing = 0;
let failed = 0;
for (const p of probes) {
  let status = 0;
  let tag = '';
  let ok = false;
  let note = '';
  try {
    const res = await fetch(baseUrl + p.path, { redirect: 'manual', headers: p.headers || {} });
    status = res.status;
    tag = res.headers.get('x-robots-tag') || '';
    const text = p.body ? await res.text() : (await res.arrayBuffer(), '');
    ok = status === p.expect && (!p.body || p.body(text));
    if (p.body && status === p.expect && !p.body(text)) note = ' (body lacks "Disallow: /")';
  } catch (err) {
    note = ` (request failed: ${err && err.message ? err.message : err})`;
  }
  const hasNoindex = /noindex/i.test(tag);
  if (!hasNoindex) noindexMissing++;
  // A "let in" is a no-password probe (P1-P4) that did not get its expected answer: 401 for the
  // pages, and for the crawler's robots.txt 200 with "Disallow: /" (the real robots.txt, or an error, is not a stop).
  if (p.counts && !ok) letIn++;
  if (!ok || !hasNoindex) failed++;
  console.log(`${ok && hasNoindex ? 'PASS' : 'FAIL'} ${p.id} ${p.label}: status ${status || 'none'}, X-Robots-Tag: ${tag || '(none)'}${hasNoindex ? '' : ' [no noindex]'}${note}`);
}

const pct = Math.round((letIn / 4) * 100);
console.log(`let in without password: ${letIn}/4 (${pct}%)`);
if (noindexMissing) console.log(`responses without noindex: ${noindexMissing}`);
if (failed || letIn) {
  console.error('Preview lock check FAILED. If the lock is off, the PREVIEW_PASSWORD secret was probably never set on the Cloudflare Pages Preview environment.');
  process.exit(1);
}
console.log('Preview lock check passed.');
