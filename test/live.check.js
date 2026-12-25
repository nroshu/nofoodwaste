// Read-only checks of the live site. It never signs in and changes no records. Run it with: npm run test:live
// Another address: set LIVE_URL first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const base = (process.env.LIVE_URL || 'https://nofoodwaste.nfwcomp.workers.dev').replace(/\/$/, '');
const get = (path, more) => fetch(base + path, { redirect: 'manual', signal: AbortSignal.timeout(15e3), ...more });
const lines = (s) => s.replace(/\r\n/g, '\n');

test(`live site ${base}`, { concurrency: true }, async (t) => {
  await Promise.all([
    t.test('the live pages are the same as the files in this project', async () => {
      const files = readdirSync(new URL('../public/', import.meta.url)).filter((f) => !f.startsWith('_'));
      await Promise.all(files.map(async (f) => {
        const r = await get(f === 'index.html' ? '/' : `/${f.replace(/\.html$/, '')}`);
        assert.equal(r.status, 200, f);
        assert.match(r.headers.get('content-security-policy') || '', /default-src 'none'/, f);
        const same = lines(await r.text()) === lines(readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8'));
        assert.ok(same, `${f} is different on the live site. Upload the latest version, or check what changed.`);
      }));
    }),
    t.test('records need a sign-in', async () => {
      for (const role of ['donor', 'driver', 'admin', 'try']) assert.equal((await get(`/api/${role}/state`)).status, 401, role);
    }),
    t.test('requests from other sites are refused', async () => {
      const r = await get('/api/donor/login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://example.com' }, body: '{}' });
      assert.equal(r.status, 403);
    }),
    t.test('private files are not served', async () => {
      for (const p of ['/.env', '/seed/sample.json', '/seed/private.json', '/src/agent.js', '/wrangler.jsonc', '/_headers', '/data/food-rescue.db']) assert.equal((await get(p)).status, 404, p);
    }),
    t.test('http goes to https', { skip: !base.startsWith('https:') }, async () => {
      const r = await fetch(`${base.replace('https:', 'http:')}/api/admin/state`, { redirect: 'manual', signal: AbortSignal.timeout(15e3) });
      assert.equal(r.status, 308);
      assert.match(r.headers.get('location'), /^https:/);
    }),
  ]);
});
