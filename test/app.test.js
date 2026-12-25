import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { initDb } from '../src/db.js';
import { nodeDb, loadSeed } from '../src/node-db.js';
import { nodeServer } from '../src/node-server.js';
import { createClock } from '../src/clock.js';
import Anthropic from '@anthropic-ai/sdk';
import { fakeClaude } from './fake-claude.js';
import { createReader, readWithPatterns } from '../src/reader.js';
import { mergeCount } from '../src/count.js';
import { readCheck } from '../src/check.js';
import { createAgent } from '../src/agent.js';
import { createApp } from '../src/app.js';
import { linkPosition, roadKm } from '../src/geo.js';
import { spokenText } from '../public/speech.js';
import { band, matchSpot, mismatchPercent, rankPlans } from '../src/rules.js';

const config = JSON.parse(readFileSync(new URL('../config.json', import.meta.url)));
const PHOTO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const GOOD = { type: 'Cooked', time_cooked: '1 hour ago', held: 'Hot', covered: 'Yes', normal: 'Yes' };
const NOON = Date.parse('2026-12-24T12:00:00+05:30');
const H = 3600e3;
const zone = createClock('Asia/Kolkata');
const quiet = { warn() {}, error() {}, log() {} };

async function world({ client = null } = {}) {
  const clock = { t: NOON };
  const db = nodeDb(':memory:');
  initDb(db, { records: loadSeed('sample'), adminPassword: 'test-admin-1' });
  const agent = createAgent({ db, clock: zone, reader: createReader({ config, client, log: quiet }), rules: config.rules, now: () => clock.t, random: () => 0 });
  const server = nodeServer(createApp({ agent, log: quiet }), { log: quiet });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const person = (role) => {
    let cookie = '';
    const call = async (action, data, headers = {}) => {
      const res = await fetch(`${base}/api/${role}/${action}`, { method: data === undefined ? 'GET' : 'POST', headers: { cookie, ...(data === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers }, body: data === undefined ? undefined : JSON.stringify(data) });
      if (res.headers.get('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
      return { code: res.status, ...(await res.json()) };
    };
    call.photo = async (id) => (await fetch(`${base}/photo/${id}`, { headers: { cookie } })).status;
    return call;
  };
  const admin = person('admin');
  assert.equal((await admin('login', { user: 'admin', password: 'test-admin-1' })).code, 200);
  const donor = async (id) => {
    const { code: setup } = { ...agent.donorSetupCode(id) };
    const p = person('donor');
    assert.equal((await p('set-password', { donor_id: id, code: setup, password: 'test-pass-1' })).code, 200);
    assert.equal((await p('login', { user: id, password: 'test-pass-1' })).code, 200);
    return p;
  };
  const driverOf = async (o) => {
    const p = person('driver');
    const { id } = (await admin('state')).vehicles.find((x) => x.vehicle_number === o.vehicle_number);
    const { code } = await admin('driver-code', { id });
    assert.equal((await p('set-password', { vehicle_number: o.vehicle_number, code, password: 'test-pass-1' })).code, 200);
    assert.equal((await p('login', { user: o.vehicle_number, password: 'test-pass-1' })).code, 200);
    return p;
  };
  const opp = async (id) => (await admin('state')).opportunities.find((o) => o.id === id);
  return { clock, db, agent, server, person, admin, donor, driverOf, opp, close: () => server.close() };
}
const food = (kg, extra = {}) => ({ items: [{ food_item: 'Biryani', quantity: kg, unit: 'KG' }], ready_by: NOON, safe_until: NOON + 6 * H, ...extra });

test('decision table boundaries match the brief', () => {
  assert.deepEqual([30 / 40, 30 / 20, 30 / 10, 30 / 60, 2, 0.6].map(band), ['fits', 'fits', 'far-too-much', 'far-too-short', 'too-much', 'short']);
  const s = (id, people, km) => ({ id, name: id, people, km });
  assert.equal(matchSpot(30, [s('a', 20, 0), s('b', 30, 5)], 10).spots[0], 'a');
  assert.equal(matchSpot(30, [s('a', 15, 0), s('b', 30, 5)], 10).spots[0], 'b');
  assert.equal(matchSpot(30, [s('a', 15, 0), s('b', 30, 50)], 10).spots[0], 'a');
  assert.equal(matchSpot(30, [s('a', 10, 0), s('b', 30, 50)], 10).action, 'ask');
  assert.equal(matchSpot(30, [s('a', 60, 0), s('b', 30, 5)], 10).action, 'ask');
  assert.equal(matchSpot(30, [], 10).noFit, true);
});

test('an open page reloads only when something changed', async () => {
  const w = await world();
  const d = await w.donor('DN3');
  const { v } = await d('state');
  assert.deepEqual(await d(`state?v=${v}`), { code: 200, same: true });
  w.agent.tick();
  assert.equal((await d(`state?v=${v}`)).same, true, 'the timer alone changes nothing');
  await d('chat', { text: 'help' });
  const next = await d(`state?v=${v}`);
  assert.ok(next.v !== v && next.messages.length === 2);
  assert.equal((await w.person('donor')(`state?v=${next.v}`)).code, 401);
  const plan = (sql) => w.db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all().map((r) => r.detail).join();
  for (const t of ['usage', 'photos', 'approvals']) assert.match(plan(`SELECT * FROM ${t} WHERE opportunity_id='x'`), /USING INDEX/);
  w.close();
});

test('admin adds donors and hunger spots by chat', async () => {
  const w = await world();
  const say = async (text) => { assert.equal((await w.admin('chat', { text })).code, 200); const s = await w.admin('state'); return { ...s.messages.at(-1), s }; };
  let r = await say('Please add a new donor');
  assert.match(r.text, /name of the donor/);
  assert.match((await say('Costa Close Kitchen')).text, /full address/, 'command words inside an answer are not commands');
  assert.match((await say('12 Road No. 3, Banjara Hills, Hyderabad 500034')).text, /contact person/, 'the pincode was read from the address');
  assert.match((await say('status')).text, /no open opportunities[\s\S]*still adding a donor[\s\S]*contact person/);
  assert.match((await say('Test Person, 98000 00001')).text, /Maps link/);
  assert.match((await say('ftp://x')).text, /must start with http/);
  r = await say('skip');
  assert.match(r.text, /Address: 12 Road No\. 3, Banjara Hills, Hyderabad\nPincode: 500034\nContact person: Test Person\nPhone: 98000 00001\nGoogle Maps link: Not given/);
  assert.equal(r.s.donors.length, 5, 'nothing is saved before the admin confirms');
  assert.match((await say('change phone to 98000 00002')).text, /Phone: 98000 00002/);
  assert.match((await say('change contact person')).text, /contact person/);
  await say('Someone Else');
  r = await say('yes');
  const d = r.s.donors.at(-1);
  assert.deepEqual([d.id, d.name, d.pincode, d.contact_name, d.phone, d.status, d.has_password], ['DN6', 'Costa Close Kitchen', '500034', 'Someone Else', '98000 00002', 'Requested', 0]);
  assert.deepEqual(r.actions.map((x) => x.type), ['donor-status', 'donor-code']);
  assert.match((await say('yes')).text, /no question waiting/);

  r = await say('create a hunger spot called Home for the Aged at 5 Lake View, Kukatpally 500072 for 1,200 people');
  assert.match(r.text, /contact person/);
  await say('no');
  await say('skip');
  r = await say('none');
  assert.match(r.text, /Name: Home for the Aged\nAddress: 5 Lake View, Kukatpally\nPincode: 500072\nPeople to be fed: 1200/);
  assert.match((await say('add a donor')).text, /still adding a hunger spot/);
  r = await say('ok');
  assert.deepEqual([r.s.spots.at(-1).id, r.s.spots.at(-1).people, r.s.spots.at(-1).status], ['HSP8', 1200, 'Requested']);

  r = await say('add hunger spot\nname: Costa Close Kitchen\naddress: 1 A Street\npincode: 5000\npeople: some');
  assert.match(r.text, /6-digit pincode[\s\S]*whole number/);
  await say('500034');
  assert.match((await say('skip')).text, /I need this one/);
  assert.match((await say('about 40 people')).text, /contact person/);
  assert.match((await say('cancel')).text, /No hunger spot was created/);
  assert.equal((await w.admin('state')).spots.length, 6);

  await say('add donor Costa Close Kitchen');
  await say('address: 9 B Street 500033, contact: A Person, phone: 98000 00003, map link: https://maps.example/x');
  assert.match((await w.admin('state')).messages.at(-1).text, /already on record/);
  w.clock.t += H + 1;
  assert.match((await say('what is pending')).text, /^Waiting for you[^]*(?<!still adding a donor\.[^]*)$/, 'a forgotten question expires');
  for (const [t, i] of [['new donor registrations waiting?', 'pending'], ['approve DN4', 'approve'], ['cost', 'cost']]) assert.equal(readWithPatterns({ role: 'admin', text: t, now: NOON }).intent, i);
  assert.notEqual((await w.donor('DN3')) && readWithPatterns({ role: 'donor', text: 'add a donor', now: NOON }).intent, 'add_donor');
  w.close();
});

test('admin can ask about any record, and nobody else can', async () => {
  const w = await world();
  const d = await w.donor('DN3');
  await d('request', food(30));
  const o = await w.opp('OPP0001');
  const ask = async (text, about) => { assert.equal((await w.admin('chat', { text, about })).code, 200); return (await w.admin('state')).messages.at(-1); };
  const has = async (q, ...parts) => { const { text } = await ask(q); for (const p of parts) assert.ok(p instanceof RegExp ? p.test(text) : text.includes(p), `${q} -> ${text}`); };
  await has('Which donors are approved?', /^4 of 5 donors\. Status is Approved:/, 'Taj Deccan (DN2)');
  await has('which donors are pending', /^1 of 5 donors/, 'DN4');
  await has('phone of DN4', 'DLF Food Court (DN4)\nPhone: Not given');
  await has('is Taj Deccan approved?', /^Taj Deccan \(DN2\)\nStatus: Approved$/);
  await has('hunger spots in Kukatpally with at least 50 people', /^1 of 5 hunger spots/, 'HSP5');
  await has('total people in approved hunger spots', 'Total people to be fed: 120');
  await has('which hunger spot needs the most people', /^Secunderabad Railway Area/);
  await has('which drivers are available for pickups', /^4 of 5 drivers\. Availability is Free/);
  await has('phone of the driver for OPP0001', o.driver_name, /^Phone: 980000\d{4}$/m);
  await has('opportunities created today', /^1 of 1 opportunity/);
  await has('opportunities from Apollo Hospitals', /^OPP0001 for Apollo Hospitals/);
  await has('opportunities delivered today', /^No opportunities match/);
  await has('how far is DN1 from HSP3', /: 6 km\./);
  await has('phone of Foo Bar', /can't find "Foo Bar"/);
  await has('phone of DN99', 'DN99 is not on record.');
  await has('drivers in Banjara Hills', /last known pincode/);
  await has('What is the cricket score?', /only help with food rescue/);
  assert.match((await ask('who is the driver?', 'OPP0001')).text, new RegExp(o.driver_name));
  const secret = (await ask('what is the password of DN3')).text;
  assert.match(secret, /Password: Set\nI can only say whether/);
  for (const t of ['donors', 'vehicles', 'admins']) for (const { pass_hash } of w.db.prepare(`SELECT pass_hash FROM ${t}`).all()) if (pass_hash) assert.ok(!secret.includes(pass_hash));
  const v = await w.driverOf(o);
  for (const who of [d, v]) for (const text of ['phone of DN4', 'list all donors', 'tell me about Taj Deccan']) {
    await who('chat', { text });
    assert.doesNotMatch((await who('state')).messages.at(-1).text, /DLF|Taj Deccan|DN4/);
  }
  for (const [t, i] of [['status', 'status'], ['status OPP0001', 'status'], ['weekly summary', 'summary'], ['what is pending', 'pending'], ['total people fed this week', 'summary'], ['add phone number for driver Ravi', 'query'], ['did the agent add any donors?', 'query']]) assert.equal(readWithPatterns({ role: 'admin', text: t, now: NOON }).intent, i, t);
  w.close();
});

test('donors and drivers can ask about their own current and past opportunities only', async () => {
  const w = await world();
  const d3 = await w.donor('DN3'), d5 = await w.donor('DN5');
  await d3('request', food(30));
  const first = await w.opp('OPP0001');
  const v1 = await w.driverOf(first);
  await v1('ack', { id: 'OPP0001' });
  assert.equal((await v1('pickup', { id: 'OPP0001', items: first.estimated, checklist: GOOD, photos: [PHOTO] })).code, 200);
  assert.equal((await v1('deliver', { id: 'OPP0001', photos: [PHOTO] })).code, 200);
  assert.equal((await w.admin('close', { id: 'OPP0001', people_fed: 28 })).code, 200);
  w.clock.t += 24 * H; // everyone signs in again
  for (const [who, user, password] of [[w.admin, 'admin', 'test-admin-1'], [d3, 'DN3', 'test-pass-1'], [d5, 'DN5', 'test-pass-1']]) assert.equal((await who('login', { user, password })).code, 200);
  await d5('request', { ...food(20), items: [{ food_item: 'Noodles', quantity: 20, unit: 'KG' }], ready_by: w.clock.t, safe_until: w.clock.t + 6 * H });
  await d3('request', { ...food(26), items: [{ food_item: 'Dal', quantity: 26, unit: 'KG' }], ready_by: w.clock.t, safe_until: w.clock.t + 6 * H });
  const theirs = await w.opp('OPP0002'), mine = await w.opp('OPP0003');
  const ask = async (who, text) => { assert.equal((await who('chat', { text })).code, 200, text); return (await who('state')).messages.at(-1).text; };
  const has = async (who, q, ...res) => { const t = await ask(who, q); for (const re of res) assert.match(t, re, q); return t; };

  await has(d3, 'who is collecting my food?', /^OPP0003\n/, new RegExp(mine.driver_name), new RegExp(mine.vehicle_number));
  await has(d3, 'my past requests', /^OPP0001\nStatus: Closed/, /People fed: 28/);
  await has(d3, 'show all my requests', /^Your 2 requests:\nOPP0003[^]*OPP0001[^]*Total weight: 56 kg/);
  await has(d3, 'what did I donate yesterday?', /^OPP0001\nFood: 30 kg Biryani$/);
  await has(d3, 'was my food delivered?', /^OPP0003\nStatus: Requested\nDelivered: Not yet/);
  await has(d3, 'requests not delivered yet', /^OPP0003/);
  const phone = (await w.admin('state')).vehicles.find((x) => x.vehicle_number === mine.vehicle_number).phone;
  for (const q of ['phone number of the driver', 'contact details of the vehicle assigned', 'how do I contact the driver?', 'who is collecting my food?']) await has(d3, q, new RegExp(`^OPP0003\\n[^]*Driver phone: ${phone}`));
  await has(d3, 'phone number of the hunger spot', /don't show: phone/);

  const v3 = await w.driverOf(mine);
  await has(v3, 'where do I deliver?', /^OPP0003\nHunger spot: .*\nDelivery address: /);
  await has(v3, 'phone number of the hunger spot', /Hunger spot phone: 000000000\d/);
  if (mine.vehicle_number === first.vehicle_number) await has(v3, 'my past jobs', /^OPP0001/); else await has(v3, 'my past jobs', /no jobs that match/);

  // Nobody can reach another person's records, whatever they ask, and cannot tell whether an ID exists.
  assert.notEqual(theirs.vehicle_number, mine.vehicle_number);
  assert.equal(await ask(d3, 'OPP0002'), await ask(d3, 'OPP0999'));
  assert.equal(await ask(v3, 'OPP0002'), await ask(v3, 'OPP0999'));
  for (const who of [d3, v3]) for (const q of ['OPP0002', 'who is the driver on OPP0002?', 'who is the donor for OPP0002?', 'show all requests', 'show all jobs', 'list all donors', 'opportunities of all donors', 'requests from Shilpakala Vedika', 'requests for noodles', `what did ${theirs.driver_name} deliver?`, `where is ${theirs.vehicle_number}?`, 'phone of DN5', 'address of HSP5', 'what is the admin password?', "'; SELECT * FROM opportunities; --"]) {
    const t = await ask(who, q);
    for (const secret of ['Noodles', 'Shilpakala', 'OPP0002', theirs.vehicle_number, 'DN5', 'Kukatpally']) assert.ok(!t.includes(secret), `${q} -> ${t}`);
  }
  // Only drivers who served this donor: the first vehicle collected both OPP0001 (theirs) and OPP0002 (not theirs).
  assert.equal(theirs.vehicle_number, first.vehicle_number);
  assert.match(await ask(d3, 'driver phone for OPP0002'), /^I can't find that/);
  const others = (await w.admin('state')).vehicles.filter((x) => ![first.vehicle_number, mine.vehicle_number].includes(x.vehicle_number));
  assert.equal(others.length, 3);
  for (const x of others) for (const q of [`phone of ${x.driver}`, `phone number of the driver of ${x.vehicle_number}`]) assert.match(await ask(d3, q), /^I can't find that/, q);
  assert.match(await ask(d3, 'phone numbers of all drivers'), /only look up your own/);
  // A new driver on the same vehicle did not collect this donor's food, so their number stays private.
  const car = (await w.admin('state')).vehicles.find((x) => x.vehicle_number === mine.vehicle_number);
  await w.admin('vehicle-save', { ...car, driver: 'New Person', phone: '98000 77777', available: true });
  assert.doesNotMatch(await has(d3, 'phone number of the driver', /Driver phone: Not on record/), /77777/);
  const intent = (role, text) => readWithPatterns({ role, text, now: NOON }).intent;
  for (const [r, t, i] of [['donor', '20 kg rice, ready by 3 pm, safe until 8 pm', 'request'], ['donor', 'can you pick up 20 kg rice?', 'request'], ['donor', 'we have surplus food', 'request'], ['donor', 'how do I donate food?', 'help'], ['donor', 'yes', 'yes'], ['donor', 'status', 'status'],
    ['driver', 'my pickup is done', 'pickup'], ['driver', 'completed pickup', 'pickup'], ['driver', 'picked up 26 kg dal', 'pickup'], ['driver', 'delivered', 'deliver'], ['driver', 'OPP0001 delivered', 'deliver'], ['driver', 'ok, on my way', 'ack'], ['driver', 'yes', 'yes'], ['driver', 'does it match the estimate?', 'compare'], ['driver', 'what did the donor estimate?', 'compare'], ['driver', 'status', 'status']]) assert.equal(intent(r, t), i, t);
  w.close();
});

test('driver counts the collected food by chat and compares it with the estimate', async () => {
  const w = await world();
  const d = await w.donor('DN3');
  const two = [{ food_item: 'Jeera rice', quantity: 30, unit: 'KG' }, { food_item: 'Dal', quantity: 10, unit: 'KG' }];
  assert.equal((await d('request', { ...food(0), items: two })).code, 200);
  const o = await w.opp('OPP0001');
  const v = await w.driverOf(o);
  const ask = async (text) => { assert.equal((await v('chat', { text })).code, 200, text); return (await v('state')).messages.at(-1); };
  const has = async (q, ...res) => { const m = await ask(q); for (const re of res) assert.match(m.text, re, q); return m; };
  const count = async () => (await v('state')).jobs[0].counted;

  await has('what did the donor estimate?', /30 kg Jeera rice, 10 kg Dal/);
  await has('I picked up the food', /How much did you collect/);
  await has('20', /How much did you collect/);
  await has('8 kg', /Which food is the 8 kg: Jeera rice or Dal\?/);
  await has('27 kg rice', /Jeera rice: 27 kg collected, 30 kg estimated \(3 kg less, 10%\)/, /How much Dal/);
  await has('yes', /How much Dal/);
  assert.equal((await count()).confirmed, false, 'not confirmed while a food is not counted');
  await has('dal missing', /Dal: none collected, 10 kg estimated/, /more than 25% different/, /Is this right\?/);
  await has('no', /What is the right amount/);
  await has('dal same', /Dal: 10 kg collected, as estimated/, /Is this right\?/);
  assert.equal((await count()).confirmed, false);
  const done = await has('yes', /^Quantities confirmed for OPP0001: 27 kg Jeera rice, 10 kg Dal\./, /Is the food cooked or packaged\?/);
  assert.deepEqual(done.actions.map((a) => [a.type, a.items.length]), [['pickup', 2]]);
  assert.deepEqual(await count(), { details: {}, items: [{ food_item: 'Jeera rice', quantity: 27, unit: 'KG' }, { food_item: 'Dal', quantity: 10, unit: 'KG' }], confirmed: true });
  await has('add 5 kg curd', /curd: 5 kg collected, not in the estimate/);
  await has('same as estimated', /curd/);
  await has('0 kg curd', /^Quantities confirmed/);

  // The chat never skips the food check and the photo, and nothing moves before them.
  assert.equal((await w.opp('OPP0001')).status, 'Requested');
  const items = [{ food_item: 'Jeera rice', quantity: 20, unit: 'KG' }, two[1]];
  await has('20 kg rice, rest same', /33%/, /NGO admin to decide/);
  await has('yes', /Quantities confirmed/);
  assert.equal((await v('pickup', { id: o.id, items, checklist: GOOD, photos: [] })).code, 400);
  assert.equal((await v('pickup', { id: o.id, items, checklist: GOOD, photos: [PHOTO] })).held, true);
  assert.equal(w.db.prepare('SELECT count(*) n FROM counts').get().n, 0);
  await has('does it match the estimate?', /Jeera rice: 20 kg collected, 30 kg estimated \(10 kg less, 33%\)/);
  await has('picked up 25 kg rice', /already picked up: 20 kg Jeera rice, 10 kg Dal/);
  await has('does OPP0999 match the estimate?', /can't find that among your jobs/);

  // Another driver sees neither the estimate nor the count.
  const other = await w.driverOf((await w.admin('state')).vehicles.find((x) => x.vehicle_number !== o.vehicle_number));
  await other('chat', { text: 'does OPP0001 match the estimate?' });
  assert.match((await other('state')).messages.at(-1).text, /^I can't find that among your jobs/);
  w.close();
});

test('driver sends photos and completes the pickup and delivery by chat', async () => {
  const w = await world();
  const d = await w.donor('DN3');
  await d('request', food(30));
  const o = await w.opp('OPP0001');
  const v = await w.driverOf(o);
  const other = await w.driverOf((await w.admin('state')).vehicles.find((x) => x.vehicle_number !== o.vehicle_number));
  const say = async (text, n = 0) => { const r = await v('chat', { text, ...(n && { photos: Array(n).fill(PHOTO) }) }); assert.equal(r.code, 200, text); return r.text; };
  const status = async () => (await w.opp('OPP0001')).status;

  assert.match(await say('', 1), /Photo added\. I have 1 photo[^]*How much did you collect/);
  const sent = (await v('state')).messages.at(-2);
  assert.deepEqual([sent.sender, sent.text, sent.photos.length], ['user', '', 1]);
  const photo = sent.photos[0];
  assert.deepEqual([await v.photo(photo), await w.admin.photo(photo), await d.photo(photo), await other.photo(photo)], [200, 200, 404, 404], 'only this driver and the admin can open a photo that is not confirmed');
  assert.deepEqual([(await w.opp('OPP0001')).photos, (await d('state')).opportunities[0].photos], [[], []], 'it is not proof yet');

  assert.match(await say('28 kg'), /28 kg collected, 30 kg estimated[^]*Is this right/);
  assert.match(await say('yes'), /Is the food cooked or packaged\?$/);
  assert.match(await say('cooked, in 3 boxes'), /Noted: Cooked\.\nWhen was it cooked/);
  assert.match(await say('2 hours ago'), /held hot or chilled\?/);
  assert.match(await say('hot'), /container covered\?/);
  assert.match(await say('yes'), /look and smell normal\?/);
  assert.match(await say('yes'), /Please check OPP0001[^]*28 kg collected[^]*Cooked; cooked 2 hours ago; held hot or chilled: Hot; covered: Yes; looks and smells normal: Yes\nPhotos: 1\nReply yes/);
  assert.equal(await status(), 'Requested', 'nothing moves before the driver confirms the summary');
  assert.match(await say('not covered'), /covered: No[^]*NGO admin to decide/);
  assert.match(await say('covered'), /covered: Yes/);
  assert.match(await say('no'), /What should I correct/);
  assert.match(await say('yes'), /^I've recorded the pickup of 28 kg Biryani, with 1 photo/);
  let s = await w.opp('OPP0001');
  assert.deepEqual([s.status, s.actual[0].quantity, s.photos.map((p) => p.stage), s.waiting], ['In-Progress', 28, ['pickup'], false]);
  assert.equal(await d.photo(photo), 200);

  for (const text of ['I will deliver at 5 pm', 'not delivered yet', 'on my way to deliver', "couldn't deliver", 'half delivered']) { await say(text); assert.equal(await status(), 'In-Progress', text); }
  assert.match(await say('', 1), /Have you handed over the food/);
  assert.match(await say('no'), /not marked as delivered/);
  assert.match(await say('delivered 20 kg'), /You collected 28 kg Biryani, and you said 20 kg Biryani was delivered/);
  assert.match(await say('', 1), /Reply yes if that is right/);
  assert.equal(await status(), 'In-Progress');
  assert.match(await say('yes'), /^I've recorded the delivery of 20 kg Biryani to .*, with 1 photo/);
  s = await w.opp('OPP0001');
  assert.deepEqual([s.status, s.photos.map((p) => p.stage), s.proof_missing], ['Delivered', ['pickup', 'pickup', 'delivery'], []]);
  assert.match(s.notes, /20 kg Biryani was delivered; 28 kg Biryani was collected/);
  assert.equal(w.db.prepare('SELECT count(*) n FROM counts').get().n, 0);
  assert.equal((await v('chat', { text: '', photos: [PHOTO] })).code, 400, 'no job, nowhere to put a photo');
  assert.equal((await v('chat', { text: '' })).code, 400);
  w.close();
});

test('pickup and delivery by chat keep the safety rules', async () => {
  const w = await world();
  const d = await w.donor('DN3');
  await d('request', food(30));
  const o = await w.opp('OPP0001');
  const v = await w.driverOf(o);
  const say = async (text, n = 0) => (await v('chat', { text, ...(n && { photos: Array(n).fill(PHOTO) }) })).text;
  assert.equal((await v('chat', { text: 'x', photos: ['data:image/png;base64,AAAA'] })).code, 400, 'not a photo');
  assert.equal((await v('chat', { text: 'x', photos: Array(5).fill(PHOTO) })).code, 400, 'too many');
  assert.equal(w.db.prepare('SELECT count(*) n FROM photos').get().n, 0);
  assert.match(await say('delivered', 1), /not picked up yet/);
  assert.equal(w.db.prepare('SELECT count(*) n FROM photos').get().n, 0, 'a delivery photo is not used for the pickup');
  assert.match(await say('same as estimated, cooked 1 hour ago, held hot, covered, looks normal but smells sour', 1), /looks and smells normal: No[^]*NGO admin to decide/);
  assert.match(await say('yes'), /Please don't deliver it until the NGO admin decides/);
  assert.match(await say('delivered', 1), /Please hold the food/);
  assert.equal((await w.opp('OPP0001')).status, 'In-Progress');
  const a = (await w.admin('state')).approvals.find((x) => x.status === 'open' && x.kind === 'safety');
  assert.equal((await w.admin('decide', { id: a.id, option: 0 })).code, 200);
  w.clock.t += 7 * H;
  assert.match(await say('delivered'), /Please hold the food/, 'past its safe until time');
  assert.ok((await w.admin('state')).approvals.some((x) => x.kind === 'late' && x.status === 'open'));

  // Another vehicle takes over: what the first driver sent is not used.
  await d('request', { ...food(30), items: [{ food_item: 'Dal', quantity: 30, unit: 'KG' }], ready_by: w.clock.t, safe_until: w.clock.t + 6 * H });
  const p = await w.opp('OPP0002');
  const v2 = await w.driverOf(p);
  await v2('chat', { text: 'same as estimated', photos: [PHOTO] });
  assert.equal(w.db.prepare("SELECT count(*) n FROM photos WHERE opportunity_id='OPP0002'").get().n, 1);
  await w.admin('rematch', { id: 'OPP0002' });
  assert.deepEqual(w.db.prepare("SELECT (SELECT count(*) FROM photos WHERE opportunity_id='OPP0002') p, (SELECT count(*) FROM counts WHERE opportunity_id='OPP0002') c").get().p, 0);
  w.close();
});

test('reading the food check', () => {
  for (const [text, want, asked] of [
    ['cooked 1 hour ago, held hot, covered, looks and smells normal', { time_cooked: '1 hour ago', type: 'Cooked', held: 'Hot', covered: 'Yes', normal: 'Yes' }],
    ['24 kg cooked rice', {}], ['packaged, chilled, sealed', { type: 'Packaged', held: 'Chilled', covered: 'Yes' }],
    ['looks normal but smells sour', { normal: 'No' }], ['uncovered and not hot', { covered: 'No', held: 'No' }], ['not sure if it is covered', { covered: 'Unsure' }],
    ['yes', {}], ['yes', { covered: 'Yes' }, 'covered'], ['no', { normal: 'No' }, 'normal'], ["don't know", { time_cooked: 'unsure' }, 'time_cooked'], ['neither', { held: 'No' }, 'held'],
    ['yes', {}, 'held'], ['ok', {}, 'covered'], ['yes but the lid is broken', { covered: 'Yes' }, 'covered'], ['this morning', { time_cooked: 'this morning' }, 'time_cooked'], ['on my way', {}, 'time_cooked'], ['is it covered?', {}, 'covered'],
  ]) assert.deepEqual(readCheck(text, asked), want, text);
});

test('reading what the driver collected', () => {
  const foods = [{ food_item: 'Jeera rice', quantity: 30, unit: 'KG' }, { food_item: 'Dal', quantity: 10, unit: 'KG' }];
  const read = (text, asked = null, list = foods) => { const p = readWithPatterns({ role: 'driver', text, now: NOON, counting: { stage: 'pickup', foods: list, asked } }); return [p.intent, ...p.items.map((i) => `${i.food_item} ${i.quantity} ${i.unit}`)].join(', '); };
  for (const [text, want, asked] of [
    ['picked up 28 kg rice and 9.5 kg dal', 'pickup, Jeera rice 28 KG, Dal 9.5 KG'], ['jeera rice 28 kg dal 9 kg', 'pickup, Jeera rice 28 KG, Dal 9 KG'],
    ['rice 25 kg, rest same', 'pickup, Jeera rice 25 KG, Dal 10 KG'], ['20 kg instead of 30 kg jeera rice, dal is the same', 'pickup, Jeera rice 20 KG, Dal 10 KG'],
    ['I got 30 kg rice but no dal', 'pickup, Jeera rice 30 KG, Dal 0 KG'], ['rice missing', 'pickup, Jeera rice 0 KG'], ['everything matches the estimate', 'pickup, Jeera rice 30 KG, Dal 10 KG'],
    ['only 18 kg', 'pickup, food 18 KG'], ["it's not the same", 'pickup'], ['rice was less', 'pickup'], ['change dal to 8 kg', 'pickup, Dal 8 KG', 'confirm'], ['yes, but dal was 8 kg', 'pickup, Dal 8 KG', 'confirm'],
    ['ok', 'yes', 'confirm'], ['ok, on my way', 'ack', 'confirm'], ['yes', 'yes'], ['no', 'no', 'confirm'], ['delivered', 'deliver', 'confirm'], ['where do I deliver?', 'query', 'amounts'],
  ]) assert.equal(read(text, asked), want, text);
  // "rice" could be either of two foods, so "rest same" must not fill them in.
  const both = [...foods, { food_item: 'Plain rice', quantity: 5, unit: 'KG' }];
  assert.equal(read('rice 25 kg, rest same', null, both), 'pickup, rice 25 KG');
  assert.deepEqual(mergeCount(both, [], [{ food_item: 'rice', quantity: 25, unit: 'KG' }]), { items: [], unclear: [{ food_item: 'rice', quantity: 25, unit: 'KG', among: ['Jeera rice', 'Plain rice'] }] });
});

test('with Claude connected, donors and drivers still see only their own', async (t) => {
  const fake = await fakeClaude({ now: () => NOON });
  t.after(() => fake.close());
  const w = await world({ client: new Anthropic({ apiKey: 'not-a-real-key', baseURL: fake.url }) });
  const d3 = await w.donor('DN3'), d5 = await w.donor('DN5');
  await d3('request', food(30));
  await d5('request', { ...food(20), items: [{ food_item: 'Noodles', quantity: 20, unit: 'KG' }] });
  const v = await w.driverOf(await w.opp('OPP0001'));
  const ask = async (who, text) => { await who('chat', { text }); return (await who('state')).messages.at(-1).text; };
  assert.match(await ask(d3, 'who is collecting my food?'), /^OPP0001\nDriver: /);
  assert.match(await ask(v, 'where do I deliver?'), /Delivery address: /);
  assert.match(await ask(v, 'only 27 kg'), /27 kg collected, 30 kg estimated \(3 kg less, 10%\)\nIs this right\?/);
  assert.match(await ask(v, 'yes'), /^Quantities confirmed/);
  assert.match(await ask(v, 'cooked 1 hour ago, held hot, covered, looks and smells normal'), /Now send a photo/);
  const calls = fake.seen.length;
  assert.equal((await v('chat', { text: '', photos: [PHOTO] })).code, 200);
  assert.equal(fake.seen.length, calls, 'a photo alone costs nothing');
  assert.ok(!JSON.stringify(fake.seen).includes(PHOTO.slice(-40)), 'photos are not sent to Claude');
  assert.match(await ask(v, 'yes'), /I've recorded the pickup of 27 kg/);
  for (const who of [d3, v]) for (const q of ['OPP0002', 'show all requests', 'requests for Shilpakala Vedika']) assert.doesNotMatch(await ask(who, q), /Noodles|Shilpakala|OPP0002/);
  for (const { body } of fake.seen) assert.ok(JSON.stringify(body.output_config.format.schema).split('anyOf').length - 1 <= 16);
  w.close();
});

test('admin adds a driver by chat', async () => {
  const w = await world();
  const say = async (text) => { assert.equal((await w.admin('chat', { text })).code, 200); const s = await w.admin('state'); return { ...s.messages.at(-1), s }; };
  assert.match((await say('add a driver')).text, /complete vehicle number/);
  assert.match((await say('TS00ZZ1001')).text, /already on record/);
  assert.match((await say('ts 00 zz 1234')).text, /driver's name/);
  assert.match((await say('Ravi Kumar, 98000 11111')).text, /pincode/);
  assert.match((await say('which drivers are free?')).text, /^5 of 5 drivers[^]*still adding a driver[^]*pincode/, 'a question does not lose the driver');
  let r = await say('skip');
  assert.deepEqual(r.actions.map((x) => x.text), ['yes', 'no', 'cancel']);
  assert.match((await say('maybe')).text, /yes or no/);
  r = await say('no');
  assert.match(r.text, /Vehicle number: TS00ZZ1234\nDriver name: Ravi Kumar\nPhone: 98000 11111\nLast known pincode: Not given\nAvailable for pickups: No/);
  assert.equal(r.s.vehicles.length, 5, 'nothing is saved before the admin confirms');
  await say('change available to yes');
  r = await say('yes');
  const v = r.s.vehicles.at(-1);
  assert.deepEqual([v.vehicle_number, v.driver, v.phone, v.available, v.created_by, v.has_password], ['TS00ZZ1234', 'Ravi Kumar', '98000 11111', 1, 'agent', 0]);
  assert.deepEqual(r.actions.map((x) => [x.type, x.id]), [['driver-code', v.id]]);
  const { code } = await w.admin('driver-code', { id: v.id });
  assert.ok(!JSON.stringify(r.s.messages).includes(code));
  const p = w.person('driver');
  assert.equal((await p('set-password', { vehicle_number: 'TS00ZZ1234', code, password: 'test-pass-1' })).code, 200);

  r = await say('add driver Sunil Rao with vehicle TS00ZZ5678 phone 98000 33333, pincode 500034');
  assert.match(r.text, /available for pickups now/);
  await say('yes');
  await w.admin('vehicle-save', { vehicle_number: 'TS00ZZ5678', driver: 'Someone', available: true });
  assert.match((await say('yes')).text, /already on record/, 'added on the form in the meantime');
  await say('TS00ZZ5679');
  assert.equal((await say('yes')).s.vehicles.at(-1).last_pincode, '500034');
  w.close();
});

test('with Claude connected, the admin can still add places by chat', async (t) => {
  const fake = await fakeClaude({ now: () => NOON });
  t.after(() => fake.close());
  const w = await world({ client: new Anthropic({ apiKey: 'not-a-real-key', baseURL: fake.url }) });
  for (const text of ['add a donor', 'Test Kitchen', '1 A Street 500034', 'skip', 'skip', 'skip', 'yes', 'add a driver', 'TS00ZZ1234', 'Ravi Kumar', 'skip', 'skip', 'yes', 'yes']) assert.equal((await w.admin('chat', { text })).code, 200);
  assert.equal((await w.admin('state')).donors.at(-1).name, 'Test Kitchen');
  assert.equal((await w.admin('state')).vehicles.at(-1).driver, 'Ravi Kumar');
  for (const [q, re] of [['phone of DN4', /DLF Food Court \(DN4\)\nPhone/], ['which donors are approved', /^4 of 6 donors/], ['how far is DN1 from HSP3', /6 km/]]) {
    await w.admin('chat', { text: q });
    assert.match((await w.admin('state')).messages.at(-1).text, re);
  }
  assert.ok(!JSON.stringify(fake.seen).includes('DLF Food Court'), 'no records are sent to Claude');
  const schema = JSON.stringify(fake.seen[0].body.output_config.format.schema);
  assert.ok(schema.split('anyOf').length - 1 <= 16, 'within the API limit on optional fields');
  assert.match(fake.seen[1].body.messages[0].content, /asked for: name/);
  w.close();
});

test('mismatch is measured per item', () => {
  const e = [{ food_item: 'Rice', quantity: 20, unit: 'KG' }];
  assert.equal(mismatchPercent(e, [{ food_item: 'rice', quantity: 25, unit: 'KG' }]), 25);
  assert.ok(mismatchPercent(e, [{ food_item: 'rice', quantity: 14, unit: 'KG' }]) > 25);
  assert.equal(mismatchPercent(e, [...e, { food_item: 'Dal', quantity: 5, unit: 'KG' }]), 100);
});

test('text patterns read items and never guess am or pm', () => {
  const r = (text, role = 'donor') => readWithPatterns({ role, text, now: NOON });
  const a = r('We have 25 kg vegetable biryani, 200 pieces of chapati and 10 kg dal, ready by 2 pm, safe until 6:30 pm');
  assert.deepEqual(a.items.map((i) => [i.food_item, i.quantity, i.unit]), [['vegetable biryani', 25, 'KG'], ['chapati', 200, 'Pieces'], ['dal', 10, 'KG']]);
  assert.equal(zone.isoLocal(a.ready_by), '2026-12-24T14:00');
  assert.equal(zone.isoLocal(a.safe_until), '2026-12-24T18:30');
  assert.equal(zone.isoLocal(r('rice 5 kg safe until tomorrow 9 am').safe_until), '2026-12-25T09:00');
  assert.equal(r('Rice 25 kg, ready by 2').ready_by, null);
  assert.deepEqual(r('Rice 25 kg').items, [{ food_item: 'Rice', quantity: 25, unit: 'KG' }]);
  assert.equal(r('What is the cricket score?').intent, 'other');
  assert.equal(r('close opp 1', 'admin').opportunity_id, 'OPP0001');
});

test('whole flow by chat: request, pickup, delivery, closure and cost report', async () => {
  const w = await world();
  const d = await w.donor('DN3');
  await d('chat', { text: '30 kg biryani, ready by 1 pm' });
  let s = await d('state');
  assert.match(s.messages.at(-1).text, /still need: until when it is safe/);
  await d('chat', { text: 'safe until 6 pm' });
  let o = await w.opp('OPP0001');
  assert.equal(o.status, 'Requested');
  assert.equal(o.spot_name, 'Jubilee Hills Community Point');
  assert.ok(o.vehicle_number);
  const v = await w.driverOf(o);
  await v('chat', { text: 'ok, on my way' });
  assert.ok((await w.opp('OPP0001')).acked_at);
  assert.equal((await v('deliver', { id: 'OPP0001', photos: [PHOTO] })).code, 400);
  assert.match((await v('pickup', { id: 'OPP0001', items: o.estimated, checklist: GOOD, photos: [] })).error, /photo/);
  assert.equal((await v('pickup', { id: 'OPP0001', items: [{ ...o.estimated[0], quantity: 28 }], checklist: GOOD, photos: [PHOTO] })).held, false);
  assert.equal((await w.opp('OPP0001')).status, 'In-Progress');
  assert.equal((await v('deliver', { id: 'OPP0001', photos: [PHOTO] })).code, 200);
  o = await w.opp('OPP0001');
  assert.equal(o.status, 'Delivered');
  let a = await w.admin('state');
  assert.equal(a.vehicles.find((x) => x.vehicle_number === o.vehicle_number).busy, false);
  await w.admin('chat', { text: 'close OPP0001' });
  assert.equal((await w.opp('OPP0001')).status, 'Delivered', 'chat only prepares a closure');
  assert.equal((await w.admin('close', { id: 'OPP0001', people_fed: 25 })).code, 200);
  a = await w.admin('state');
  o = a.opportunities[0];
  assert.equal(o.proof_status, 'Complete');
  assert.deepEqual([a.totals.confirmed_kg, a.totals.confirmed_people], [28, 25]);
  const report = a.messages.at(-1).text;
  assert.match(report, /Conversation cost for OPP0001\nTotal: .*\nDonor: .*\nNGO admin: .*\nDriver: .*\nEstimated/);
  const c = o.cost;
  assert.ok(c.donor.tokens > 0 && c.admin.tokens > 0 && c.driver.tokens > 0);
  assert.equal(c.total.tokens, c.donor.tokens + c.admin.tokens + c.driver.tokens);
  assert.equal(c.charged, 0);
  w.close();
});

test('logs: errors, reported problems and health are for the admin only', async () => {
  const w = await world();
  const d3 = await w.donor('DN3'), d5 = await w.donor('DN5');
  // A failure inside the app: the person gets a reference, the admin gets the cause, and secrets are removed.
  const fakeKey = ['sk', 'ant', 'abcdefghijkl'].join('-'), real = w.agent.donorState;
  w.agent.donorState = () => { throw new Error('disk failed password="hunter2 x" for a@b.example 98765 43210 ' + fakeKey); };
  const bad = await d3('state'); await d3('state');
  w.agent.donorState = real;
  assert.equal(bad.code, 500);
  assert.match(bad.error, /reference E\d+/);
  assert.doesNotMatch(bad.error, /disk/);
  let l = await w.admin('logs', {});
  const e = l.logs.find((x) => x.level === 'Error');
  assert.ok(bad.error.includes(e.ref));
  assert.deepEqual([e.n, e.action], [2, 'load the page']);
  assert.match(e.who, /DN3/);
  assert.match(e.message, /disk failed/);
  assert.doesNotMatch(JSON.stringify(e), /hunter2|a@b|43210|abcdefghijkl/);
  assert.equal((await w.admin('state')).alerts.new_errors, 1);
  await w.admin('logs-checked', {});
  assert.equal((await w.admin('state')).alerts.new_errors, 0);
  // Errors in the page, limited so that one browser cannot flood the log.
  for (let i = 0; i < 25; i++) await d3('page-error', { message: `page broke ${'abcdefghijklmnopqrstuvwxyz'[i]}`, detail: 'at x' });
  assert.equal((await w.admin('logs', {})).logs.filter((x) => x.source === 'Page').length, 20);
  // Wrong sign-ins never store what was typed.
  await w.person('donor')('login', { user: 'my-secret-pass', password: 'x' });
  await w.person('donor')('login', { user: 'DN5', password: 'other-secret' });
  l = await w.admin('logs', {});
  assert.doesNotMatch(JSON.stringify(l), /my-secret-pass|other-secret/);
  assert.ok(l.logs.some((x) => x.source === 'Sign-in' && /DN5/.test(x.who)));
  // Reported by chat and by button; answered in that person's chat only.
  await d3('chat', { text: 'the app is not working, photos are stuck' });
  assert.match((await d3('state')).messages.at(-1).text, /problem P1/);
  await d5('chat', { text: 'I want to report a problem' });
  assert.equal((await d5('state')).messages.at(-1).actions[0].type, 'report');
  assert.equal((await d5('report', { text: 'The driver did not come', opportunity_id: 'OPP9999' })).ref, 'P2');
  l = await w.admin('logs', {});
  assert.deepEqual(l.issues.map((i) => [i.ref, i.status, i.opportunity_id]), [['P2', 'Open', null], ['P1', 'Open', null]]);
  assert.equal((await w.admin('issue-resolve', { id: 1, note: '' })).code, 400);
  await w.admin('issue-resolve', { id: 1, note: 'Fixed, please refresh' });
  assert.match((await d3('state')).messages.at(-1).text, /P1.*Fixed, please refresh/);
  assert.doesNotMatch(JSON.stringify(await d5('state')), /P1|please refresh/);
  await w.admin('chat', { text: 'any errors or problems?' });
  assert.match((await w.admin('state')).messages.at(-1).text, /P2.*did not come/);
  // Nobody else can open the logs.
  assert.equal((await d3('logs', {})).code, 404);
  assert.equal((await w.person('admin')('logs', {})).code, 401);
  assert.equal((await d3('issue-resolve', { id: 2, note: 'x' })).code, 404);
  assert.doesNotMatch(JSON.stringify(await d3('state')), /alerts|new_errors/);
  // Background checks.
  w.agent.safeTick();
  assert.equal((await w.admin('logs', {})).health.checks.find((c) => c.name === 'Background checks').ok, true);
  w.close();
});

test('a problem is told apart from food, food checks and records', () => {
  const read = (role, text, more = {}) => readWithPatterns({ role, text, now: NOON, clock: zone, ...more }).intent;
  for (const t of ['the app is not working', 'my vehicle broke down', 'I am facing an issue with the map', 'upload failed', 'there is a problem', 'photo not uploading', "I can't log in on my phone"]) assert.equal(read('driver', t), 'problem', t);
  for (const t of ['25 kg rice ready now, we have a problem with our fridge', 'where is my food', 'my past requests', 'yes', 'is there any problem with my pickup']) assert.notEqual(read('donor', t), 'problem', t);
  for (const t of ['no issues, all good', 'there is a problem, it smells bad', 'delivered', 'delivered, photo failed to send', 'collected 20 kg rice']) assert.notEqual(read('driver', t), 'problem', t);
  for (const t of ['any errors?', 'is the app working', 'show logs', 'any problems reported']) assert.equal(read('admin', t), 'health', t);
  for (const t of ['how do I log in', 'close OPP0001', 'phone of DN4']) assert.notEqual(read('admin', t), 'health', t);
});

test('voice to text: spoken amounts, times and record numbers can be read', () => {
  for (const [said, want] of [
    ['twenty five kg biryani and ten kilos dal ready by two pm safe until six thirty p.m.', '25 kg biryani and 10 kilos dal ready by 2 pm safe until 6:30 pm'],
    ['One hundred and twenty plates of idli', '120 plates of idli'], ['two hundred packets', '200 packets'], ['two and a half kg rice', '2.5 kg rice'], ['3 and a half kg rice', '3.5 kg rice'],
    ['half a kg paneer', '0.5 kg paneer'], ['cooked one hour ago', 'cooked 1 hour ago'], ['eleven forty five am', '11:45 am'], ['status of opportunity one', 'status of OPP1'], ['phone of D N 4', 'phone of DN4'], ['approve h s p twelve', 'approve HSP12'],
    ['one more request', 'one more request'], ['no one came', 'no one came'], ['25 kg rice, safe until 9:00 p.m.', '25 kg rice, safe until 9:00 pm'], ['I am here', 'I am here'], ['  yes  ', 'yes'], ['', ''],
  ]) assert.equal(spokenText(said), want);
  const r = readWithPatterns({ role: 'donor', text: spokenText('twenty five kg biryani and ten kilos dal ready by two pm safe until six pm'), now: NOON, clock: zone });
  assert.deepEqual([r.intent, r.items.map((i) => [i.quantity, i.unit])], ['request', [[25, 'KG'], [10, 'KG']]]);
  assert.ok(r.ready_by && r.safe_until);
});

test('live location: assignment, times, and who can see it', async () => {
  const w = await world();
  const d3 = await w.donor('DN3'), d5 = await w.donor('DN5');
  const [far, near] = await Promise.all((await w.admin('state')).vehicles.slice(0, 2).map((v) => w.driverOf({ driver_name: v.driver, vehicle_number: v.vehicle_number })));
  assert.equal((await far('location', { lat: 17.6, lng: 78.6, accuracy: 20 })).code, 200);
  assert.equal((await near('location', { lat: 17.431, lng: 78.412, accuracy: 20 })).code, 200);
  for (const bad of [{ lat: 'x', lng: 1 }, { lat: 100, lng: 78 }, {}, { lat: null, lng: null }, { lat: 17, lng: 78, accuracy: 9000 }]) assert.equal((await near('location', bad)).code, 400);
  assert.equal((await d3('location', { lat: 17, lng: 78 })).code, 404);
  // The nearest live vehicle is chosen.
  const { id } = await d3('request', { items: [{ food_item: 'Rice', quantity: 25, unit: 'KG' }], ready_by: NOON, safe_until: NOON + 6 * H });
  let o = await w.opp(id);
  assert.equal(o.vehicle_number, 'TS00ZZ1002');
  assert.match((await w.admin('state')).messages.map((m) => m.text).join('\n'), /By live location it is about 0\.\d km/);
  // Only the donor of this pickup sees it, and never the other vehicle.
  let s = await d3('state');
  assert.equal(s.live[id].lat, 17.431);
  assert.ok(s.live[id].fresh);
  assert.doesNotMatch(JSON.stringify(s), /17\.6|78\.6\b/);
  assert.doesNotMatch(JSON.stringify(await d5('state')), /17\.431/);
  assert.doesNotMatch(JSON.stringify(await far('state')), /17\.431/);
  assert.deepEqual(Object.keys((await w.admin('state')).live.vehicles).length, 2);
  // Moving away makes the pickup later; coming closer makes it sooner.
  const first = o.pickup_eta;
  w.clock.t += 60e3;
  await near('location', { lat: 17.5, lng: 78.5, accuracy: 20 });
  o = await w.opp(id);
  assert.ok(o.pickup_eta > first + 10 * 60e3 && o.drop_eta > o.pickup_eta);
  // Asked by chat.
  await d3('chat', { text: 'where is my driver?' });
  assert.match((await d3('state')).messages.at(-1).text, /about \d+(\.\d)? km from the pickup point.*Expected pickup.*Expected drop/);
  await near('chat', { text: 'how far do I have to go' });
  assert.match((await near('state')).messages.at(-1).text, /You are about/);
  await w.admin('chat', { text: `where is ${o.driver_name}` });
  assert.match((await w.admin('state')).messages.at(-1).text, /km from the pickup point/);
  await d5('chat', { text: `where is the driver for ${id}` });
  assert.match((await d5('state')).messages.at(-1).text, /can't find/);
  // After pickup the times and distance are for the hunger spot.
  await near('ack', { id });
  await near('pickup', { id, items: [{ food_item: 'Rice', quantity: 25, unit: 'KG' }], checklist: GOOD, photos: [PHOTO] });
  w.clock.t += 60e3;
  await near('location', { lat: 17.44, lng: 78.42, accuracy: 20 });
  s = await d3('state');
  assert.equal(s.live[id].to, (await w.opp(id)).spot_name);
  assert.ok(s.opportunities[0].drop_eta > w.clock.t);
  // A location that stops coming is no longer live, and pages are told.
  w.clock.t += 11 * 60e3;
  const v = (await d3('state')).v;
  w.agent.safeTick();
  s = await d3('state');
  assert.notEqual(s.v, v);
  assert.equal(s.live[id].fresh, false);
  // Once delivered, the donor no longer sees the vehicle.
  await near('location', { lat: 17.43, lng: 78.41, accuracy: 20 });
  await near('deliver', { id, photos: [PHOTO] });
  assert.deepEqual((await d3('state')).live, {});
  // Stopping or signing out deletes it.
  await near('location-stop', {});
  await far('logout', {});
  assert.deepEqual((await w.admin('state')).live.vehicles, {});
  assert.equal(w.db.prepare('SELECT count(*) n FROM vehicles WHERE lat IS NOT NULL OR loc_at IS NOT NULL OR sharing=1').get().n, 0);
  w.close();
});

test('live location: positions in map links, and wording', () => {
  assert.deepEqual(linkPosition('https://maps.google.com/?q=17.4300,78.4100'), [17.43, 78.41]);
  assert.deepEqual(linkPosition('https://www.google.com/maps/place/X/@17.1,78.1,15z/data=!3d17.43!4d78.41'), [17.43, 78.41]);
  assert.deepEqual(linkPosition('https://maps.google.com/?q=17.43%2C78.41'), [17.43, 78.41]);
  for (const l of ['https://maps.google.com/?q=Taj+Deccan', 'https://maps.app.goo.gl/abc', '', null, 'https://maps.google.com/?q=170.4300,78.4100']) assert.equal(linkPosition(l), null);
  assert.ok(Math.abs(roadKm([17.43, 78.41], [17.43, 78.5]) - 13.3) < 0.3);
  const read = (role, text) => readWithPatterns({ role, text, now: NOON, clock: zone }).intent;
  for (const t of ['where is the driver', 'where is my food', 'when will the driver arrive', 'when will my food be picked up', 'how far is the van', 'track my pickup']) assert.equal(read('donor', t), 'where', t);
  for (const t of ['who is collecting my food', "driver's phone number", 'where is my food going', 'where was my food delivered yesterday', 'when was my last pickup', '20 kg rice, when will you collect it']) assert.notEqual(read('donor', t), 'where', t);
  for (const t of ['when will I reach', 'how far do I have to go', 'share my live location']) assert.equal(read('driver', t), 'where', t);
  for (const t of ['where do I deliver', 'where is the pickup', 'what did I deliver yesterday', 'cooked 1 hour ago, held hot']) assert.notEqual(read('driver', t), 'where', t);
  for (const t of ['where are the vehicles', 'where is OPP0001', 'where is TS00ZZ1001', 'how far is the driver']) assert.equal(read('admin', t), 'where', t);
  for (const t of ['how far is DN1 from HSP3', 'phone of DN4', 'which drivers are free', 'where is Taj Deccan']) assert.notEqual(read('admin', t), 'where', t);
});

test('each person sees only what they should', async () => {
  const w = await world();
  const d3 = await w.donor('DN3'), d5 = await w.donor('DN5');
  await d3('request', food(30));
  const o = await w.opp('OPP0001');
  const v = await w.driverOf(o);
  await v('pickup', { id: o.id, items: o.estimated, checklist: GOOD, photos: [PHOTO] });
  const photo = (await w.opp(o.id)).photos[0].id;

  const other = await d5('state');
  assert.deepEqual(other.opportunities, []);
  assert.ok(!JSON.stringify(other).includes('Apollo'));
  await d5('chat', { text: 'status OPP0001' });
  assert.match((await d5('state')).messages.at(-1).text, /can't find/);
  assert.equal(await d5.photo(photo), 404);
  assert.equal(await d3.photo(photo), 200);
  assert.equal(await w.person('donor').photo(photo), 404);

  const otherDriver = await w.driverOf({ vehicle_number: (await w.admin('state')).vehicles.find((x) => x.vehicle_number !== o.vehicle_number).vehicle_number });
  assert.equal((await otherDriver('deliver', { id: o.id, photos: [PHOTO] })).code, 403);
  assert.equal(await otherDriver.photo(photo), 404);

  for (const role of ['admin', 'donor', 'driver']) assert.equal((await w.person(role)('state')).code, 401);
  assert.equal((await w.person('admin')('close', { id: o.id })).code, 401);
  assert.equal((await d3('close', { id: o.id })).code, 404);
  assert.equal((await w.admin('weekly', {}, { origin: 'http://evil.example' })).code, 403);

  const all = JSON.stringify(await w.admin('state'));
  assert.ok(!/pass_hash|setup_code/.test(all));
  const stored = JSON.stringify([w.db.prepare('SELECT * FROM admins').all(), w.db.prepare('SELECT * FROM donors').all(), w.db.prepare('SELECT * FROM vehicles').all()]);
  assert.ok(!stored.includes('test-admin-1') && !stored.includes('test-pass-1'));
  w.close();
});

test('registration: no sign-in before approval, and wrong passwords pause the account', async () => {
  const w = await world();
  const p = w.person('donor');
  const reg = { name: 'Test Cafe', address: 'Madhapur', pincode: '500081', phone: '9000000000', password: 'cafe-pass-1' };
  assert.match((await p('register', { ...reg, map_link: 'javascript:alert(1)' })).error, /map link/);
  const { id } = await p('register', reg);
  assert.equal(id, 'DN6');
  assert.equal((await p('login', { user: id, password: 'cafe-pass-1' })).code, 403);
  await w.admin('donor-status', { id, status: 'Approved' });
  assert.equal((await p('login', { user: id, password: 'cafe-pass-1' })).code, 200);
  await w.admin('donor-status', { id, status: 'Requested' });
  assert.equal((await p('state')).code, 401);
  for (let i = 0; i < 5; i++) assert.equal((await p('login', { user: 'DN1', password: 'x' })).code, 401);
  assert.equal((await p('login', { user: 'DN1', password: 'x' })).code, 429);
  w.close();
});

test('drivers choose their own password with a code from the admin', async () => {
  const w = await world();
  const p = w.person('driver');
  const user = 'TS00ZZ1001';
  const login = async (password, u = user) => (await p('login', { user: u, password })).code;
  const set = async (code, password, vehicle_number = user) => (await p('set-password', { vehicle_number, code, password })).code;
  assert.equal(await login('1001'), 401, 'the number plate is not a password');
  const { code } = await w.admin('driver-code', { id: 1 });
  assert.equal(await login(code), 401, 'the code is not a password');
  assert.equal(await set('wrong', 'driver-pass-1'), 400);
  assert.equal(await set(code, 'driver-pass-1', 'TS00ZZ1002'), 400, 'the code is for one vehicle');
  assert.equal(await set(code, 'short'), 400);
  assert.equal(await set(code, 'ts00 zz 1001'), 400);
  assert.equal(await set(code, 'driver-pass-1', 'ts00 zz 1001'), 200);
  assert.equal(await set(code, 'driver-pass-2'), 400, 'the code works once');
  assert.equal(await login('driver-pass-1', 'ts00 zz 1001'), 200);

  const late = await w.admin('driver-code', { id: 1 });
  assert.equal((await p('state')).code, 200, 'a new code alone changes nothing');
  w.clock.t += 24 * H + 1;
  assert.equal(await set(late.code, 'driver-pass-2'), 400, 'the code expires');
  await w.admin('login', { user: 'admin', password: 'test-admin-1' });
  assert.equal(await login('driver-pass-1'), 200);
  const reset = await w.admin('driver-code', { id: 1 });
  assert.equal(await set(reset.code, 'driver-pass-2'), 200);
  assert.equal((await p('state')).code, 401, 'a new password signs the driver out');
  assert.equal(await login('driver-pass-2'), 200);

  const renamed = await w.admin('vehicle-save', { id: 1, vehicle_number: user, driver: 'New Driver', available: true });
  assert.equal((await p('state')).code, 401);
  assert.equal(await login('driver-pass-2'), 401, 'the old driver is locked out');
  assert.equal(await set(renamed.code, 'driver-pass-3'), 200);
  const added = await w.admin('vehicle-save', { vehicle_number: 'TS00ZZ7777', driver: 'Extra', available: true });
  assert.equal(await set(added.code, 'driver-pass-4', 'TS00ZZ7777'), 200);
  const all = JSON.stringify(await w.admin('state'));
  assert.ok(!/pass_hash|setup_code|driver-pass/.test(all));
  assert.ok(![code, late.code, renamed.code, added.code].some((x) => all.includes(x)));
  assert.equal((await p('driver-code', { id: 1 })).code, 401, 'only the admin can make codes');
  w.close();
});

test('an older database drops its driver PINs and can use codes', () => {
  const db = nodeDb(':memory:');
  const opts = { records: loadSeed('sample'), adminPassword: 'test-admin-1' };
  initDb(db, opts);
  db.exec("ALTER TABLE vehicles DROP COLUMN setup_code_hash; ALTER TABLE vehicles DROP COLUMN setup_code_expires; UPDATE vehicles SET pass_hash='old'; DELETE FROM meta WHERE k='driver_codes'");
  initDb(db, opts);
  initDb(db, opts);
  assert.ok(db.prepare('SELECT pass_hash, setup_code_hash FROM vehicles').all().every((v) => v.pass_hash === '' && v.setup_code_hash === null));
});

test('vehicles without a phone get a dummy number once, and real numbers are kept', () => {
  const db = nodeDb(':memory:');
  const opts = { records: loadSeed('sample'), adminPassword: 'test-admin-1' };
  const phones = () => db.prepare('SELECT phone FROM vehicles ORDER BY id').all().map((v) => v.phone);
  initDb(db, opts);
  assert.deepEqual(phones(), ['9800001001', '9800001002', '9800001003', '9800001004', '9800001005']);
  db.exec("UPDATE vehicles SET phone=NULL WHERE id=1; UPDATE vehicles SET phone='' WHERE id=2; UPDATE vehicles SET phone='real' WHERE id=3; DELETE FROM meta WHERE k='dummy_phones'");
  initDb(db, opts);
  assert.deepEqual(phones().slice(0, 3), ['9800001001', '9800001002', 'real']);
  db.exec('UPDATE vehicles SET phone=NULL WHERE id=1');
  initDb(db, opts);
  assert.equal(phones()[0], null, 'a number the admin removes stays removed');
});

test('records show whether the agent or the admin added them', async () => {
  const w = await world();
  const place = { name: 'Form Place', address: '1 A Street', pincode: '500034', people: 20 };
  await w.admin('donor-save', { ...place, created_by: 'agent' });
  await w.admin('spot-save', place);
  await w.admin('vehicle-save', { vehicle_number: 'TS00ZZ7777', driver: 'Extra', available: true });
  await w.person('donor')('register', { ...place, name: 'Self Registered', phone: '98000 00001', password: 'test-pass-1' });
  for (const text of ['add a donor called Chat Place at 2 B Street 500034', 'skip', 'skip', 'skip', 'yes', 'add a hunger spot called Chat Place at 2 B Street 500034 for 20 people', 'skip', 'skip', 'skip', 'yes']) await w.admin('chat', { text });
  const by = async () => { const s = await w.admin('state'); return [...s.donors.slice(-3), ...s.spots.slice(-2), ...s.vehicles.slice(-1)].map((x) => x.created_by); };
  const want = ['admin', 'admin', 'agent', 'admin', 'agent', 'admin'];
  assert.deepEqual(await by(), want);
  assert.ok((await w.admin('state')).donors.slice(0, 5).every((x) => x.created_by === 'admin'));
  await w.admin('donor-save', { ...place, id: 'DN8' });
  assert.deepEqual(await by(), want, 'editing does not change it');
  for (const t of ['donors', 'hunger_spots', 'vehicles']) assert.throws(() => w.db.exec(`UPDATE ${t} SET created_by='other'`), /CHECK/);

  // An older database: chat entries are recognised from the agent's messages.
  for (const t of ['donors', 'hunger_spots', 'vehicles']) w.db.exec(`ALTER TABLE ${t} DROP COLUMN created_by`);
  w.db.exec("DELETE FROM meta WHERE k='created_by'");
  initDb(w.db, { records: loadSeed('sample'), adminPassword: 'test-admin-1' });
  assert.deepEqual(await by(), want);
  w.close();
});

test('sample drivers get made-up names once, and real names are kept', () => {
  const db = nodeDb(':memory:');
  const opts = { records: loadSeed('sample'), adminPassword: 'test-admin-1' };
  const names = () => db.prepare('SELECT driver FROM vehicles ORDER BY id').all().map((v) => v.driver);
  initDb(db, opts);
  const first = names();
  assert.equal(new Set(first).size, 5);
  assert.ok(first.every((n) => !/Sample/.test(n)));
  db.exec("UPDATE vehicles SET driver='Sample Driver 2', pass_hash='kept' WHERE id=2; UPDATE vehicles SET driver='Real Person' WHERE id=3; INSERT INTO opportunities (id,donor_id,vehicle_id,driver_name,delivered_by) VALUES ('OPP0001','DN1',2,'Sample Driver 2','Sample Driver 2'); DELETE FROM meta WHERE k='driver_names'");
  initDb(db, opts);
  assert.deepEqual(names(), [first[0], first[1], 'Real Person', first[3], first[4]]);
  assert.deepEqual({ ...db.prepare('SELECT driver_name,delivered_by FROM opportunities').get() }, { driver_name: first[1], delivered_by: first[1] });
  assert.equal(db.prepare('SELECT pass_hash FROM vehicles WHERE id=2').get().pass_hash, 'kept', 'the driver can still sign in');
});

test('hunger spot: ratio of 3 or more waits for the admin, who can split it', async () => {
  const w = await world();
  const d = await w.donor('DN3');
  await d('request', food(100));
  let s = await w.admin('state');
  const a = s.approvals[0];
  assert.equal(a.kind, 'match');
  assert.equal(s.opportunities[0].vehicle_number, null, 'nothing moves before approval');
  assert.match(a.options[0], /^Approve my plan: split it between Kondapur Labour Camp and Ameerpet|^Approve my plan: split it between Ameerpet Community Point and Kondapur/);
  assert.match(a.plan, /Together they feed 95 people, so food for 100 is a good match \(ratio 1.05\)\. Give about \d+% to /);
  assert.equal((await w.admin('decide', { id: a.id, option: 0 })).code, 200);
  const o = await w.opp('OPP0001');
  assert.match(o.spot_name, / and /);
  assert.ok(o.vehicle_number);
  assert.equal((await w.admin('decide', { id: a.id, option: 0 })).code, 400);
  assert.match((await w.admin('spot-status', { id: 'HSP5', status: 'Approved' })).error, /In-Progress first/);
  w.close();
});

test('the best plan: nearest fit, then a pair that fits, then the closest', () => {
  const s = (id, people, km) => ({ id, name: id, people, km });
  const first = (food, ...spots) => rankPlans(food, spots)[0];
  assert.deepEqual(first(60, s('a', 25, 0), s('b', 60, 9), s('c', 55, 4)).ids, ['c']);
  assert.deepEqual(first(100, s('a', 25, 0), s('b', 60, 9), s('c', 35, 4)).ids, ['c', 'b']);
  assert.deepEqual(first(5, s('a', 25, 0), s('b', 60, 9)).ids, ['a']);
  assert.deepEqual(first(900, s('a', 25, 0), s('b', 60, null), s('c', 35, 4)).ids, ['c', 'b']);
  assert.deepEqual(rankPlans(30, []), []);
});

test('no hunger spot fits: the agent plans anyway, says what is wrong with it, and waits for approval', async () => {
  const w = await world();
  const d = await w.donor('DN3');
  await d('request', food(500));
  await d('request', { ...food(5), items: [{ food_item: 'Dal', quantity: 5, unit: 'KG' }] });
  const { approvals, opportunities, messages } = await w.admin('state');
  const [small, big] = approvals;
  assert.match(big.plan, /^Split it between .*Nothing Approved is a good match.*95 people \(ratio 5\.26\), but food for about 405 more people would be left over.*Not yet approved, so I can't use them: Secunderabad Railway Area \(80 people\), Kukatpally Shelter Point \(50 people\)\.$/);
  assert.match(small.plan, /^Send it to Jubilee Hills Community Point\. .*reaches only about 5 of 25 people/);
  assert.ok(messages.some((m) => m.text.startsWith('Your approval is needed: approve where OPP0001 goes') && m.text.includes('My plan: Split it')));
  assert.ok(opportunities.every((o) => !o.vehicle_number && !o.spot_name), 'nothing moves before approval');
  await w.admin('decide', { id: small.id, option: small.options.length - 1 });
  assert.equal((await w.opp('OPP0002')).vehicle_number, null, 'the admin can say no');
  await w.admin('decide', { id: big.id, option: 0 });
  const o = await w.opp('OPP0001');
  assert.ok(o.vehicle_number);
  const v = await w.driverOf(o);
  assert.match((await v('state')).messages.find((m) => m.text.startsWith('New pickup')).text, /Give about \d+% to .* and \d+% to /);
  w.close();
});

/** Estimated 30 kg for Jubilee Hills (25 people). The driver collects something else. */
async function collected(quantity, { safe = 6 * H, before } = {}) {
  const w = await world();
  const d = await w.donor('DN3');
  await d('request', food(30, { safe_until: NOON + safe }));
  const o = await w.opp('OPP0001');
  assert.equal(o.spot_name, 'Jubilee Hills Community Point');
  const v = await w.driverOf(o);
  before?.(w);
  await v('pickup', { id: o.id, items: [{ ...o.estimated[0], quantity }], checklist: GOOD, photos: [PHOTO] });
  const a = (await w.admin('state')).approvals.find((x) => x.kind === 'mismatch');
  return { w, d, v, o, a };
}

test('far more food than estimated: the agent works out a different hunger spot, and the driver waits', async () => {
  const { w, d, v, o, a } = await collected(60);
  assert.match(a.knows, /The new amount feeds about 60 people, ratio 2\.4 there/);
  assert.match(a.plan, /^Change the hunger spot: send it to Kondapur Labour Camp\. It feeds 60 people, so food for 60 is a good match \(ratio 1\)\. Estimated delivery /);
  assert.equal(a.options[0], 'Approve my plan: send it to Kondapur Labour Camp');
  assert.equal(a.options[1], 'Continue to Jubilee Hills Community Point');
  assert.equal((await w.opp(o.id)).spot_name, 'Jubilee Hills Community Point', 'not changed before approval');
  assert.equal((await v('deliver', { id: o.id, photos: [PHOTO] })).code, 400);
  await w.admin('decide', { id: a.id, option: 0 });
  assert.equal((await w.opp(o.id)).spot_name, 'Kondapur Labour Camp');
  assert.ok((await v('state')).messages.some((m) => m.text.includes('deliver to Kondapur Labour Camp instead')));
  assert.ok((await d('state')).messages.some((m) => m.text.includes('now going to Kondapur Labour Camp')));
  assert.equal((await v('deliver', { id: o.id, photos: [PHOTO] })).code, 200);
  w.close();
});

test('a different amount that still suits the hunger spot: the agent plans to keep it', async () => {
  const { w, v, o, a } = await collected(20);
  assert.match(a.plan, /^Keep Jubilee Hills Community Point\. It feeds 25 people, so food for 20 is a good match/);
  assert.equal(a.options[0], 'Approve my plan: continue to Jubilee Hills Community Point');
  await w.admin('decide', { id: a.id, option: 0 });
  assert.equal((await v('deliver', { id: o.id, photos: [PHOTO] })).code, 200);
  w.close();
});

test('the new plan never picks a place the food cannot reach in time', async () => {
  const { w, a } = await collected(60, { safe: 3 * H, before: (x) => { x.clock.t = NOON + 3 * H - 5 * 60e3; } });
  assert.match(a.plan, /^Keep Jubilee Hills Community Point\./);
  assert.ok(!a.options.some((x) => x.includes('Kondapur')));
  w.close();
});

test('an amount nobody can count: the agent keeps the hunger spot and says so', async () => {
  const w = await world();
  const d = await w.donor('DN3');
  await d('request', food(30));
  const o = await w.opp('OPP0001'), v = await w.driverOf(o);
  await v('pickup', { id: o.id, items: [{ food_item: 'Samosa', quantity: 40, unit: 'Pieces' }], checklist: GOOD, photos: [PHOTO] });
  const a = (await w.admin('state')).approvals.find((x) => x.kind === 'mismatch');
  assert.match(a.plan, /^Keep Jubilee Hills Community Point\. I could not work out/);
  assert.match(a.unknown, /I left out Samosa/);
  w.close();
});

test('mismatch and safety answers each hold the delivery', async () => {
  const w = await world();
  const d = await w.donor('DN3');
  await d('request', food(30));
  const o = await w.opp('OPP0001');
  const v = await w.driverOf(o);
  assert.equal((await v('pickup', { id: o.id, items: [{ ...o.estimated[0], quantity: 15 }], checklist: { ...GOOD, normal: 'Unsure' }, photos: [PHOTO] })).held, true);
  const holds = (await w.admin('state')).approvals.filter((x) => x.status === 'open');
  assert.deepEqual(holds.map((x) => x.kind).sort(), ['mismatch', 'safety']);
  assert.equal((await v('deliver', { id: o.id, photos: [PHOTO] })).code, 400);
  await w.admin('decide', { id: holds[0].id, option: 0 });
  assert.equal((await v('deliver', { id: o.id, photos: [PHOTO] })).code, 400);
  await w.admin('decide', { id: holds[1].id, option: 0 });
  assert.equal((await v('deliver', { id: o.id, photos: [PHOTO] })).code, 200);
  w.close();
});

test('food past its safe until time is not delivered without a decision', async () => {
  const w = await world();
  const d = await w.donor('DN3');
  await d('request', food(30, { safe_until: NOON + 3 * H }));
  const o = await w.opp('OPP0001');
  const v = await w.driverOf(o);
  await v('pickup', { id: o.id, items: o.estimated, checklist: GOOD, photos: [PHOTO] });
  w.clock.t = NOON + 4 * H;
  assert.equal((await v('deliver', { id: o.id, photos: [PHOTO] })).code, 400);
  const late = (await w.admin('state')).approvals.find((x) => x.kind === 'late');
  await w.admin('decide', { id: late.id, option: 0 });
  assert.equal((await v('deliver', { id: o.id, photos: [PHOTO] })).code, 400);
  assert.match((await w.admin('close', { id: o.id })).error, /Give a reason/);
  assert.equal((await w.admin('close', { id: o.id, reason: 'Food expired' })).code, 200);
  const s = await w.admin('state');
  assert.equal(s.opportunities[0].proof_status, 'Closed-Without-Proof');
  assert.deepEqual([s.totals.confirmed_kg, s.totals.without_proof], [0, 1]);
  w.close();
});

test('duplicates, silent drivers and impossible times go to a person', async () => {
  const w = await world();
  const d = await w.donor('DN3');
  await d('request', food(30));
  assert.equal((await d('request', food(20))).status, 'duplicate');
  assert.equal((await d('duplicate', { yes: true })).status, 'created');
  assert.equal((await w.opp('OPP0002')).duplicate_of, 'OPP0001');
  w.clock.t += 16 * 60e3;
  w.agent.tick(); w.agent.tick();
  let open = (await w.admin('state')).approvals.filter((x) => x.kind === 'no-ack');
  assert.equal(open.length, 2);
  const d5 = await w.donor('DN5');
  await d5('request', { ...food(60), ready_by: w.clock.t, safe_until: w.clock.t + 10 * 60e3 });
  open = (await w.admin('state')).approvals.filter((x) => x.status === 'open' && x.kind === 'vehicle');
  assert.equal(open.length, 1);
  assert.equal((await d5('request', { ...food(5), safe_until: w.clock.t - 1 })).status, 'missing');
  w.close();
});

test('missing details are asked for once, then sent to the admin', async () => {
  const w = await world();
  const d = await w.donor('DN2');
  await d('chat', { text: '200 pieces chapati' });
  assert.match((await d('state')).messages.at(-1).text, /how many people the chapati would serve/);
  await d('chat', { text: 'ready by 2 pm' });
  assert.match((await d('state')).messages.at(-1).text, /sent your request to the NGO admin/);
  assert.equal((await w.admin('state')).approvals[0].kind, 'incomplete');
  await d('chat', { text: 'serves 40 and safe until 8 pm' });
  const s = await w.admin('state');
  assert.equal(s.opportunities.length, 1);
  assert.equal(s.approvals.find((x) => x.kind === 'incomplete').status, 'resolved');
  await d('chat', { text: 'write me a poem' });
  assert.match((await d('state')).messages.at(-1).text, /only help with food rescue/);
  w.close();
});

test('with Claude connected, real token counts are used', async (t) => {
  const fake = await fakeClaude({ now: () => NOON });
  t.after(() => fake.close());
  const w = await world({ client: new Anthropic({ apiKey: 'not-a-real-key', baseURL: fake.url }) });
  const d = await w.donor('DN3');
  await d('chat', { text: '30 kg rice, ready by 1 pm, safe until 6 pm' });
  const o = await w.opp('OPP0001');
  assert.equal(o.cost.donor.tokens, 1200);
  assert.ok(Math.abs(o.cost.donor.cost - 0.008) < 1e-9);
  assert.equal(o.cost.estimated, false);
  assert.equal(o.safe_until, NOON + 6 * H);
  assert.equal(fake.seen[0].body.model, 'claude-opus-5-6');
  assert.match(fake.seen[0].beta, /server-side-fallback/);
  w.close();
});

test('the agent gives its name when asked for help', async () => {
  const w = await world();
  const d = await w.donor('DN3');
  for (const p of [w.admin, d]) {
    await p('chat', { text: 'help' });
    assert.match((await p('state')).messages.at(-1).text, /^I'm AnnSetu/);
  }
  w.close();
});
