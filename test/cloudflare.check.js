// Checks a running copy of the Cloudflare version from the outside. Started by run-cloudflare.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const base = process.env.BASE_URL;
const PHOTO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const GOOD = { type: 'Cooked', time_cooked: '1 hour ago', held: 'Hot', covered: 'Yes', normal: 'Yes' };
const H = 3600e3;
function person(role) {
  let cookie = '';
  const call = async (action, data) => {
    const res = await fetch(`${base}/api/${role}/${action}`, { method: data === undefined ? 'GET' : 'POST', headers: { cookie, 'Content-Type': 'application/json' }, body: data === undefined ? undefined : JSON.stringify(data) });
    if (res.headers.get('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
    return { code: res.status, ...(await res.json()) };
  };
  call.photo = (id) => fetch(`${base}/photo/${id}`, { headers: { cookie } });
  return call;
}
const admin = person('admin');
assert.equal((await admin('login', { user: 'admin', password: 'test-admin-1' })).code, 200);
async function donor(id) {
  const { code } = await admin('donor-code', { id }); // the reply's own "code" field replaces the status
  const p = person('donor');
  assert.equal((await p('set-password', { donor_id: id, code, password: 'test-pass-1' })).code, 200);
  assert.equal((await p('login', { user: id, password: 'test-pass-1' })).code, 200);
  return p;
}
const opp = async (id) => (await admin('state')).opportunities.find((o) => o.id === id);

test('Cloudflare version', { concurrency: true }, async (t) => {
  await Promise.all([
    t.test('pages load with their security headers', async () => {
      for (const p of ['/', '/try', '/try.js', '/donor-view.js', '/donor', '/admin', '/driver', '/common.js', '/speech.js', '/location.js', '/style.css']) {
        const r = await fetch(base + p);
        assert.equal(r.status, 200, p);
        assert.match(r.headers.get('content-security-policy') || '', /default-src 'none'/, p);
      }
      for (const p of ['/_headers', '/src/agent.js', '/seed/sample.json', '/.env', '/wrangler.jsonc']) assert.equal((await fetch(base + p)).status, 404, p);
    }),

    t.test('logs: a reported problem reaches the admin, and background checks run', async () => {
      const reg = await person('donor')('register', { name: 'Logs Test Hotel', address: '9 Test Street', pincode: '500001', phone: '98000 00009', password: 'test-pass-1' });
      await admin('donor-status', { id: reg.id, status: 'Approved' });
      const d = person('donor');
      assert.equal((await d('login', { user: reg.id, password: 'test-pass-1' })).code, 200);
      const { ref } = await d('report', { text: 'The page is slow today' });
      assert.ok((await admin('logs', {})).issues.some((i) => i.ref === ref && i.status === 'Open'));
      await d('page-error', { message: 'test page error', detail: 'at test' });
      assert.ok((await admin('logs', {})).logs.some((l) => l.message === 'test page error' && l.level === 'Error'));
      assert.equal((await d('logs', {})).code, 404);
      assert.equal((await person('admin')('logs', {})).code, 401);
      assert.equal((await admin('logs', {})).health.checks[0].ok, true);
    }),

    t.test('whole flow, with photos, Claude token counts and private data kept apart', async () => {
      const d = await donor('DN3');
      const other = await donor('DN5');
      await d('chat', { text: '30 kg biryani, ready now' });
      assert.match((await d('state')).messages.at(-1).text, /safe to eat/);
      const later = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' }).format(Date.now() - 60e3);
      await d('chat', { text: `safe until tomorrow ${later}`.replace(/(\d\d):(\d\d)/, (_, h, m) => `${h % 12 || 12}:${m} ${h < 12 ? 'am' : 'pm'}`) });
      const id = (await d('state')).opportunities[0].id;
      let o = await opp(id);
      assert.ok(Math.abs(o.safe_until - Date.now() - 24 * H) < 5 * 60e3, 'time read in India time');
      const vehicle = (await admin('state')).vehicles.find((v) => v.vehicle_number === o.vehicle_number);
      const { code } = await admin('driver-code', { id: vehicle.id });
      const v = person('driver');
      assert.equal((await v('login', { user: o.vehicle_number, password: o.vehicle_number.slice(-4) })).code, 401);
      assert.equal((await v('set-password', { vehicle_number: o.vehicle_number, code, password: 'test-pass-1' })).code, 200);
      assert.equal((await v('login', { user: o.vehicle_number, password: 'test-pass-1' })).code, 200);
      await v('chat', { text: 'ok, on my way' });
      const big = `data:image/jpeg;base64,${Buffer.concat([Buffer.from('ffd8ff', 'hex'), Buffer.alloc(4.5e6, 7)]).toString('base64')}`;
      assert.match((await v('chat', { text: '', photos: [big] })).text, /Photo added/);
      assert.equal((await v('pickup', { id, items: o.estimated, checklist: GOOD, photos: [] })).code, 200);
      assert.match((await v('chat', { text: '', photos: [PHOTO] })).text, /Have you handed over/);
      assert.equal((await v('deliver', { id, photos: [] })).code, 200);
      await admin('chat', { text: `status ${id}` });
      assert.equal((await admin('close', { id, people_fed: 25 })).code, 200);
      const s = await admin('state');
      o = s.opportunities.find((x) => x.id === id);
      assert.deepEqual([o.status, o.proof_status], ['Closed', 'Complete']);
      assert.deepEqual([o.cost.donor.tokens, o.cost.driver.tokens, o.cost.admin.tokens, o.cost.agent.tokens, o.cost.estimated], [2400, 1200, 1200, 1200, false]);
      assert.ok(s.messages.some((m) => m.text.startsWith(`Conversation cost for ${id}\nTotal: 6,000 tokens`)));
      const photo = await d.photo(o.photos.find((p) => p.stage === 'pickup').id);
      assert.equal(photo.status, 200);
      assert.equal((await photo.arrayBuffer()).byteLength, 4500003);
      assert.equal((await other.photo(o.photos[0].id)).status, 404);
      assert.deepEqual((await other('state')).opportunities, []);
    }),

    t.test('an unchanged page costs almost nothing', async () => {
      assert.equal((await admin('donor-status', { id: 'DN4', status: 'Approved' })).code, 200);
      const d = await donor('DN4');
      for (let i = 0; ; i++) { // the other checks run at the same time, so allow a few tries
        const { v } = await d('state');
        if ((await d(`state?v=${v}`)).same) break;
        assert.ok(i < 20);
      }
    }),

    t.test('admin adds a donor, a hunger spot and a driver, and asks about records, by chat', async () => {
      const say = async (text) => assert.equal((await admin('chat', { text })).code, 200);
      for (const x of ['add a donor', 'Chat Kitchen', '1 A Street 500034', 'skip', 'skip', 'skip', 'yes']) await say(x);
      for (const x of ['add a hunger spot', 'Chat Shelter', '2 B Street 500072', '40', 'A Person, 98000 00001', 'skip', 'yes']) await say(x);
      const s = await admin('state');
      assert.equal(s.donors.find((x) => x.name === 'Chat Kitchen').status, 'Requested');
      const spot = s.spots.find((x) => x.name === 'Chat Shelter');
      assert.deepEqual([spot.people, spot.pincode, spot.phone, spot.status], [40, '500072', '98000 00001', 'Requested']);
      assert.deepEqual([s.donors[0].created_by, s.donors.find((x) => x.name === 'Chat Kitchen').created_by, s.spots[0].created_by, spot.created_by, s.vehicles[0].created_by], ['admin', 'agent', 'admin', 'agent', 'admin']);

      await say('phone of the driver of TS00ZZ1003');
      await say('which hunger spots are approved');
      for (const x of ['add driver Ravi Kumar with vehicle TS00ZZ1234 phone 9800001234', 'skip', 'yes', 'yes']) await say(x);
      const s2 = await admin('state'), texts = s2.messages.map((m) => m.text);
      assert.deepEqual(s2.vehicles.filter((v) => v.created_by === 'agent').map((v) => [v.vehicle_number, v.driver, v.available]), [['TS00ZZ1234', 'Ravi Kumar', 1]]);
      assert.ok(texts.some((x) => x.includes('Phone: 9800001003')) && texts.some((x) => /hunger spots\. Status is Approved/.test(x)));
    }),

    t.test('a donor asks about their own requests', async () => {
      const d = person('donor');
      const { id } = await d('register', { name: 'Own Records Kitchen', address: '3 C Street', pincode: '500034', phone: '98000 00005', password: 'test-pass-1' });
      assert.equal((await admin('donor-status', { id, status: 'Approved' })).code, 200);
      assert.equal((await d('login', { user: id, password: 'test-pass-1' })).code, 200);
      const ask = async (text) => { assert.equal((await d('chat', { text })).code, 200); return (await d('state')).messages.at(-1).text; };
      assert.match(await ask('my past requests'), /^You have no food requests yet/);
      assert.match(await ask('who is the driver for OPP0001?'), /^I can't find that among your requests/);
    }),

    t.test('drivers have dummy phone numbers', async () => {
      for (const v of (await admin('state')).vehicles) assert.equal(v.phone, `980000${v.vehicle_number.slice(-4)}`);
    }),

    t.test('a failed action leaves nothing half done', async () => {
      const before = (await admin('state')).vehicles.length;
      assert.equal((await admin('vehicle-save', { vehicle_number: 'TS00ZZ1001', driver: 'X', available: true })).code, 400);
      assert.equal((await admin('close', { id: 'OPP9999' })).code, 404);
      assert.equal((await admin('state')).vehicles.length, before);
    }),

    t.test('practice chat: works without a sign-up, and stays apart from the real records', async () => {
      const visitor = () => {
        let cookie = '';
        return async (action, data) => {
          const res = await fetch(`${base}/api/try/${action}`, { method: data ? 'POST' : 'GET', headers: { cookie, 'Content-Type': 'application/json' }, body: data && JSON.stringify(data) });
          if (res.headers.get('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
          return { code: res.status, ...(await res.json()) };
        };
      };
      const a = visitor(), b = visitor();
      assert.equal((await a('state')).code, 401);
      for (const v of [a, b]) assert.equal((await v('start', {})).code, 200);
      assert.equal((await a('chat', { text: '26 kg practice rice, ready now, safe until 11:59 pm tomorrow' })).code, 200);
      assert.equal((await a('state')).opportunities[0].id, 'OPP0001');
      assert.deepEqual((await b('state')).opportunities, []);
      const real = await admin('state');
      assert.ok(!JSON.stringify(real).includes('practice rice'));
      assert.ok(!real.donors.some((d) => d.name === 'Practice Kitchen'));
      const forged = await fetch(`${base}/api/try/state`, { headers: { cookie: `fr_try=${'A'.repeat(32)}` } });
      assert.equal(forged.status, 401);
    }),

    t.test('wrong passwords pause the account', async () => {
      const p = person('donor');
      for (let i = 0; i < 5; i++) assert.equal((await p('login', { user: 'DN1', password: 'x' })).code, 401);
      assert.equal((await p('login', { user: 'DN1', password: 'x' })).code, 429);
    }),

    t.test('the minute timer raises late food by itself', { timeout: 100e3 }, async () => {
      const d = await donor('DN2');
      const r = await d('request', { items: [{ food_item: 'Rice', quantity: 30, unit: 'KG' }], ready_by: Date.now() - H, safe_until: Date.now() + 4000 });
      assert.equal(r.status, 'created');
      for (;;) {
        await new Promise((x) => setTimeout(x, 3000));
        if ((await admin('state')).approvals.some((a) => a.kind === 'late' && a.opportunity_id === r.id)) break;
      }
    }),
  ]);

  await t.test('Claude goes silent: the chat still answers, and the admin sees why', { timeout: 40e3 }, async () => {
    const start = Date.now();
    assert.equal((await admin('chat', { text: 'which drivers are free OUTAGE-TEST' })).code, 200);
    const waited = Date.now() - start;
    assert.ok(waited > 10e3 && waited < 20e3, `waited ${waited} ms`);
    const again = Date.now();
    assert.equal((await admin('chat', { text: 'which drivers are free' })).code, 200);
    assert.ok(Date.now() - again < 3000);
    assert.ok((await admin('logs', {})).logs.some((l) => l.source === 'Claude' && /did not answer in time/.test(l.message)));
  });
});
