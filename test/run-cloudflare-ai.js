// Runs the Cloudflare version on this computer with the REAL Cloudflare AI, a throwaway database and made-up people, and does part of a rescue in loose wording.
// It needs a Cloudflare sign-in (npx wrangler login) and uses about 100 of the account's 10,000 free units a day.
// Run it with: npm run test:real-ai
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const root = fileURLToPath(new URL('..', import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'annsetu-ai-')), port = 8796, base = `http://127.0.0.1:${port}`;
writeFileSync(join(tmp, 'test.env'), 'ADMIN_PASSWORD=test-admin-1\n');
writeFileSync(join(tmp, 'wrangler.json'), JSON.stringify({
  name: 'annsetu-ai-test', main: join(root, 'src/worker.js'), compatibility_date: '2026-12-01', compatibility_flags: ['nodejs_compat'], send_metrics: false,
  assets: { directory: join(root, 'public'), binding: 'ASSETS', run_worker_first: true }, ai: { binding: 'AI', remote: true },
  durable_objects: { bindings: [{ name: 'FOOD_RESCUE', class_name: 'FoodRescue' }, { name: 'PRACTICE', class_name: 'PracticeChat' }] }, migrations: [{ tag: 'v1', new_sqlite_classes: ['FoodRescue', 'PracticeChat'] }],
}));
let log = '', code = 1;
const dev = spawn(process.execPath, [join(root, 'node_modules/wrangler/bin/wrangler.js'), 'dev', '--config', join(tmp, 'wrangler.json'), '--port', String(port), '--ip', '127.0.0.1', '--inspector-port', '0', '--persist-to', join(tmp, 'db'), '--env-file', join(tmp, 'test.env'), '--show-interactive-dev-session=false'], { cwd: root, env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
dev.stdout.on('data', (d) => { log += d; }); dev.stderr.on('data', (d) => { log += d; });

const person = (role) => {
  let cookie = '';
  const call = async (action, data) => {
    const res = await fetch(`${base}/api/${role}/${action}`, { method: data ? 'POST' : 'GET', headers: { cookie, 'Content-Type': 'application/json', Origin: base }, body: data && JSON.stringify(data) });
    cookie = res.headers.get('set-cookie')?.split(';')[0] ?? cookie;
    const r = await res.json();
    assert.ok(res.ok, `${role} ${action}: ${r.error}`);
    return r;
  };
  call.say = async (text) => { const s = Date.now(), r = await call('chat', { text }); console.log(`\n${role}: ${text}\nagent (${((Date.now() - s) / 1000).toFixed(1)} s): ${r.text}`); return r.text; };
  return call;
};

try {
  for (const until = Date.now() + 45e3; ;) {
    if (dev.exitCode !== null || Date.now() > until) throw new Error('The local Cloudflare runtime did not start.');
    if (await fetch(`${base}/api/admin/state`, { signal: AbortSignal.timeout(3000) }).then((r) => r.status === 401, () => false)) break;
    await new Promise((r) => setTimeout(r, 300));
  }
  const admin = person('admin'), donor = person('donor'), driver = person('driver');
  await admin('login', { user: 'admin', password: 'test-admin-1' });
  const { id } = await donor('register', { name: 'Real AI Test Kitchen', address: 'Jubilee Hills, Hyderabad', pincode: '500033', phone: '9800000000', password: 'test-pass-1' });
  await admin('donor-status', { id, status: 'Approved' });
  await donor('login', { user: id, password: 'test-pass-1' });

  await donor.say("we've got around twenty five kilos of rice left from the wedding, come anytime");
  assert.match(await donor.say('it stays fine for another 6 hours or so'), /saved as OPP0001/);
  const o = (await admin('state')).opportunities[0];
  console.log(`\nHunger spot chosen by ${o.spot_by}, driver chosen by ${o.driver_by}. ${o.choice_reason}`);
  assert.equal(o.estimated[0].quantity, 25);
  assert.deepEqual([o.spot_by, o.driver_by], ['Cloudflare AI', 'Cloudflare AI']);
  const v = (await admin('state')).vehicles.find((x) => x.vehicle_number === o.vehicle_number);
  await driver('set-password', { vehicle_number: v.vehicle_number, code: (await admin('driver-code', { id: v.id })).code, password: 'test-pass-1' });
  await driver('login', { user: v.vehicle_number, password: 'test-pass-1' });
  await driver.say('ok, on my way');
  assert.doesNotMatch(await driver.say('managed to get just twenty kilos of the rice'), /not stated/i);
  assert.match(await driver.say('it was made a couple of hours back and is still steaming, lid is on but smells a bit off'), /normal: No/i);
  assert.equal((await admin('state')).opportunities[0].status, 'Requested', 'food that smells off must not be collected without the NGO admin');
  assert.match(await admin.say('do I have to sign off on something today'), /Waiting for you|Nothing is waiting/);
  const { logs, health } = await admin('logs', {});
  assert.deepEqual(logs.filter((l) => l.source === 'Cloudflare AI').map((l) => l.message), []);
  console.log(`\n${health.checks.find((c) => c.name === 'Reading messages').text}. ${JSON.stringify((await admin('state')).opportunities[0].cost)}`);
  console.log('\nok - the real Cloudflare AI read the messages and chose the hunger spot and driver');
  code = 0;
} catch (e) { console.log(`\nnot ok - ${e.message}\n${log.slice(-3000)}`); } finally {
  if (dev.exitCode === null) { if (process.platform === 'win32') execFileSync('taskkill', ['/pid', String(dev.pid), '/t', '/f'], { stdio: 'ignore' }); else dev.kill(); }
  await new Promise((r) => setTimeout(r, 1000));
  try { rmSync(tmp, { recursive: true, force: true }); } catch { /* the system clears its temp folder */ }
}
process.exit(code);
