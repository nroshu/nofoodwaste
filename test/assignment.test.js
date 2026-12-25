// Which driver does the agent choose? Five simulated drivers, one donor request at a time, through the same web interface the pages use.
// Everything is made up and lives in memory. Run it with: npm run test:assignment
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { initDb } from '../src/db.js';
import { nodeDb, loadSeed } from '../src/node-db.js';
import { createClock } from '../src/clock.js';
import { createReader } from '../src/reader.js';
import { createAgent } from '../src/agent.js';
import { createApp } from '../src/app.js';

const config = JSON.parse(readFileSync(new URL('../config.json', import.meta.url)));
const MIN = 60e3, NOON = Date.parse('2026-12-24T12:00:00+05:30');
const PICKUP = [17.43, 78.41]; // the centre of 500033, where donor DN3 is
const quiet = { warn() {}, error() {}, log() {} };

async function setUp() {
  const clock = { t: NOON }, zone = createClock('Asia/Kolkata');
  const db = nodeDb(':memory:');
  initDb(db, { records: loadSeed('sample'), adminPassword: 'test-admin-1' });
  // No "random" is passed in, so the agent's own random choice is what is tested.
  const agent = createAgent({ db, clock: zone, reader: createReader({ config, client: null, log: quiet }), rules: config.rules, now: () => clock.t });
  const app = createApp({ agent, log: quiet });
  const person = (role) => {
    let cookie = '';
    return async (action, data) => {
      const res = await app(new Request(`http://localhost/api/${role}/${action}`, { method: data ? 'POST' : 'GET', headers: { cookie, 'Content-Type': 'application/json' }, body: data && JSON.stringify(data) }));
      cookie = res.headers.get('set-cookie')?.split(';')[0] ?? cookie;
      const out = await res.json();
      assert.ok(res.ok, `${role} ${action}: ${out.error}`);
      return out;
    };
  };
  const admin = person('admin'), donor = person('donor');
  await admin('login', { user: 'admin', password: 'test-admin-1' });
  await donor('set-password', { donor_id: 'DN3', code: (await admin('donor-code', { id: 'DN3' })).code, password: 'test-pass-1' });
  await donor('login', { user: 'DN3', password: 'test-pass-1' });
  const drivers = await Promise.all((await admin('state')).vehicles.map(async (v) => {
    const call = person('driver');
    await call('set-password', { vehicle_number: v.vehicle_number, code: (await admin('driver-code', { id: v.id })).code, password: 'test-pass-1' });
    await call('login', { user: v.vehicle_number, password: 'test-pass-1' });
    return { ...v, call, share: (km) => call('location', { lat: PICKUP[0] + km / (111 * 1.4), lng: PICKUP[1], accuracy: 15 }), set: (f) => admin('vehicle-save', { ...v, available: true, ...f }) };
  }));
  assert.equal(drivers.length, 5);
  /** The donor asks in the chat. Returns the opportunity the agent created. */
  const ask = async () => {
    await donor('chat', { text: '25 kg rice, ready now, safe until 8 pm' });
    return (await admin('state')).opportunities[0];
  };
  const clear = (o) => admin('delete', { id: o.id, reason: 'end of this test step' });
  return { clock, agent, admin, donor, drivers, ask, clear, name: (o) => drivers.find((d) => d.vehicle_number === o.vehicle_number)?.driver ?? 'nobody' };
}

test('live location on: the nearest driver gets the job', async (t) => {
  const w = await setUp();
  // Five rounds. Each round a different driver is the nearest, so the result cannot come from the order of the list.
  for (let round = 0; round < 5; round++) {
    w.clock.t += MIN;
    const km = w.drivers.map((_, i) => [1.5, 3, 5, 7, 9][(i + round) % 5]);
    await Promise.all(w.drivers.map((d, i) => d.share(km[i])));
    const nearest = w.drivers[km.indexOf(1.5)];
    const o = await w.ask();
    t.diagnostic(`Round ${round + 1}: ${w.drivers.map((d, i) => `${d.driver} ${km[i]} km`).join(', ')} -> agent chose ${w.name(o)}`);
    assert.equal(o.vehicle_number, nearest.vehicle_number);
    const messages = (await w.donor('state')).messages.map((m) => m.text).join('\n');
    assert.ok(messages.includes(`${o.id}: ${nearest.driver} will collect your food`), 'the donor is told who is coming');
    assert.ok((await nearest.call('state')).jobs.some((j) => j.id === o.id), 'the driver has the job');
    await w.clear(o);
  }
});

test('live location on: a nearer driver who is busy or not available is passed over', async (t) => {
  const w = await setUp();
  const [a, b, c, d, e] = w.drivers;
  await Promise.all([a.share(1.5), b.share(3), c.share(5), d.share(7), e.share(9)]);
  const first = await w.ask();
  assert.equal(first.vehicle_number, a.vehicle_number);
  await b.set({ available: false });
  w.clock.t += 3 * 60 * MIN; // past the time in which the same food counts as a duplicate
  await Promise.all([a.share(1.5), c.share(5), d.share(7), e.share(9)]);
  const second = await w.ask();
  t.diagnostic(`${a.driver} (1.5 km) is busy, ${b.driver} (3 km) is not available -> agent chose ${w.name(second)} (5 km)`);
  assert.equal(second.vehicle_number, c.vehicle_number);
});

test('live location on for one driver only: that driver is chosen over drivers whose place is not known', async (t) => {
  const w = await setUp();
  await w.drivers[3].share(4);
  const o = await w.ask();
  t.diagnostic(`Only ${w.drivers[3].driver} shares (4 km) -> agent chose ${w.name(o)}`);
  assert.equal(o.vehicle_number, w.drivers[3].vehicle_number);
});

async function randomRounds(w, allowed, rounds) {
  const tally = Object.fromEntries(w.drivers.map((d) => [d.driver, 0]));
  for (let i = 0; i < rounds; i++) {
    const o = await w.ask();
    assert.ok(allowed.some((d) => d.vehicle_number === o.vehicle_number), `chose ${w.name(o)}`);
    tally[w.name(o)]++;
    await w.clear(o);
  }
  for (const d of allowed) assert.ok(tally[d.driver] > 0, `${d.driver} was never chosen in ${rounds} rounds`);
  return Object.entries(tally).map(([k, n]) => `${k} ${n}`).join(', ');
}

test('no live location: a random available driver gets the job', async (t) => {
  const w = await setUp();
  await w.drivers[1].set({ available: false });
  // With four drivers, the chance that one is never chosen in 100 fair rounds is about 1 in a million million.
  const tally = await randomRounds(w, w.drivers.filter((_, i) => i !== 1), 100);
  t.diagnostic(`100 requests, ${w.drivers[1].driver} not available -> ${tally}`);
});

test('live location stopped or too old: it is not used, and the choice is random again', async (t) => {
  const w = await setUp();
  await w.drivers[0].share(1.5);
  await w.drivers[2].share(1.5);
  await w.drivers[2].call('location-stop', {});
  const before = await w.ask();
  assert.equal(before.vehicle_number, w.drivers[0].vehicle_number, 'while it is fresh it is used');
  await w.clear(before);
  w.clock.t += 11 * MIN;
  const tally = await randomRounds(w, w.drivers, 100);
  t.diagnostic(`100 requests, one location 11 minutes old and one stopped -> ${tally}`);
});

test('no live location, but a last known pincode: the nearest pincode is used before a random choice', async (t) => {
  const w = await setUp();
  await w.drivers[2].set({ last_pincode: '500003' });
  await w.drivers[4].set({ last_pincode: '500034' });
  const o = await w.ask();
  t.diagnostic(`${w.drivers[2].driver} last in 500003, ${w.drivers[4].driver} last in 500034, pickup in 500033 -> agent chose ${w.name(o)}`);
  assert.equal(o.vehicle_number, w.drivers[4].vehicle_number);
});

test('nobody available: the agent chooses nobody and asks the NGO admin', async (t) => {
  const w = await setUp();
  await Promise.all(w.drivers.map((d) => d.set({ available: false })));
  const o = await w.ask();
  const asked = (await w.admin('state')).approvals.find((a) => a.opportunity_id === o.id && a.status === 'open');
  t.diagnostic(`All five not available -> agent chose ${w.name(o)}, and asked: ${asked?.title}`);
  assert.equal(o.vehicle_number, null);
  assert.equal(asked.kind, 'vehicle');
});
