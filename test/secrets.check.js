// Run this before every commit: npm run check:secrets
// Looks in every file that git has or could add for passwords, keys, your name or email, and the real records in seed/private.json.
// It never prints what it found, only the file and the kind.
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { homedir, userInfo } from 'node:os';

process.chdir(new URL('..', import.meta.url).pathname.replace(/^\/(\w:)/, '$1').replaceAll('%20', ' '));
const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 1e8 });
const setting = (k) => { try { return git('config', k).trim(); } catch { return ''; } };
const json = (f) => (existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null);
const flat = (s) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

const terms = new Map(), numbers = new Set();
const add = (v, kind) => { if (v && v.length > 3) terms.set(v.toLowerCase(), kind); };
if (!setting('remote.origin.url').includes(`/${setting('user.name')}/`)) add(setting('user.name'), 'your name'); // the GitHub user name is public anyway
 add(setting('user.email'), 'your email'); add(homedir(), 'your home folder'); add(userInfo().username, 'your computer user name');
if (existsSync('.env')) for (const l of readFileSync('.env', 'utf8').split(/\r?\n/)) add(/^\w+=(.+)$/.exec(l)?.[1], 'a value from .env');
const sample = JSON.stringify(json('seed/sample.json'));
const walk = (v) => {
  if (v && typeof v === 'object') return Object.values(v).forEach(walk);
  if (typeof v === 'string' && v.length >= 5 && !sample.includes(v)) add(v, 'a private record');
  const f = flat(String(v ?? ''));
  if (/^[A-Z]{2}\d{1,2}[A-Z]{0,3}\d{4}$/.test(f) || /^\d{10,12}$/.test(f)) numbers.add(f);
};
walk(json('seed/private.json'));
const patterns = [[/sk-ant-[\w-]{8,}/, 'an Anthropic key'], [/\b[0-9a-f]{32}\b/, 'an account ID or token'], [/\bgh[pousr]_\w{20,}/, 'a GitHub token'], [/-----BEGIN [A-Z ]*PRIVATE KEY/, 'a private key'], [/[A-Z]:\\Users\\/i, 'a folder on your computer']];

const tracked = new Set(git('ls-files').split('\n').filter(Boolean));
const files = git('ls-files', '-co', '--exclude-standard').split('\n').filter(Boolean);
let hits = 0;
const hit = (f, kind) => { hits++; console.log(`FOUND ${kind} in ${f}`); };
for (const f of files) {
  if (/^(data|node_modules|\.wrangler)\/|^\.env$|private\.json|\.dev\.vars/.test(f)) hit(f, 'a private file');
  const text = (existsSync(f) ? readFileSync(f, 'utf8') : '') + (tracked.has(f) ? git('show', `:${f}`) : ''), low = text.toLowerCase(), packed = flat(text);
  for (const [x, kind] of terms) if (low.includes(x)) hit(f, kind);
  for (const x of numbers) if (packed.includes(x)) hit(f, 'a private vehicle or phone number');
  for (const [re, kind] of patterns) if (re.test(text)) hit(f, kind);
}
if (!existsSync('seed/private.json')) console.log('Note: seed/private.json is not here, so real records were not looked for.');
console.log(`${files.length} files checked, ${hits} problems found`);
process.exit(hits ? 1 : 0);
