// The reports for the NGO team, donors and food safety regulators. Everything is made up and lives in memory.
// Run it with: npm run test:report
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { initDb } from '../src/db.js';
import { nodeDb, loadSeed } from '../src/node-db.js';
import { createClock } from '../src/clock.js';
import { createReader } from '../src/reader.js';
import { createAgent } from '../src/agent.js';
import { createApp } from '../src/app.js';
import { periodOf, periodIn } from '../src/report.js';

const config = JSON.parse(readFileSync(new URL('../config.json', import.meta.url)));
const PHOTO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const GOOD = { type: 'Cooked', time_cooked: '1 hour ago', held: 'Hot', covered: 'Yes', normal: 'Yes' };
const H = 3600e3, ist = (t) => Date.parse(`${t}+05:30`);
const quiet = { warn() {}, error() {}, log() {} };

function site(at) {
  const c = { t: ist(at) }, db = nodeDb(':memory:'), clock = createClock('Asia/Kolkata');
  initDb(db, { records: loadSeed('sample'), adminPassword: 'test-admin-1' });
  const agent = createAgent({ db, clock, reader: createReader({ config, client: null, log: quiet }), rules: config.rules, now: () => c.t, random: () => 0 });
  const kg = (food_item, quantity) => ({ food_item, quantity, unit: 'KG' });
  /** One rescue at the given time. */
  const rescue = (when, donor, items, { people, check = GOOD, reason, stopAfter } = {}) => {
    c.t = ist(when);
    const r = agent.submitRequest(donor, { items, ready_by: c.t, safe_until: c.t + 8 * H }, { confirmedNew: true });
    const vehicle = () => db.prepare('SELECT vehicle_id v FROM opportunities WHERE id=?').get(r.id).v;
    if (stopAfter === 'request') return r.id;
    c.t += H;
    agent.pickup(vehicle(), { id: r.id, items, checklist: check, photos: [PHOTO] });
    if (stopAfter === 'pickup') return r.id;
    c.t += H / 2;
    agent.deliver(vehicle(), { id: r.id, photos: [PHOTO] });
    if (people !== undefined || reason) agent.close(r.id, { people_fed: people, reason });
    return r.id;
  };
  return { c, db, agent, kg, rescue, report: agent.reportFor };
}

test('periods: days, Monday weeks, months and years, in the NGO\'s time zone', () => {
  const days = (p, d) => { const x = periodOf(p, d); return [x.start, x.end - 1].map((t) => new Date(t).toISOString().slice(0, 10)); };
  assert.deepEqual(days('day', '2026-12-25'), ['2026-12-25', '2026-12-25']);
  assert.deepEqual(days('week', '2026-12-27'), ['2026-12-21', '2026-12-27']);
  assert.deepEqual(days('week', '2027-01-01'), ['2026-12-28', '2027-01-03']);
  assert.deepEqual(days('month', '2028-02-10'), ['2028-02-01', '2028-02-29']);
  assert.deepEqual(days('year', '2026-06-01'), ['2026-01-01', '2026-12-31']);
  for (const [p, d] of [['decade', '2026-01-01'], ['day', '2026-02-30'], ['day', "1' OR 1=1"], ['day', '']]) assert.equal(periodOf(p, d), null);
});

test('team report: donors, people fed and deliveries add up, and only for the period', () => {
  const { report, rescue, kg, c } = site('2026-12-14T10:00:00');
  rescue('2026-12-16T10:00:00', 'DN3', [kg('Rice', 20)], { people: 18 });
  rescue('2026-12-21T10:00:00', 'DN3', [kg('Rice', 25), { food_item: 'Chapati', quantity: 40, unit: 'Pieces', servings: 5 }], { people: 28 });
  rescue('2026-12-22T10:00:00', 'DN2', [kg('Dal', 30)], { people: 33 });
  rescue('2026-12-23T10:00:00', 'DN3', [kg('rice', 24)]);
  rescue('2026-12-24T10:00:00', 'DN5', [kg('Poha', 22)], { stopAfter: 'request' });
  c.t = ist('2026-12-25T12:00:00');
  const w = report();
  assert.equal(w.label, '21 Dec 2026 to 27 Dec 2026');
  assert.equal(w.ongoing, true);
  assert.equal(w.next_date, null);
  const t = w.totals;
  assert.deepEqual([t.deliveries, t.kg, t.people, t.requests, t.donors, t.unchecked, t.on_time, t.minutes], [3, 79, 61, 4, 2, 1, 100, 30]);
  assert.deepEqual(t.other, ['40 pieces Chapati']);
  assert.deepEqual(w.previous, { label: '14 Dec 2026 to 20 Dec 2026', deliveries: 1, kg: 20, people: 18 });
  assert.deepEqual(w.donors.map((d) => [d.name, d.requests, d.deliveries, d.kg, d.people]), [['Apollo Hospitals', 2, 2, 49, 28], ['Taj Deccan', 1, 1, 30, 33], ['Shilpakala Vedika', 1, 0, 0, 0]]);
  assert.deepEqual(w.foods.map((f) => [f.name.toLowerCase(), f.amount, f.unit, f.deliveries]), [['rice', 49, 'kg', 2], ['dal', 30, 'kg', 1], ['chapati', 40, 'pieces', 1]]);
  assert.deepEqual(w.trend.map((x) => x.kg), [25, 30, 24, 0, 0, 0, 0]);
  assert.deepEqual(w.trend.map((x) => x.future), [false, false, false, false, false, true, true]);
  for (const list of [w.trend, w.donors, w.spots, w.drivers]) for (const k of ['kg', 'people', 'deliveries']) assert.equal(list.reduce((s, x) => s + x[k], 0), t[k], k);
  const month = report({ period: 'month' }), year = report({ period: 'year' }), day = report({ period: 'day', date: '2026-12-22' });
  assert.deepEqual([month.totals.kg, month.trend.length, year.totals.kg, year.trend.length, year.trend[11].kg], [99, 31, 99, 12, 99]);
  assert.deepEqual([day.totals.kg, day.trend.length, day.next_date], [30, 0, '2026-12-23']);
});

test('a delivery just after midnight counts on the new day', () => {
  const { report, rescue, kg, c } = site('2026-12-30T10:00:00');
  rescue('2026-12-31T22:45:00', 'DN3', [kg('Rice', 25)], { people: 25 }); // delivered 00:15 on 1 January
  c.t = ist('2027-01-02T12:00:00');
  assert.equal(report({ period: 'year', date: '2026-12-31' }).totals.deliveries, 0);
  assert.equal(report({ period: 'day', date: '2027-01-01' }).totals.kg, 25);
  assert.equal(report({ period: 'year', date: '2026-12-31' }).totals.requests, 1);
});

test('closed without proof is left out of the team report, but the regulator still sees it', () => {
  const { report, rescue, kg, db, agent, c } = site('2026-12-25T08:00:00');
  const id = rescue('2026-12-25T08:00:00', 'DN3', [kg('Rice', 25)]);
  db.prepare("DELETE FROM photos WHERE opportunity_id=? AND stage='delivery'").run(id);
  agent.close(id, { reason: 'Photo lost' });
  c.t += H;
  assert.deepEqual([report().totals.deliveries, report().totals.without_proof], [0, 1]);
  const [x] = report({ audience: 'regulator' }).safety.list;
  assert.deepEqual([x.id, x.no_proof, x.outcome], [id, true, 'Delivered in time']);
});

test('donor report: one donor sees only their own, and the shared version names nobody', () => {
  const { report, rescue, kg, c } = site('2026-12-21T08:00:00');
  const mine = rescue('2026-12-21T10:00:00', 'DN3', [kg('Rice', 25)], { people: 24 });
  rescue('2026-12-22T10:00:00', 'DN2', [kg('Secret Dal', 30)], { people: 33 });
  c.t = ist('2026-12-25T12:00:00');
  const one = report({ audience: 'donor', donor_id: 'DN3' });
  assert.deepEqual([one.totals.kg, one.totals.people, one.totals.requests, one.trend.reduce((s, x) => s + x.kg, 0)], [25, 24, 1, 25]);
  assert.deepEqual(one.rescues.map((r) => [r.id, r.food, r.people]), [[mine, '25 kg Rice', 24]]);
  assert.doesNotMatch(JSON.stringify(one), /Taj Deccan|Secret Dal|DN2/);
  const all = report({ audience: 'donor' });
  assert.equal(all.totals.kg, 55);
  assert.doesNotMatch(JSON.stringify(all), /Taj Deccan|Apollo|DN\d/);
  for (const r of [one, all]) { assert.equal(r.donors, undefined); assert.equal(r.drivers, undefined); assert.doesNotMatch(JSON.stringify(r), /98000\d{5}/); }
});

test('regulator report: every collection, the food check, and what a person decided', () => {
  const { report, rescue, kg, db, agent, c } = site('2026-12-21T08:00:00');
  rescue('2026-12-21T10:00:00', 'DN3', [kg('Rice', 25)], { people: 24 });
  const bad = rescue('2026-12-22T10:00:00', 'DN2', [kg('Dal', 30)], { check: { ...GOOD, covered: 'No' }, stopAfter: 'pickup' });
  const a = db.prepare("SELECT id FROM approvals WHERE opportunity_id=? AND kind='safety'").get(bad);
  agent.decide(a.id, { option: 1, note: 'Flies on the food' });
  c.t = ist('2026-12-25T12:00:00');
  const r = report({ audience: 'regulator' }), [ok, stopped] = r.safety.list;
  assert.deepEqual(r.safety.totals, { collections: 2, kg: 55, checked: 2, concerns: 1, stopped: 1, in_time: 1, late: 0, decided: 1 });
  assert.deepEqual([ok.donor, ok.food, ok.outcome, ok.bad], ['Apollo Hospitals', '25 kg Rice', 'Delivered in time', []]);
  assert.deepEqual([stopped.outcome, stopped.bad, stopped.decisions], ['Stopped, not delivered', ['container covered'], ["Food check: Don't deliver this food (Flies on the food)"]]);
  assert.match(ok.place, /\d{6}/);
  assert.match(ok.area, /\d{6}/);
  assert.equal(r.totals, undefined);
});

test('reports are for the NGO admin only, and bad choices are refused', async () => {
  const { agent } = site('2026-12-25T10:00:00');
  const app = createApp({ agent, log: quiet });
  let cookie = '';
  const call = async (role, action, data) => { const res = await app(new Request(`http://localhost/api/${role}/${action}`, { method: 'POST', headers: { cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(data) })); cookie = res.headers.get('set-cookie')?.split(';')[0] ?? cookie; return { code: res.status, ...(await res.json()) }; };
  assert.equal((await call('admin', 'report', {})).code, 401);
  assert.equal((await call('admin', 'login', { user: 'admin', password: 'test-admin-1' })).code, 200);
  assert.equal((await call('admin', 'report', {})).totals.deliveries, 0);
  for (const b of [{ period: 'decade' }, { date: '2026-02-30' }, { audience: 'press' }, { audience: 'donor', donor_id: 'DN999' }, { audience: 'team', donor_id: 'DN3' }]) assert.equal((await call('admin', 'report', b)).code, 400, JSON.stringify(b));
  for (const role of ['donor', 'driver']) assert.notEqual((await call(role, 'report', { period: 'week' })).code, 200);
});

test('asking for a report in the chat', async () => {
  const { agent, rescue, kg, c } = site('2026-11-20T08:00:00');
  rescue('2026-11-20T10:00:00', 'DN3', [kg('Rice', 25)], { people: 24 });
  c.t = ist('2026-12-25T12:00:00');
  const ask = async (text) => { await agent.chat('admin', 'admin', text); return agent.adminState().messages.at(-1); };
  const last = await ask('report for last month');
  assert.match(last.text, /^Report for Nov 2026\nFood delivered: 25 kg\nPeople fed: 24\nDeliveries: 1/);
  assert.deepEqual(last.actions, [{ type: 'tab', tab: 'reports', label: 'Open reports', report: { period: 'month', date: '2026-11-30' } }]);
  assert.match((await ask('yearly report')).text, /^Report for 2026, so far/);
  assert.match((await ask("today's report")).text, /^Report for 25 Dec 2026, so far/);
  assert.match((await ask('donor wise report this month')).text, /^Report for Dec 2026, so far/);
  assert.match((await ask('weekly summary')).text, /^Weekly summary/);
  assert.equal(periodIn('show me a report', '2026-12-25'), null);
});
