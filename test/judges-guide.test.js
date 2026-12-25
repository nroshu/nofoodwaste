// Follows docs/judges-guide.md in the words it tells the judges to type, so the guide stays true.
// Everything is made up and lives in memory. Run it with: npm run test:guide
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
const PHOTO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const quiet = { warn() {}, error() {}, log() {} };

/** A fresh app with a signed-in admin and one approved donor, registered as steps 1 to 3 say. */
async function judge(at = '2026-12-25T14:00:00+05:30') {
  const db = nodeDb(':memory:');
  initDb(db, { records: loadSeed('sample'), adminPassword: 'test-admin-1' });
  const agent = createAgent({ db, clock: createClock('Asia/Kolkata'), reader: createReader({ config, client: null, log: quiet }), rules: config.rules, now: () => Date.parse(at) });
  const app = createApp({ agent, log: quiet });
  const person = (role) => {
    let cookie = '';
    const call = async (action, data) => {
      const res = await app(new Request(`http://localhost/api/${role}/${action}`, { method: data ? 'POST' : 'GET', headers: { cookie, 'Content-Type': 'application/json' }, body: data && JSON.stringify(data) }));
      cookie = res.headers.get('set-cookie')?.split(';')[0] ?? cookie;
      return { ok: res.ok, ...(await res.json()) };
    };
    /** Sends a chat message and returns everything the agent answered. */
    call.say = async (text, photos) => {
      const sent = await call('chat', { text, photos });
      assert.ok(sent.ok, `${role} "${text}": ${sent.error}`);
      const { messages } = await call('state');
      return messages.slice(messages.findLastIndex((m) => m.sender === 'user') + 1).map((m) => m.text).join('\n');
    };
    return call;
  };
  const admin = person('admin'), donor = person('donor'), driver = person('driver');
  assert.ok((await admin('login', { user: 'admin', password: 'test-admin-1' })).ok);
  const { id } = await donor('register', { name: 'Judge Test Kitchen', address: 'Jubilee Hills, Hyderabad', pincode: '500033', phone: '9800000000', password: 'test-pass-1' });
  assert.match((await donor('login', { user: id, password: 'test-pass-1' })).error, /waiting for the NGO admin/);
  assert.ok((await admin('donor-status', { id, status: 'Approved' })).ok);
  assert.ok((await donor('login', { user: id, password: 'test-pass-1' })).ok);
  const latest = async () => (await admin('state')).opportunities[0];
  const open = async () => (await admin('state')).approvals.filter((a) => a.status === 'open');
  /** Steps 5 and 6: a setup code for the chosen vehicle, then the driver signs in. */
  const driverSignsIn = async () => {
    const o = await latest();
    const v = (await admin('state')).vehicles.find((x) => x.vehicle_number === o.vehicle_number);
    const { code } = await admin('driver-code', { id: v.id });
    assert.ok((await driver('set-password', { vehicle_number: v.vehicle_number, code, password: 'test-pass-1' })).ok);
    assert.ok((await driver('login', { user: v.vehicle_number, password: 'test-pass-1' })).ok);
    return v;
  };
  return { admin, donor, driver, latest, open, driverSignsIn };
}

test('judges guide, main test: one rescue from start to finish', async () => {
  const { admin, donor, driver, latest, driverSignsIn } = await judge();
  assert.match(await donor.say('25 kg rice and 10 kg dal'), /I still need: when the food is ready.*until when it is safe/s);
  assert.match(await donor.say('ready now, safe until 11 pm'), /will collect your food/);
  const v = await driverSignsIn(), { id } = await latest();
  assert.match(await driver.say('accept'), /is confirmed/);
  assert.ok((await donor('state')).messages.some((m) => m.text.includes('accepted the pickup')));

  assert.ok((await driver('location', { lat: 17.44, lng: 78.42, accuracy: 10 })).ok);
  assert.match(await donor.say('where is the driver'), /km from the pickup point/);
  assert.ok((await donor.say("driver's phone number")).includes(v.phone));

  assert.match(await driver.say('collected 24 kg rice, dal same'), /1 kg less, 4%/);
  assert.match(await driver.say('cooked 1 hour ago, held hot, covered, looks and smells normal'), /^Noted: Cooked/);
  assert.match(await driver.say('', [PHOTO]), /Reply yes to confirm the pickup/);
  await driver.say('yes');
  assert.equal((await latest()).status, 'In-Progress');
  await driver.say('delivered', [PHOTO]);
  assert.equal((await latest()).status, 'Delivered');

  assert.ok((await admin('close', { id, people_fed: 30 })).ok);
  const o = await latest();
  assert.deepEqual([o.status, o.proof_status], ['Closed', 'Complete']);
  assert.ok((await admin('state')).messages.some((m) => m.text.startsWith(`Conversation cost for ${id}`)));
  assert.match(await donor.say('my past requests'), /People fed: 30/);
});

test('judges guide: a person decides hard cases', async () => {
  const { donor, latest, open } = await judge();
  await donor.say('2000 kg biryani, ready now, safe until 11 pm');
  assert.ok(!(await latest()).vehicle_number, 'nothing moves');
  assert.equal((await open()).length, 1);
});

test('judges guide: unsafe or short food is held until the admin decides', async () => {
  const { admin, donor, driver, latest, open, driverSignsIn } = await judge();
  await donor.say('20 kg roti and 6 kg curry, ready now, safe until 11 pm');
  await driverSignsIn();
  await driver.say('accept');
  assert.match(await driver.say('collected 8 kg roti, curry same'), /12 kg less, 60%/);
  await driver.say('cooked 1 hour ago, held hot, not covered, looks and smells normal');
  await driver.say('', [PHOTO]);
  assert.match(await driver.say('yes'), /please hold/);
  assert.equal((await open()).length, 2);
  await driver.say('delivered', [PHOTO]);
  assert.equal((await latest()).status, 'In-Progress', 'not delivered while held');
  for (const a of await open()) assert.ok((await admin('decide', { id: a.id, option: 0 })).ok);
  await driver.say('delivered', [PHOTO]);
  assert.equal((await latest()).status, 'Delivered');
});

test('judges guide: own data only, on topic, and problems reach the Logs tab', async () => {
  const { admin, donor } = await judge();
  await donor.say('25 kg rice and 10 kg dal, ready now, safe until 11 pm');
  assert.match(await donor.say('what is the phone number of Taj Deccan'), /can't find that among your requests/);
  assert.match(await donor.say('what is the weather'), /only help with food rescue/);
  assert.match(await donor.say('the app is not working, photos are stuck'), /as problem P1/);
  assert.equal((await admin('logs', {})).issues[0].status, 'Open');
});

test('judges guide: the admin asks about records and adds a hunger spot by chat', async () => {
  const { admin } = await judge();
  assert.match(await admin.say('which drivers are free'), /5 of 5 drivers/);
  assert.match(await admin.say('hunger spots in Jubilee Hills'), /Jubilee Hills Community Point/);
  await admin.say('add a hunger spot');
  for (const x of ['Judge Shelter', 'Madhapur, Hyderabad', '500081', '40', 'skip', 'skip', 'skip']) await admin.say(x);
  assert.match(await admin.say('yes'), /I've created Judge Shelter/);
  assert.equal((await admin('state')).spots.find((s) => s.name === 'Judge Shelter').created_by, 'agent');
});

test('judges guide: after 9 pm, "2 am" is questioned and "2 am tomorrow" is accepted', async () => {
  const { donor, latest } = await judge('2026-12-25T21:00:00+05:30');
  assert.match(await donor.say('20 kg roti and 6 kg curry, ready now, safe until 2 am'), /has not already passed/);
  await donor.say('20 kg roti and 6 kg curry, ready now, safe until 2 am tomorrow');
  assert.equal((await latest()).safe_until, Date.parse('2026-12-26T02:00:00+05:30'));
});

test('judges guide: a finished test request can be deleted before it is closed', async () => {
  const { admin, donor, driver, latest, driverSignsIn } = await judge();
  await donor.say('25 kg rice and 10 kg dal, ready now, safe until 11 pm');
  const v = await driverSignsIn(), { id } = await latest();
  await driver.say('accept');
  assert.ok((await admin('delete', { id, reason: 'judge test' })).ok);
  const s = await admin('state');
  assert.deepEqual(s.opportunities, []);
  assert.equal(s.vehicles.find((x) => x.id === v.id).busy, false);
});
