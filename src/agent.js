// AnnSetu, the food rescue agent: every step in the brief, with the approval points enforced here on the server.
import { Buffer } from 'node:buffer';
import { randomInt } from 'node:crypto';
import { hashPassword, checkPassword, normalizeVehicle, newToken, sha256 } from './auth.js';
import { mergeCount, compareCount, UNNAMED } from './count.js';
import { CHECK, nextCheck, cleanCheck, checkText, badAnswers } from './check.js';
import { answerQuestion, answerOwnQuestion, namesRecord, namedIn } from './lookup.js';
import { createLogs } from './logs.js';
import { createReports } from './report.js';
import { readReportQuestion } from './ask-report.js';
import { placePosition, roadKm, validPosition } from './geo.js';
import { shortlist, pairUp, worthAsking } from './choose.js';
import { matchSpot, rankPlans, mismatchPercent, sameItems, totalKg, available, cleanItems, isWeight, normName } from './rules.js';

export class UserError extends Error { constructor(msg, status = 400) { super(msg); this.status = status; } }
const need = (ok, msg, status) => { if (!ok) throw new UserError(msg, status); };
const MIN = 60000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const HOLDS = ['match', 'vehicle', 'mismatch', 'safety', 'late'];
const BY = { rules: 'Fixed rules', admin: 'NGO admin' }; // who chose the hunger spot and the driver
const CHOOSING_MS = 2 * MIN; // a choice that takes longer was interrupted, so the rules make it

const str = (v, max = 200) => String(v ?? '').trim().slice(0, max);
const pin = (v) => { const p = str(v, 6); need(/^\d{6}$/.test(p), 'Enter a 6-digit pincode.'); return p; };
const link = (v) => { const s = str(v, 500); need(!s || /^https?:\/\//i.test(s), 'The map link must start with http:// or https://.'); return s || null; };
const required = (v, label, max) => { const s = str(v, max); need(s, `Enter the ${label}.`); return s; };

export function createAgent({ db, clock, reader, rules, now = () => Date.now(), random = randomInt }) {
  const one = (sql, ...a) => db.prepare(sql).get(...a);
  const all = (sql, ...a) => db.prepare(sql).all(...a);
  const quietRun = (sql, ...a) => db.prepare(sql).run(...a); // for sign-in records, which no page shows
  /** Every other change moves the version on, so an open page only reloads when there is something new. */
  const run = (sql, ...a) => { const r = quietRun(sql, ...a); quietRun("UPDATE meta SET v=v+1 WHERE k='version'"); return r; };
  const version = () => String(one("SELECT v FROM meta WHERE k='version'").v);
  let depth = 0;
  function tx(fn) {
    if (depth) return fn();
    depth++;
    try { return db.tx(fn); } finally { depth--; }
  }
  const time = clock.fmt;
  const itemText = (items) => items.map((i) => `${i.quantity} ${i.unit === 'KG' ? 'kg' : i.unit === 'G' ? 'g' : i.unit.toLowerCase()} ${i.food_item}${i.servings ? ` (${i.servings} servings)` : ''}`).join(', ');
  const audit = (who, action, detail = '') => run('INSERT INTO audit (who,action,detail,created_at) VALUES (?,?,?,?)', who, action, detail, now());

  // ---------- messages ----------
  function say(role, userId, text, { opp = null, photos = [], actions = [], sender = 'agent' } = {}) {
    run('INSERT INTO messages (role,user_id,sender,text,opportunity_id,photos,actions,created_at) VALUES (?,?,?,?,?,?,?,?)',
      role, String(userId), sender, text, opp, JSON.stringify(photos), JSON.stringify(actions), now());
  }
  const sayAdmin = (text, extra) => say('admin', 'admin', text, extra);
  function sayAll(o, { admin, donor, driver }, extra = {}) {
    if (admin) sayAdmin(admin, { opp: o.id, ...extra });
    if (donor) say('donor', o.donor_id, donor, { opp: o.id, ...extra });
    if (driver && o.vehicle_id) say('driver', o.vehicle_id, driver, { opp: o.id, ...extra });
  }

  const logs = createLogs({ one, all, quietRun, bump: () => quietRun("UPDATE meta SET v=v+1 WHERE k='version'"), now, mode: reader.mode, ai: reader.name, say, sayAdmin, need, str });

  const reports = createReports({ all, clock, now, itemText });
  function reportFor({ period, date, audience, donor_id } = {}) {
    const r = reports.report({ period: str(period, 10) || 'week', date: str(date, 10) || undefined, audience: str(audience, 12) || 'team', donor_id: str(donor_id, 10) || null });
    need(r, 'Choose who the report is for, a daily, weekly, monthly or yearly period, and a date.');
    return r;
  }

  /** Section 14: what it knows, what it doesn't, and the best options. */
  function raise(kind, { opp = null, subject = null, title, knows, unknown, plan = null, options }) {
    const r = run('INSERT INTO approvals (kind,opportunity_id,subject,title,knows,unknown,plan,options,created_at) VALUES (?,?,?,?,?,?,?,?,?)',
      kind, opp, subject, title, knows, unknown, plan, JSON.stringify(options), now());
    sayAdmin(`Your ${plan ? 'approval' : 'decision'} is needed: ${title}\nWhat I know: ${knows}${plan ? `\nMy plan: ${plan}` : ''}\nWhat I don\'t know: ${unknown}`, { opp, actions: [{ type: 'approval', id: Number(r.lastInsertRowid), label: 'Review and decide' }] });
    return Number(r.lastInsertRowid);
  }

  // ---------- lookups ----------
  const getOpp = (id) => { const o = one('SELECT * FROM opportunities WHERE id=?', id); need(o, 'That opportunity is not on record.', 404); return o; };
  const openHolds = (id) => all(`SELECT * FROM approvals WHERE opportunity_id=? AND status='open' AND kind IN (${HOLDS.map(() => '?').join(',')})`, id, ...HOLDS);
  const setOpp = (id, f) => {
    const keys = Object.keys(f);
    run(`UPDATE opportunities SET ${keys.map((k) => `${k}=?`).join(',')}, last_updated_at=? WHERE id=?`, ...keys.map((k) => f[k]), now(), id);
  };
  const addNote = (o, text) => setOpp(o.id, { notes: `${getOpp(o.id).notes || ''}${time(now())}: ${text}\n` });
  function km(a, b) {
    if (!a || !b) return null;
    if (a === b) return 0;
    const [x, y] = [a, b].sort();
    return one('SELECT km FROM distances WHERE a=? AND b=?', x, y)?.km ?? null;
  }
  const maxKmTo = (p) => one('SELECT MAX(km) m FROM distances WHERE a=? OR b=?', p, p)?.m ?? null;
  const spotsFrom = (pincode) => all("SELECT * FROM hunger_spots WHERE status='Approved'").map((s) => ({ ...s, km: km(pincode, s.pincode) }));
  const busy = (vehicleId) => Boolean(one("SELECT 1 FROM opportunities WHERE vehicle_id=? AND status IN ('Requested','In-Progress')", vehicleId));

  // ---------- steps 1 to 3: registrations and vehicles ----------
  function nextId(table, prefix) {
    const max = all(`SELECT id FROM ${table}`).reduce((m, r) => Math.max(m, Number(r.id.replace(prefix, '')) || 0), 0);
    return `${prefix}${max + 1}`;
  }
  const donorFields = (b) => ({ name: required(b.name, 'name', 120), address: required(b.address, 'address', 300), pincode: pin(b.pincode), map_link: link(b.map_link), contact_name: str(b.contact_name, 80) || null, phone: str(b.phone, 20) || null });

  function registerDonor(b) {
    const f = donorFields(b);
    need(f.phone, 'Enter a phone number.');
    need(String(b.password || '').length >= 8, 'Use a password of at least 8 characters.');
    return tx(() => {
      const id = nextId('donors', 'DN');
      run('INSERT INTO donors (id,name,address,pincode,map_link,contact_name,phone,status,pass_hash,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
        id, f.name, f.address, f.pincode, f.map_link, f.contact_name, f.phone, 'Requested', hashPassword(b.password), now());
      sayAdmin(`New donor registration: ${f.name} (${id}), ${f.address}, ${f.pincode}. It stays in Requested until you approve it.`, { actions: [{ type: 'tab', tab: 'donors', label: 'Open donors' }] });
      audit(id, 'donor registered');
      return { id };
    });
  }

  /** createdBy is set only here on the server: 'agent' for a chat entry, otherwise 'admin'. Editing never changes it. */
  function saveDonor(b, createdBy = 'admin') {
    const f = donorFields(b);
    return tx(() => {
      let id = str(b.id, 10);
      if (id) {
        need(one('SELECT 1 FROM donors WHERE id=?', id), 'That donor is not on record.', 404);
        run('UPDATE donors SET name=?,address=?,pincode=?,map_link=?,contact_name=?,phone=? WHERE id=?', f.name, f.address, f.pincode, f.map_link, f.contact_name, f.phone, id);
      } else {
        id = nextId('donors', 'DN');
        run('INSERT INTO donors (id,name,address,pincode,map_link,contact_name,phone,status,created_at,created_by) VALUES (?,?,?,?,?,?,?,?,?,?)', id, f.name, f.address, f.pincode, f.map_link, f.contact_name, f.phone, 'Requested', now(), createdBy);
      }
      audit('admin', 'donor saved', id);
      return { id };
    });
  }

  function setDonorStatus(id, status) {
    need(['Requested', 'Approved', 'Rejected'].includes(status), 'Unknown status.');
    const d = one('SELECT * FROM donors WHERE id=?', id);
    need(d, 'That donor is not on record.', 404);
    run('UPDATE donors SET status=? WHERE id=?', status, id);
    if (status !== 'Approved') run("DELETE FROM sessions WHERE role='donor' AND user_id=?", id);
    if (status === 'Approved' && d.status !== 'Approved') say('donor', id, `Welcome, ${d.name}. The NGO admin has approved your registration. You can now ask for a food pickup.`);
    audit('admin', `donor ${status}`, id);
  }

  /** Lets a donor set their own password without the admin ever knowing it. */
  function donorSetupCode(id) {
    need(one('SELECT 1 FROM donors WHERE id=?', id), 'That donor is not on record.', 404);
    const code = newToken(9);
    run('UPDATE donors SET setup_code_hash=?, setup_code_expires=? WHERE id=?', sha256(code), now() + DAY, id);
    audit('admin', 'donor setup code issued', id);
    return { code };
  }
  function donorSetPassword({ donor_id, code, password }) {
    const d = one('SELECT * FROM donors WHERE id=?', str(donor_id, 10).toUpperCase());
    need(d?.setup_code_hash && d.setup_code_expires > now() && d.setup_code_hash === sha256(str(code, 40)), 'That Donor ID and setup code do not match, or the code has expired.');
    need(String(password || '').length >= 8, 'Use a password of at least 8 characters.');
    run('UPDATE donors SET pass_hash=?, setup_code_hash=NULL, setup_code_expires=NULL WHERE id=?', hashPassword(password), d.id);
    run("DELETE FROM sessions WHERE role='donor' AND user_id=?", d.id);
    audit(d.id, 'donor password set');
  }

  function saveSpot(b, createdBy = 'admin') {
    const people = Number(b.people);
    need(Number.isInteger(people) && people > 0, 'Enter how many people need food, as a whole number.');
    const f = [required(b.name, 'name', 120), required(b.address, 'address', 300), pin(b.pincode), link(b.map_link), people, str(b.contact_name, 80) || null, str(b.phone, 20) || null];
    return tx(() => {
      let id = str(b.id, 10);
      if (id) {
        need(one('SELECT 1 FROM hunger_spots WHERE id=?', id), 'That hunger spot is not on record.', 404);
        run('UPDATE hunger_spots SET name=?,address=?,pincode=?,map_link=?,people=?,contact_name=?,phone=? WHERE id=?', ...f, id);
      } else {
        id = nextId('hunger_spots', 'HSP');
        run("INSERT INTO hunger_spots (name,address,pincode,map_link,people,contact_name,phone,id,status,record_date,created_by) VALUES (?,?,?,?,?,?,?,?,'Requested',?,?)", ...f, id, clock.date(now()), createdBy);
      }
      audit('admin', 'hunger spot saved', id);
      return { id };
    });
  }
  function setSpotStatus(id, status) {
    const s = one('SELECT * FROM hunger_spots WHERE id=?', id);
    need(s, 'That hunger spot is not on record.', 404);
    need(['Requested', 'In-Progress', 'Approved', 'Rejected'].includes(status), 'Unknown status.');
    need(status !== 'Approved' || s.status === 'In-Progress', 'Move this hunger spot to In-Progress first, then approve it.');
    run('UPDATE hunger_spots SET status=? WHERE id=?', status, id);
    audit('admin', `hunger spot ${status}`, id);
  }

  const plate = (v) => { const num = normalizeVehicle(v); need(/^[A-Z]{2}\d{1,2}[A-Z]{0,3}\d{4}$/.test(num), 'Enter the complete vehicle number, for example TS00ZZ1001.'); return num; };
  function saveVehicle(b, createdBy = 'admin') {
    const num = plate(b.vehicle_number);
    const last = str(b.last_pincode, 6) ? pin(b.last_pincode) : null;
    const f = [num, required(b.driver, 'driver name', 80), str(b.phone, 20) || null, b.available ? 1 : 0, last];
    return tx(() => {
      const id = Number(b.id) || null;
      const clash = one('SELECT id FROM vehicles WHERE vehicle_number=?', num);
      need(!clash || clash.id === id, 'That vehicle number is already on record.');
      if (id) {
        const old = one('SELECT * FROM vehicles WHERE id=?', id);
        need(old, 'That vehicle is not on record.', 404);
        run('UPDATE vehicles SET vehicle_number=?,driver=?,phone=?,available=?,last_pincode=? WHERE id=?', ...f, id);
        audit('admin', 'vehicle saved', num);
        if (old.driver !== f[1]) forgetLocation(id);
        if (old.driver !== f[1]) { // a new driver must not share the old driver's password
          run("UPDATE vehicles SET pass_hash='' WHERE id=?", id);
          quietRun("DELETE FROM sessions WHERE role='driver' AND user_id=?", String(id));
          return driverSetupCode(id);
        }
        if (old.vehicle_number !== num) run("DELETE FROM sessions WHERE role='driver' AND user_id=?", String(id));
        return {};
      }
      const added = run("INSERT INTO vehicles (vehicle_number,driver,phone,available,last_pincode,pass_hash,created_by) VALUES (?,?,?,?,?,'',?)", ...f, createdBy);
      audit('admin', 'vehicle saved', num);
      return driverSetupCode(Number(added.lastInsertRowid));
    });
  }
  /** Lets a driver set their own password without the admin ever knowing it. Any current password works until the code is used. */
  function driverSetupCode(id) {
    const v = one('SELECT * FROM vehicles WHERE id=?', id);
    need(v, 'That vehicle is not on record.', 404);
    const code = newToken(9);
    run('UPDATE vehicles SET setup_code_hash=?, setup_code_expires=? WHERE id=?', sha256(code), now() + DAY, id);
    audit('admin', 'driver setup code issued', v.vehicle_number);
    return { code, vehicle_number: v.vehicle_number, driver: v.driver };
  }
  function driverSetPassword({ vehicle_number, code, password }) {
    const v = one('SELECT * FROM vehicles WHERE vehicle_number=?', normalizeVehicle(vehicle_number));
    need(v?.setup_code_hash && v.setup_code_expires > now() && v.setup_code_hash === sha256(str(code, 40)), 'That vehicle number and setup code do not match, or the code has expired.');
    need(String(password || '').length >= 8, 'Use a password of at least 8 characters.');
    need(normalizeVehicle(password) !== v.vehicle_number, 'Do not use the vehicle number as the password.');
    run('UPDATE vehicles SET pass_hash=?, setup_code_hash=NULL, setup_code_expires=NULL WHERE id=?', hashPassword(password), v.id);
    quietRun("DELETE FROM sessions WHERE role='driver' AND user_id=?", String(v.id));
    audit(v.vehicle_number, 'driver password set');
  }

  function saveDistance(b) {
    const [x, y] = [pin(b.a), pin(b.b)].sort();
    const d = Number(b.km);
    need(x !== y, 'Enter two different pincodes.');
    need(d > 0 && d < 1000, 'Enter the distance in km.');
    run("INSERT INTO distances VALUES (?,?,?,'Admin') ON CONFLICT(a,b) DO UPDATE SET km=excluded.km, source='Admin'", x, y, d);
    audit('admin', 'distance saved', `${x}-${y}`);
  }

  // ---------- step 4: new opportunity ----------
  /** What is still missing or wrong in a request. */
  function gaps(r) {
    const g = [];
    if (!r.items.length || r.items.some((i) => !(i.quantity > 0) || !i.unit)) g.push('each food item with a quantity and unit (for example 25 kg biryani)');
    const unmeasured = r.items.filter((i) => i.unit && !isWeight(i.unit) && !i.servings);
    if (unmeasured.length) g.push(`how many people the ${unmeasured.map((i) => i.food_item).join(' and ')} would serve`);
    if (!r.ready_by) g.push('when the food is ready (for example ready by 2 pm)');
    if (!r.safe_until) g.push('until when it is safe to eat (for example safe until 6 pm)');
    else if (r.safe_until <= now()) g.push('a safe until time that has not already passed');
    else if (r.ready_by && r.safe_until <= r.ready_by) g.push('a safe until time that is later than the ready by time');
    return g;
  }

  function submitRequest(donorId, raw, { creatorType = 'Agent', confirmedNew = false } = {}) {
    return tx(() => {
      const d = one('SELECT * FROM donors WHERE id=?', donorId);
      need(d && d.status === 'Approved', 'Only an approved donor can ask for a food pickup.', 403);
      const r = { items: cleanItems(raw.items), ready_by: Number(raw.ready_by) || null, safe_until: Number(raw.safe_until) || null, pickup_location: str(raw.pickup_location, 300) || null };
      const missing = gaps(r);
      if (missing.length) return { status: 'missing', missing, request: r };
      if (!confirmedNew) {
        const dup = all("SELECT * FROM opportunities WHERE donor_id=? AND status<>'Closed' AND created_at>=?", d.id, now() - rules.duplicate_hours * HOUR)
          .find((o) => sameItems(JSON.parse(o.estimated_count), r.items));
        if (dup) {
          run('INSERT OR REPLACE INTO drafts (donor_id,data,asked_at,escalated,duplicate_of) VALUES (?,?,?,0,?)', d.id, JSON.stringify(r), now(), dup.id);
          return { status: 'duplicate', of: dup.id };
        }
      }
      const dupOf = confirmedNew ? raw.duplicate_of || null : null;
      const ins = run(`INSERT INTO opportunities (donor_id,donor_name,donor_pincode,pickup_location,pickup_map,creator_id,creator_type,estimated_count,food_ready_by,safe_until,duplicate_of,created_at,last_updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, d.id, d.name, d.pincode, r.pickup_location || d.address, r.pickup_location ? null : d.map_link,
      creatorType === 'Admin' ? 'admin' : d.id, creatorType, JSON.stringify(r.items), r.ready_by, r.safe_until, dupOf, now(), now());
      const id = `OPP${String(ins.lastInsertRowid).padStart(4, '0')}`;
      run('UPDATE opportunities SET id=? WHERE n=?', id, ins.lastInsertRowid);
      run('DELETE FROM drafts WHERE donor_id=?', d.id);
      run("UPDATE approvals SET status='resolved', decision='The donor completed the request', decided_at=? WHERE kind='incomplete' AND subject=? AND status='open'", now(), d.id);
      run("UPDATE usage SET opportunity_id=?, pending=0 WHERE persona='donor' AND user_id=? AND pending=1", id, d.id);
      const o = getOpp(id);
      sayAll(o, {
        admin: `${id} is Requested. ${d.name} has ${itemText(r.items)}, ready by ${time(r.ready_by)}, safe until ${time(r.safe_until)}.`,
        donor: `${id} is Requested: ${itemText(r.items)}, ready by ${time(r.ready_by)}, safe until ${time(r.safe_until)}. I'm arranging a hunger spot and a vehicle.`,
      });
      assignSpot(id);
      return { status: 'created', id };
    });
  }

  function answerDuplicate(donorId, isNew) {
    return tx(() => {
      const draft = one('SELECT * FROM drafts WHERE donor_id=? AND duplicate_of IS NOT NULL', donorId);
      need(draft, 'There is no request waiting for that answer.');
      run('DELETE FROM drafts WHERE donor_id=?', donorId);
      if (!isNew) return { status: 'dropped', of: draft.duplicate_of };
      return submitRequest(donorId, { ...JSON.parse(draft.data), duplicate_of: draft.duplicate_of }, { confirmedNew: true });
    });
  }

  // ---------- step 6: hunger spot, then step 5: vehicle ----------
  function setSpots(o, ids) {
    const spots = ids.map((id) => one("SELECT * FROM hunger_spots WHERE id=? AND status='Approved'", id));
    need(spots.length && spots.every(Boolean), 'Food can only go to an Approved hunger spot.');
    const people = spots.reduce((t, s) => t + s.people, 0);
    const food = available(JSON.parse(o.actual_count || o.estimated_count));
    setOpp(o.id, {
      hungerspot_id: spots[0].id, second_spot_id: spots[1]?.id || null, spot_name: spots.map((s) => s.name).join(' and '),
      spot_pincode: spots.at(-1).pincode, spot_people: people, feeding_count: people, people_fed_estimated: Math.min(Math.floor(food), people),
    });
    return spots;
  }

  // ---------- the agent's own plan, when no hunger spot clearly fits ----------
  const planName = (p) => (p.ids.length > 1 ? `split it between ${p.names.join(' and ')}` : `send it to ${p.names[0]}`);
  const shares = (p) => { const a = Math.round((p.each[0] / p.people) * 100); return `about ${a}% to ${p.names[0]} and ${100 - a}% to ${p.names[1]}`; };
  const optionFor = (p) => `${p.ids.length > 1 ? `Split between ${p.names.join(' and ')}` : p.names[0]}: ${p.people} people, ratio ${p.ratio}${p.km === null ? ', distance not on record' : `, ${p.ids.length > 1 ? 'up to ' : ''}${p.km} km away`}`;
  /** Why this plan, and what is still wrong with it. */
  function planReason(p, food) {
    const share = p.ids.length > 1 ? ` Give ${shares(p)}.` : '';
    if (p.band === 'fits') return `${p.ids.length > 1 ? 'Together they feed' : 'It feeds'} ${p.people} people, so food for ${food} is a good match (ratio ${p.ratio}).${share}`;
    if (p.ratio < 1) return `Nothing Approved is a good match. This comes closest, but the food reaches only about ${Math.floor(food)} of ${p.people} people (ratio ${p.ratio}).${share}`;
    const waiting = all("SELECT name,people FROM hunger_spots WHERE status IN ('Requested','Pending','In-Progress') ORDER BY people DESC LIMIT 2");
    return `Nothing Approved is a good match. This comes closest, with ${p.people} people (ratio ${p.ratio}), but food for about ${Math.round((food - p.people) * 10) / 10} more people would be left over.${share}${waiting.length ? ` Not yet approved, so I can't use them: ${waiting.map((s) => `${s.name} (${s.people} people)`).join(', ')}.` : ''}`;
  }
  /** The plan first, then up to two single places the admin can choose instead. */
  const planOptions = (best, plans) => [{ label: `Approve my plan: ${planName(best)}`, effect: { type: 'spots', ids: best.ids } },
    ...plans.filter((p) => p !== best && p.ids.length === 1).slice(0, 2).map((p) => ({ label: optionFor(p), effect: { type: 'spots', ids: p.ids } }))];

  /** After a very different pickup: is the hunger spot still right for what was really collected? */
  function replan(o, food) {
    const v = one('SELECT * FROM vehicles WHERE id=?', o.vehicle_id);
    const plans = rankPlans(food, spotsFrom(o.donor_pincode)).map((p) => {
      const stops = p.ids.map((s) => one('SELECT * FROM hunger_spots WHERE id=?', s));
      const first = kmFrom(v, stops[0]) ?? km(o.donor_pincode, stops[0].pincode), next = stops[1] ? km(stops[0].pincode, stops[1].pincode) : 0;
      const arrive = first === null || next === null ? null : Math.round(now() + travel(first + next));
      return { ...p, arrive, late: arrive !== null && arrive > o.safe_until };
    });
    const now_ = [o.hungerspot_id, o.second_spot_id].filter(Boolean).sort().join();
    const current = plans.find((p) => [...p.ids].sort().join() === now_);
    if (current?.band === 'fits' && !current.late) return { plans, current, best: current };
    return { plans, current, best: plans.find((p) => !p.late) || current || plans[0] };
  }

  /** Chooses the hunger spot and driver. If there is a real choice and an AI is available, it is left to the AI: see settle. */
  function assignSpot(id) {
    setOpp(id, { spot_by: null, driver_by: null, choice_reason: null });
    if (!leaveToAi(id, 'spot')) spotByRules(id);
  }
  function spotByRules(id) {
    const o = getOpp(id);
    const food = available(JSON.parse(o.estimated_count));
    const m = matchSpot(food, spotsFrom(o.donor_pincode), rules.nearby_km);
    if (m.action === 'proceed') {
      setSpots(o, m.spots);
      setOpp(id, { spot_by: BY.rules });
      if (m.notify) sayAdmin(`${id}: ${m.notify}`, { opp: id });
      return vehicleByRules(id);
    }
    const why = m.first ? `The nearest Approved hunger spot, ${m.first.name}, needs food for ${m.first.people} people (ratio ${m.first.ratio}).` : 'No Approved hunger spot is on record.';
    const best = m.options[0];
    raise('match', {
      opp: id, title: best ? `approve where ${id} goes` : `choose a hunger spot for ${id}`,
      knows: `${o.donor_name} has food for about ${food} people. ${why}`,
      plan: best && `${planName(best)[0].toUpperCase()}${planName(best).slice(1)}. ${planReason(best, food)}`,
      unknown: best ? 'Whether you agree. Nothing moves until you approve.' : 'Which hunger spot to use: none is Approved.',
      options: [...(best ? planOptions(best, m.options) : []), { label: "Don't place it for now", effect: { type: 'leave' } }],
    });
    say('donor', o.donor_id, `${id}: I've asked the NGO admin to confirm where this food should go. I'll tell you as soon as it's decided.`, { opp: id });
  }

  // ---------- live location ----------
  const travel = (d) => (d / rules.average_speed_kmh) * HOUR;
  const isFresh = (v) => Boolean(v?.loc_at && v.lat !== null && now() - v.loc_at <= rules.live_location_minutes * MIN);
  const kmFrom = (v, place) => (isFresh(v) ? roadKm([v.lat, v.lng], placePosition(place)) : null);
  const pickupPlace = (o) => ({ map_link: o.pickup_map, pincode: o.donor_pincode });
  const dropsOf = (o) => [o.hungerspot_id, o.second_spot_id].filter(Boolean).map((s) => one('SELECT name,pincode,map_link FROM hunger_spots WHERE id=?', s));
  const forgetLocation = (id) => run('UPDATE vehicles SET lat=NULL,lng=NULL,accuracy=NULL,loc_at=NULL,loc_live=0,sharing=0 WHERE id=?', id);

  /** Works out the pickup and drop times again from where the vehicle is now. */
  function retime(id) {
    const o = getOpp(id), v = o.vehicle_id && one('SELECT * FROM vehicles WHERE id=?', o.vehicle_id);
    if (!v || !o.hungerspot_id) return;
    if (o.status === 'Requested') {
      const p = plan(o, v);
      if (p.live && p.pickup) setOpp(id, { pickup_eta: Math.round(p.pickup), drop_eta: Math.round(p.arrive) });
    } else if (o.status === 'In-Progress') {
      const drops = dropsOf(o);
      let d = kmFrom(v, drops[0]) ?? km(o.donor_pincode, drops[0].pincode);
      if (d !== null && drops[1]) { const next = km(drops[0].pincode, drops[1].pincode); d = next === null ? null : d + next; }
      setOpp(id, { drop_eta: d === null ? null : Math.round(now() + travel(d)) });
    }
  }

  /** The driver's own browser sends this, only while the driver has chosen to share. */
  function shareLocation(vehicleId, b) {
    const lat = Number(b.lat ?? NaN), lng = Number(b.lng ?? NaN), accuracy = Number(b.accuracy) || null;
    need(validPosition(lat, lng), 'That location could not be read.');
    need(!accuracy || accuracy <= 2000, 'Your phone does not have an accurate location yet. Turn on GPS or precise location.');
    return tx(() => {
      const v = one('SELECT * FROM vehicles WHERE id=?', Number(vehicleId));
      if (v.sharing && v.loc_at && now() - v.loc_at < 5000) return;
      run('UPDATE vehicles SET lat=?,lng=?,accuracy=?,loc_at=?,loc_live=1,sharing=1 WHERE id=?', lat, lng, accuracy, now(), v.id);
      if (!v.sharing) audit(v.vehicle_number, 'started sharing live location');
      for (const o of all("SELECT id FROM opportunities WHERE vehicle_id=? AND status IN ('Requested','In-Progress')", v.id)) retime(o.id);
    });
  }
  function stopLocation(vehicleId) {
    return tx(() => {
      const v = one('SELECT * FROM vehicles WHERE id=?', Number(vehicleId));
      if (!v?.sharing) return;
      forgetLocation(v.id);
      audit(v.vehicle_number, 'stopped sharing live location');
    });
  }
  const position = (v) => (v?.loc_at && v.lat !== null ? { lat: v.lat, lng: v.lng, at: v.loc_at, fresh: isFresh(v) } : null);
  /** Where the vehicle on a job is now. Null once the food is delivered, so a donor never sees a driver outside their own pickup. */
  function jobLocation(o) {
    if (!o.vehicle_id || !['Requested', 'In-Progress'].includes(o.status)) return null;
    const v = one('SELECT * FROM vehicles WHERE id=?', o.vehicle_id), p = position(v), open = o.status === 'Requested';
    const next = open ? pickupPlace(o) : dropsOf(o)[0];
    return p && { ...p, km: next ? kmFrom(v, next) : null, to: open ? 'the pickup point' : next?.name || 'the hunger spot' };
  }
  const jobLocations = (list) => Object.fromEntries(list.map((o) => [o.id, jobLocation(o)]).filter(([, l]) => l));
  const isLate = (o) => Boolean(['Requested', 'In-Progress'].includes(o.status) && o.drop_eta && o.drop_eta > o.safe_until);

  function whereText(o, role) {
    if (['Delivered', 'Closed'].includes(o.status)) return `${o.id} ${o.delivered_at ? `was delivered at ${time(o.delivered_at)}` : 'is closed'}.`;
    if (!o.vehicle_id) return `${o.id}: no vehicle is assigned yet.`;
    const l = jobLocation(o), num = one('SELECT vehicle_number n FROM vehicles WHERE id=?', o.vehicle_id).n;
    const who = role === 'driver' ? 'You' : `${o.driver_name} (${num})`, is = role === 'driver' ? 'are' : 'is';
    const now_ = !l ? `${who} ${is} not sharing a live location.` : !l.fresh ? `The live location has stopped. It was last updated at ${time(l.at)}.`
      : `${who} ${is} ${l.km === null ? 'on the map' : `about ${l.km} km from ${l.to}`}, updated at ${time(l.at)}.`;
    return [`${o.id}: ${now_}`, o.status === 'Requested' && o.pickup_eta && `Expected pickup: about ${time(o.pickup_eta)}.`, o.drop_eta && `Expected drop at ${o.spot_name}: about ${time(o.drop_eta)}.`,
      role !== 'donor' && isLate(o) && `That is after the food's safe until time, ${time(o.safe_until)}.`, role !== 'driver' && l?.fresh && 'The map link is on your page.'].filter(Boolean).join(' ');
  }

  function plan(o, v) {
    const spotPins = [o.hungerspot_id, o.second_spot_id].filter(Boolean).map((s) => one('SELECT pincode FROM hunger_spots WHERE id=?', s).pincode);
    const live = kmFrom(v, pickupPlace(o));
    const toDonor = live ?? km(v.last_pincode, o.donor_pincode);
    // Location unknown: assume the longest distance on record, so the check is never too hopeful.
    const first = toDonor ?? maxKmTo(o.donor_pincode);
    let rest = 0, prev = o.donor_pincode;
    for (const p of spotPins) { const d = km(prev, p); if (d === null) { rest = null; break; } rest += d; prev = p; }
    if (first === null || rest === null) return { v, km: toDonor, pickup: null, inTime: null };
    const pickup = Math.max(now() + travel(first), o.food_ready_by);
    const arrive = pickup + rules.loading_minutes * MIN + travel(rest);
    return { v, km: toDonor, live: live !== null, pickup, arrive, inTime: arrive <= o.safe_until };
  }

  const freeVehicles = () => all('SELECT * FROM vehicles WHERE available=1').filter((v) => !busy(v.id));
  function assignVehicle(id) { if (!leaveToAi(id, 'driver')) vehicleByRules(id); }
  function vehicleByRules(id) {
    const o = getOpp(id);
    const plans = freeVehicles().map((v) => plan(o, v));
    const ok = plans.filter((p) => p.inTime);
    if (ok.length) {
      const known = ok.filter((p) => p.km !== null).sort((a, b) => Math.max(1, a.km) - Math.max(1, b.km) || b.live - a.live || a.km - b.km); // a pincode is only an area, so a live location wins a tie
      const pick = known[0] || ok[random(ok.length)];
      return giveVehicle(id, pick.v.id, pick, BY.rules);
    }
    const best = [...plans].sort((a, b) => (a.arrive ?? Infinity) - (b.arrive ?? Infinity)).slice(0, 2);
    raise('vehicle', {
      opp: id, title: `choose a vehicle for ${id}`,
      knows: `The food goes from ${o.donor_name} to ${o.spot_name} and is safe until ${time(o.safe_until)}.`,
      unknown: !plans.length ? 'When a vehicle will be free: none is free now.'
        : plans.some((p) => p.inTime === false) ? 'Whether any free vehicle can deliver in time: my estimate says none can.' : 'Whether a vehicle can arrive in time: a distance is missing from the Distances table.',
      options: [...best.map((p) => ({ label: `Send ${p.v.vehicle_number} (${p.v.driver})${p.arrive ? `, estimated delivery ${time(p.arrive)}` : ''}`, effect: { type: 'vehicle', id: p.v.id } })),
        { label: 'Look for a vehicle again', effect: { type: 'retry-vehicle' } }, { label: "Don't send one for now", effect: { type: 'leave' } }],
    });
    say('donor', o.donor_id, `${id}: I've asked the NGO admin to confirm a vehicle. I'll tell you as soon as one is assigned.`, { opp: id });
  }

  // ---------- letting the AI choose ----------
  // The rules list what is allowed, the AI picks one, and the rules check the pick again before anyone is told.
  // The database cannot wait for a reply, so the opportunity is marked first and settle() finishes the job.
  const toChoose = [];
  /** stage: spot = hunger spot and driver together, driver = only the driver, because the hunger spot is decided. */
  function choicesFor(o, stage) {
    let places;
    if (stage === 'driver') places = [{ ids: [o.hungerspot_id, o.second_spot_id].filter(Boolean), people: o.spot_people, km: null }];
    else {
      const m = matchSpot(available(JSON.parse(o.estimated_count)), spotsFrom(o.donor_pincode), rules.nearby_km);
      if (m.action !== 'proceed') return []; // the admin has to approve this one
      places = shortlist(m.ranked, m.spots[0], rules.nearby_km).map((s) => ({ ids: [s.id], people: s.people, km: s.km }));
    }
    return pairUp(places, freeVehicles(), (ids, v) => plan({ ...o, hungerspot_id: ids[0], second_spot_id: ids[1] || null }, v));
  }
  function leaveToAi(id, stage) {
    if (!reader.canChoose() || !worthAsking(choicesFor(getOpp(id), stage))) return false;
    setOpp(id, { choosing: stage, choosing_at: now(), vehicle_id: null, driver_name: null });
    toChoose.push(id);
    return true;
  }
  /** What the AI gets: record numbers, amounts, distances and times. No names, addresses, phone numbers or anything a person typed. */
  function factsFor(o, options) {
    const minutes = (from, to) => Math.round((to - from) / MIN), week = now() - 7 * DAY;
    return {
      food_for_people: available(JSON.parse(o.estimated_count)), safe_for_minutes: minutes(now(), o.safe_until),
      options: options.map(({ key, place, plan: p }) => {
        const [a, b] = [place.ids[0], place.ids[1] || place.ids[0]];
        const mine = '(hungerspot_id IN (?,?) OR second_spot_id IN (?,?))', at = [a, b, a, b];
        const last = one(`SELECT MAX(delivered_at) t FROM opportunities WHERE ${mine}`, ...at).t;
        return {
          option: key, hunger_spot: place.ids.join(' and '), people_at_spot: place.people, km_from_pickup_to_spot: place.km,
          hours_since_spot_last_got_food: last ? Math.round((now() - last) / HOUR) : null,
          food_already_on_its_way_to_spot: one(`SELECT count(*) n FROM opportunities WHERE id<>? AND status IN ('Requested','In-Progress') AND ${mine}`, o.id, ...at).n > 0,
          driver: `V${p.v.id}`, km_from_driver_to_pickup: p.km, driver_location_is_live: Boolean(p.live), driver_jobs_in_last_7_days: one('SELECT count(*) n FROM opportunities WHERE vehicle_id=? AND created_at>?', p.v.id, week).n,
          minutes_until_pickup: minutes(now(), p.pickup), minutes_until_delivery: minutes(now(), p.arrive), spare_minutes: minutes(p.arrive, o.safe_until),
        };
      }),
    };
  }
  /** The admin reads names, not record numbers. */
  const withNames = (text, options) => options.reduce((t, { place, plan: p }) => place.ids.reduce((x, id) => x.replace(new RegExp(`\\b${id}\\b`, 'g'), () => one('SELECT name FROM hunger_spots WHERE id=?', id).name), t.replace(new RegExp(`\\bV${p.v.id}\\b`, 'g'), () => p.v.driver)), text);

  /** Finishes the choices left to the AI. Whatever goes wrong, the rules choose, so no request is left waiting. */
  async function settle() {
    for (const id of toChoose.splice(0)) {
      const waiting = one('SELECT * FROM opportunities WHERE id=? AND choosing IS NOT NULL', id);
      if (!waiting) continue;
      let r;
      try { r = await reader.choose(factsFor(waiting, choicesFor(waiting, waiting.choosing))); } catch (e) { r = { option: null, why: `an error in the app: ${e.message}` }; }
      tx(() => {
        const o = one('SELECT * FROM opportunities WHERE id=?', id);
        if (r.usage) run("INSERT INTO usage (persona,user_id,opportunity_id,pending,mode,model,input_tokens,output_tokens,cost_usd,created_at) VALUES ('agent','agent',?,0,?,?,?,?,?,?)", o ? id : null, r.usage.mode, r.usage.model, r.usage.input, r.usage.output, r.usage.cost, now());
        if (!o?.choosing || o.choosing_at !== waiting.choosing_at) return; // deleted, or already settled
        finishChoice(o, r);
      });
    }
  }
  function finishChoice(o, { option, reason, why }) {
    const stage = o.choosing;
    setOpp(o.id, { choosing: null, choosing_at: null });
    if (o.status !== 'Requested') return; // the admin set another status meanwhile
    const options = option ? choicesFor(o, stage) : [];
    const pick = options.find((x) => x.key === option);
    if (!pick) {
      const because = why || 'its choice was no longer possible';
      logs.record({ level: 'Warning', source: reader.name, action: 'choose', message: `${reader.name} did not choose for ${o.id}: ${because}. The fixed rules chose instead` });
      setOpp(o.id, { choice_reason: `${reader.name} did not choose: ${because}.` });
      return stage === 'spot' ? spotByRules(o.id) : vehicleByRules(o.id);
    }
    if (stage === 'spot') { setSpots(o, pick.place.ids); setOpp(o.id, { spot_by: reader.name }); }
    const text = withNames(reason, options);
    setOpp(o.id, { choice_reason: text || null });
    giveVehicle(o.id, pick.plan.v.id, pick.plan, reader.name);
    sayAdmin(`${o.id}: ${reader.name} chose ${stage === 'spot' ? 'the hunger spot and the driver' : 'the driver'} from ${options.length} options that meet the rules.${text ? ` Its reason: ${text}` : ''}`, { opp: o.id });
  }

  /** For two drops: how much goes where. */
  function splitText(o) {
    const two = [o.hungerspot_id, o.second_spot_id].filter(Boolean).map((s) => one('SELECT name,people FROM hunger_spots WHERE id=?', s));
    return two.length > 1 ? ` Give ${shares({ names: two.map((s) => s.name), each: two.map((s) => s.people), people: two[0].people + two[1].people })}.` : '';
  }

  // ---------- step 7: confirmations ----------
  function giveVehicle(id, vehicleId, planned = null, by = BY.admin) {
    const v = one('SELECT * FROM vehicles WHERE id=?', vehicleId);
    need(v, 'That vehicle is not on record.', 404);
    const before = getOpp(id);
    need(before.status === 'Requested', 'The food has already been picked up.');
    need(before.hungerspot_id, 'Choose a hunger spot first.');
    need(v.available && (!busy(v.id) || before.vehicle_id === v.id), 'That vehicle is no longer free.');
    if (before.vehicle_id && before.vehicle_id !== v.id) say('driver', before.vehicle_id, `${id} has been given to another vehicle. You don't need to collect it.`, { opp: id });
    const p = planned ?? plan(before, v), { pickup } = p;
    setOpp(id, { driver_by: by, choosing: null, choosing_at: null, vehicle_id: v.id, driver_name: v.driver, pickup_eta: pickup, drop_eta: p.arrive ?? null, ack_due: now() + rules.ack_minutes * MIN, acked_at: null });
    if (before.vehicle_id !== v.id) clearWaiting(id);
    const o = getOpp(id);
    const what = itemText(JSON.parse(o.estimated_count));
    const when = pickup ? `about ${time(pickup)}` : 'time not known yet';
    sayAll(o, {
      admin: `${id}: ${v.vehicle_number} (${v.driver}) will collect ${what} from ${o.donor_name} (${when}) and deliver to ${o.spot_name}.${p.live ? ` By live location it is about ${p.km} km from the pickup point.` : ''}`,
      donor: `${id}: ${v.driver} will collect your food in ${v.vehicle_number}, ${when}. It is going to ${o.spot_name}.`,
      driver: `New pickup ${id}: collect ${what} from ${o.donor_name}, ${o.pickup_location} (${when}). Deliver to ${o.spot_name} before ${time(o.safe_until)}.${splitText(o)} Please accept within ${rules.ack_minutes} minutes.`,
    });
  }

  const driverOpp = (vehicleId, id) => { const o = getOpp(id); need(o.vehicle_id === Number(vehicleId), 'That job is not assigned to your vehicle.', 403); return o; };

  function acknowledge(vehicleId, id) {
    return tx(() => {
      const o = driverOpp(vehicleId, id);
      need(o.status === 'Requested', 'This job is already under way.');
      if (o.acked_at) return;
      setOpp(id, { acked_at: now() });
      run("UPDATE approvals SET status='resolved', decision='The driver accepted', decided_at=? WHERE opportunity_id=? AND kind='no-ack' AND status='open'", now(), id);
      sayAll(o, { admin: `${id}: ${o.driver_name} accepted the pickup.`, donor: `${id}: ${o.driver_name} accepted the pickup.`, driver: `Thank you. ${id} is confirmed.` });
    });
  }

  // ---------- photos ----------
  function savePhoto(o, stage, dataUrl, who) {
    const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl || '');
    need(m, 'Photos must be JPEG, PNG or WebP images.');
    const buf = Buffer.from(m[2], 'base64');
    const real = buf.subarray(0, 3).toString('hex') === 'ffd8ff' ? 'jpeg' : buf.subarray(0, 4).toString('hex') === '89504e47' ? 'png' : buf.subarray(8, 12).toString() === 'WEBP' ? 'webp' : null;
    need(real && buf.length <= 5e6, 'That file is not a usable photo, or it is larger than 5 MB.');
    const id = newToken(12);
    run('INSERT INTO photos VALUES (?,?,?,?,?,?,?)', id, o.id, stage, `image/${real}`, buf, who, now());
    return id;
  }

  // Photos sent in chat wait here until the driver confirms the pickup or delivery. Until then they are not proof, and only the driver sees them.
  const MAX_PHOTOS = 4;
  const waitingPhotos = (id) => all("SELECT id FROM photos WHERE opportunity_id=? AND stage='waiting' ORDER BY created_at, rowid", id).map((p) => p.id);
  const usePhotos = (id, stage) => { const ids = waitingPhotos(id); run("UPDATE photos SET stage=? WHERE opportunity_id=? AND stage='waiting'", stage, id); return ids; };
  function clearWaiting(id) { run("DELETE FROM photos WHERE opportunity_id=? AND stage='waiting'", id); run('DELETE FROM counts WHERE opportunity_id=?', id); }

  // ---------- steps 8 and 9: pickup and mismatch ----------
  function pickup(vehicleId, b) {
    return tx(() => {
      const o = driverOpp(vehicleId, str(b.id, 20));
      need(o.status === 'Requested', 'This food is already marked as picked up.');
      need(!openHolds(o.id).length && !o.blocked, 'Please wait: the NGO admin has a decision to make on this job.');
      const estimated = JSON.parse(o.estimated_count);
      const items = cleanItems(b.items).filter((i) => i.unit);
      need(items.some((i) => i.quantity > 0), 'Enter the actual quantities.');
      for (const i of items) {
        const e = estimated.find((x) => normName(x.food_item) === normName(i.food_item) && x.unit === i.unit);
        if (!isWeight(i.unit) && !i.servings && e?.servings) i.servings = Math.round((e.servings * i.quantity) / e.quantity);
      }
      const c = b.checklist || {};
      const pick = (v, allowed, label) => { need(allowed.includes(v), `Answer the food check: ${label}`); return v; };
      const checklist = {
        type: pick(c.type, ['Cooked', 'Packaged', 'Unsure'], 'cooked or packaged?'),
        time_cooked: required(c.time_cooked, 'time cooked, or how long ago', 80),
        held: pick(c.held, ['Hot', 'Chilled', 'No', 'Unsure'], 'held hot or chilled?'),
        covered: pick(c.covered, ['Yes', 'No', 'Unsure'], 'is the container covered?'),
        normal: pick(c.normal, ['Yes', 'No', 'Unsure'], 'does it look and smell normal?'),
      };
      const sent = Array.isArray(b.photos) ? b.photos.slice(0, MAX_PHOTOS) : [];
      need(sent.length || waitingPhotos(o.id).length, 'Add at least one photo of the food.');
      const photos = [...usePhotos(o.id, 'pickup'), ...sent.map((p) => savePhoto(o, 'pickup', p, o.driver_name))];
      setOpp(o.id, { status: 'In-Progress', food_collected: 1, pickedup_at: now(), acked_at: o.acked_at || now(), actual_count: JSON.stringify(items), checklist: JSON.stringify(checklist) });
      run('DELETE FROM counts WHERE opportunity_id=?', o.id);
      retime(o.id);
      addNote(o, `Food check: ${checkText(checklist)}.`);
      run("UPDATE approvals SET status='resolved', decision='Food was picked up', decided_at=? WHERE opportunity_id=? AND kind='no-ack' AND status='open'", now(), o.id);
      const note = `${o.id} is In-Progress. ${o.driver_name} picked up ${itemText(items)} at ${time(now())}.`;
      sayAll(o, { admin: note, donor: note, driver: `${o.id} is In-Progress. Deliver to ${o.spot_name} before ${time(o.safe_until)}.` }, { photos });

      const fresh = getOpp(o.id);
      const diff = mismatchPercent(estimated, items);
      if (diff > rules.mismatch_percent) {
        const food = available(items), unmeasured = items.filter((i) => i.quantity > 0 && !isWeight(i.unit) && !i.servings).map((i) => i.food_item);
        const { plans, current, best } = food > 0 ? replan(fresh, food) : { plans: [] };
        const stay = !best || best === current, stop = (p) => (p?.arrive ? ` Estimated delivery ${time(p.arrive)}${p.late ? ', which is after the safe until time' : ''}.` : '');
        setOpp(o.id, { people_fed_estimated: Math.min(Math.floor(food), fresh.spot_people) });
        const keep = { label: `${stay ? 'Approve my plan: continue' : 'Continue'} to ${fresh.spot_name}`, effect: { type: 'continue' } };
        raise('mismatch', {
          opp: o.id, title: `quantities differ by ${diff}% on ${o.id}`,
          knows: `The donor estimated ${itemText(estimated)}. The driver collected ${itemText(items)}. It is going to ${fresh.spot_name} (${fresh.spot_people} people).${food > 0 ? ` The new amount feeds about ${food} people, ratio ${Math.round((food / fresh.spot_people) * 100) / 100} there.` : ''}`,
          plan: !best ? `Keep ${fresh.spot_name}. I could not work out how many people this food feeds.`
            : stay ? `Keep ${fresh.spot_name}. ${planReason(best, food)}${stop(best)}`
              : `Change the hunger spot: ${planName(best)}. ${planReason(best, food)}${stop(best)}`,
          unknown: `Why the amounts differ.${unmeasured.length ? ` I left out ${unmeasured.join(' and ')}, because I don't know how many people it feeds.` : ''}`,
          options: [...(stay ? [keep] : [...planOptions(best, []), keep]),
            ...plans.filter((p) => p !== best && p !== current && p.ids.length === 1 && !p.late).slice(0, 1).map((p) => ({ label: `${optionFor(p)}`, effect: { type: 'spots', ids: p.ids } })),
            { label: "Don't deliver this food", effect: { type: 'block' } }],
        });
      }
      const bad = badAnswers(checklist);
      if (bad.length) {
        raise('safety', {
          opp: o.id, title: `food safety check on ${o.id}`,
          knows: `The driver answered no or unsure to: ${bad.join(', ')}. The food is safe until ${time(o.safe_until)}, according to the donor.`,
          unknown: 'Whether the food is safe to serve.',
          options: [{ label: 'Deliver it: I have checked and it is safe', effect: { type: 'continue' } }, { label: "Don't deliver this food", effect: { type: 'block' } }],
        });
      }
      const held = openHolds(o.id).length > 0;
      if (held) say('driver', vehicleId, `${o.id}: please hold. I've asked the NGO admin to decide before you deliver.`, { opp: o.id });
      return { held };
    });
  }

  // ---------- step 10: delivery ----------
  function raiseLate(o) {
    if (one("SELECT 1 FROM approvals WHERE opportunity_id=? AND kind='late'", o.id)) return;
    raise('late', {
      opp: o.id, title: `${o.id} is past its safe until time`,
      knows: `The food was safe until ${time(o.safe_until)} and has not been delivered. Status: ${o.status}.`,
      unknown: 'Whether the food can still be served.',
      options: [{ label: "Don't deliver this food", effect: { type: 'block' } }, { label: 'Deliver it: I have checked and it is safe', effect: { type: 'continue' } }],
    });
    if (o.vehicle_id) say('driver', o.vehicle_id, `${o.id} is past its safe until time. Don't hand the food over. I've asked the NGO admin what to do.`, { opp: o.id });
  }

  /** difference: what the driver said in chat if the amount delivered is not the amount collected. */
  function deliver(vehicleId, b, difference = '') {
    const id = str(b.id, 20);
    const late = tx(() => {
      const o = driverOpp(vehicleId, id);
      if (o.status === 'In-Progress' && now() > o.safe_until) raiseLate(o);
      return openHolds(id).length > 0 || Boolean(o.blocked);
    });
    need(!late, 'Please hold the food: the NGO admin has to decide before it can be delivered, or has said not to deliver it.');
    return tx(() => {
      const o = driverOpp(vehicleId, id);
      need(o.status === 'In-Progress', o.status === 'Requested' ? 'Confirm the pickup first.' : 'This job is already marked as delivered.');
      const sent = Array.isArray(b.photos) ? b.photos.slice(0, MAX_PHOTOS) : [];
      need(sent.length || waitingPhotos(id).length, 'Add at least one photo of the delivery.');
      const photos = [...usePhotos(id, 'delivery'), ...sent.map((p) => savePhoto(o, 'delivery', p, o.driver_name))];
      run('DELETE FROM counts WHERE opportunity_id=?', id);
      if (difference) addNote(o, difference);
      setOpp(id, { status: 'Delivered', delivered_at: now(), delivered_by: o.driver_name });
      run('UPDATE vehicles SET last_pincode=? WHERE id=?', o.spot_pincode, o.vehicle_id);
      const note = `${id} is Delivered. ${o.driver_name} delivered the food to ${o.spot_name} at ${time(now())}.`;
      sayAll(o, { donor: note, driver: `${id} is Delivered. Your vehicle is free for new pickups. Thank you.` }, { photos });
      sayAdmin(`${note}${difference ? ` ${difference}` : ''} Please check the proof and close it.`, { opp: id, photos, actions: [{ type: 'opportunity', id, label: 'Check and close' }] });
    });
  }

  // ---------- step 11: closure, cost report ----------
  const photosOf = (id) => all("SELECT id, stage FROM photos WHERE opportunity_id=? AND stage<>'waiting' ORDER BY created_at", id);
  function proofGaps(o) {
    const p = photosOf(o.id);
    return [!p.some((x) => x.stage === 'pickup') && 'pickup photo', !p.some((x) => x.stage === 'delivery') && 'delivery photo', !o.delivered_at && 'delivery time', !o.actual_count && 'actual quantities'].filter(Boolean);
  }
  function close(id, { reason, people_fed } = {}) {
    return tx(() => {
      const o = getOpp(id);
      need(o.status !== 'Closed', 'This opportunity is already closed.');
      const missing = proofGaps(o);
      const why = str(reason, 500);
      need(!missing.length || why, `Proof is missing (${missing.join(', ')}). Give a reason to close it without proof.`);
      const people = Number(people_fed);
      need(missing.length || (Number.isInteger(people) && people >= 0), 'Enter the number of people fed, as reported by the hunger spot.');
      setOpp(id, { status: 'Closed', closed_at: now(), proof_status: missing.length ? 'Closed-Without-Proof' : 'Complete', closure_reason: why || null, people_fed_confirmed: missing.length ? null : people });
      clearWaiting(id);
      run("UPDATE approvals SET status='resolved', decision='Opportunity closed', decided_at=? WHERE opportunity_id=? AND status='open'", now(), id);
      const note = missing.length ? `${id} is Closed without proof (missing: ${missing.join(', ')}). Reason: ${why}. It is not counted in the confirmed totals.` : `${id} is Closed with full proof. ${people} people fed.`;
      sayAll(o, { admin: note, donor: missing.length ? `${id} is Closed.` : `${id} is Closed. Your food fed ${people} people. Thank you.`, driver: `${id} is Closed.` });
      sayAdmin(costText(id), { opp: id });
      audit('admin', 'closed', id);
    });
  }

  function costOf(id) {
    const rows = all('SELECT persona, mode, SUM(input_tokens+output_tokens) tokens, SUM(cost_usd) cost FROM usage WHERE opportunity_id=? GROUP BY persona, mode', id);
    const out = { total: { tokens: 0, cost: 0 }, donor: { tokens: 0, cost: 0 }, admin: { tokens: 0, cost: 0 }, driver: { tokens: 0, cost: 0 }, agent: { tokens: 0, cost: 0 }, estimated: false };
    for (const r of rows) for (const k of ['total', r.persona]) { out[k].tokens += r.tokens; out[k].cost += r.cost; }
    out.estimated = rows.some((r) => r.mode === 'estimate');
    out.charged = rows.filter((r) => r.mode !== 'estimate').reduce((t, r) => t + r.cost, 0);
    return out;
  }
  const usd = (n) => `$${n.toFixed(n && n < 0.01 ? 5 : 2)}`;
  function costText(id) {
    const c = costOf(id);
    const part = (label, p) => `${label}: ${p.tokens.toLocaleString('en-IN')} tokens, ${usd(p.cost)}`;
    return [`Conversation cost for ${id}`, part('Total', c.total), part('Donor', c.donor), part('NGO admin', c.admin), part('Driver', c.driver), ...(c.agent.tokens ? [part('Choosing hunger spot and driver', c.agent)] : []),
      ...(c.estimated ? [`Estimated from message length, because some messages were read without AI. Cost of the AI replies: ${usd(c.charged)}.`] : [])].join('\n');
  }

  // ---------- the admin's decisions ----------
  function decide(approvalId, { option, spot_id, note } = {}) {
    return tx(() => {
      const a = one('SELECT * FROM approvals WHERE id=?', Number(approvalId));
      need(a, 'That decision is not on record.', 404);
      need(a.status === 'open', 'This has already been decided.');
      const options = JSON.parse(a.options);
      let choice = options[Number(option)];
      if (spot_id) {
        need(['match', 'mismatch'].includes(a.kind), 'A hunger spot cannot be chosen here.');
        const s = one("SELECT * FROM hunger_spots WHERE id=? AND status='Approved'", str(spot_id, 10));
        need(s, 'Choose an Approved hunger spot.');
        choice = { label: `Send it to ${s.name}`, effect: { type: 'spots', ids: [s.id] } };
      }
      need(choice, 'Choose one of the options.');
      run("UPDATE approvals SET status='decided', decision=?, note=?, decided_at=? WHERE id=?", choice.label, str(note, 500) || null, now(), a.id);
      audit('admin', `decided ${a.kind}`, `${a.opportunity_id || a.subject}: ${choice.label}`);
      const e = choice.effect;
      if (!a.opportunity_id) {
        if (e.type === 'remind') say('donor', a.subject, `The NGO admin asks you to complete your food request. I still need: ${e.missing}.`);
        if (e.type === 'drop') { run('DELETE FROM drafts WHERE donor_id=?', a.subject); say('donor', a.subject, 'The NGO admin has set aside your incomplete food request. You can send a new one at any time.'); }
        return;
      }
      const o = getOpp(a.opportunity_id);
      need(o.status !== 'Closed', 'This opportunity is already closed.');
      if (o.notes !== null) addNote(o, `Admin decision (${a.title}): ${choice.label}.${note ? ` ${str(note, 500)}` : ''}`);
      if (e.type === 'spots') {
        setSpots(o, e.ids);
        setOpp(o.id, { spot_by: BY.admin, choice_reason: null });
        if (o.status === 'Requested') assignVehicle(o.id);
        else { retime(o.id); const n = getOpp(o.id); sayAll(o, { donor: `${o.id}: your food is now going to ${n.spot_name}.`, driver: `${o.id}: deliver to ${n.spot_name} instead. The new address is on your job.${splitText(n)}` }); }
      } else if (e.type === 'vehicle') giveVehicle(o.id, e.id);
      else if (e.type === 'retry-vehicle') assignVehicle(o.id);
      else if (e.type === 'block') { setOpp(o.id, { blocked: 1 }); say('driver', o.vehicle_id ?? 0, `${o.id}: the NGO admin says not to deliver this food. Please contact the admin.`, { opp: o.id }); }
      if (['spots', 'continue'].includes(e.type) && o.status === 'In-Progress' && !openHolds(o.id).length && !getOpp(o.id).blocked) {
        say('driver', o.vehicle_id, `${o.id}: the NGO admin has approved. Please go ahead with the delivery to ${getOpp(o.id).spot_name}.`, { opp: o.id });
      }
    });
  }

  /** Run the matching again, for an opportunity the admin set aside. */
  function rematch(id) {
    return tx(() => {
      const o = getOpp(id);
      need(o.status === 'Requested' && !openHolds(id).length, 'This can only be done before pickup, with no decision waiting.');
      need(!o.choosing, 'The agent is choosing right now. Please wait a moment.');
      setOpp(id, { vehicle_id: null, driver_name: null, blocked: 0 });
      clearWaiting(id);
      if (o.vehicle_id) say('driver', o.vehicle_id, `${id} is being reassigned. Please wait for a new message.`, { opp: id });
      assignSpot(id);
    });
  }

  function override(id, { status, reason }) {
    return tx(() => {
      const o = getOpp(id);
      need(['Requested', 'In-Progress', 'Delivered'].includes(status), 'Choose a status.');
      need(o.status !== status, `It is already ${status}.`);
      need(o.status !== 'Closed', 'A closed opportunity cannot be reopened.');
      const why = required(reason, 'reason', 500);
      // No times, photos or quantities are filled in: they were not recorded, so closing it will still ask for proof.
      setOpp(id, { status });
      clearWaiting(id);
      addNote(o, `Admin set the status to ${status}. Reason: ${why}`);
      const t = `${id} is ${status}, set by the NGO admin.`;
      sayAll(o, { admin: `${t} Reason: ${why}`, donor: t, driver: t });
      audit('admin', `status ${status}`, `${id}: ${why}`);
    });
  }

  function remove(id, reason) {
    return tx(() => {
      const o = getOpp(id);
      const why = required(reason, 'reason', 500);
      const t = `${id} was deleted by the NGO admin.`;
      sayAll(o, { admin: `${t} Reason: ${why}`, donor: t, driver: t });
      for (const table of ['photos', 'approvals', 'counts', 'opportunities']) run(`DELETE FROM ${table} WHERE ${table === 'opportunities' ? 'id' : 'opportunity_id'}=?`, id);
      audit('admin', 'deleted', `${id}: ${why}`);
    });
  }

  // ---------- totals ----------
  function totals(since = 0) {
    const rows = all('SELECT * FROM opportunities WHERE created_at>=? OR closed_at>=?', since, since);
    const t = { estimated_kg: 0, estimated_people: 0, confirmed_kg: 0, confirmed_people: 0, without_proof: 0 };
    for (const o of rows) {
      if (o.created_at >= since) { t.estimated_kg += totalKg(JSON.parse(o.estimated_count)); t.estimated_people += o.people_fed_estimated || 0; }
      if (o.status === 'Closed' && o.closed_at >= since) {
        if (o.proof_status === 'Complete') { t.confirmed_kg += totalKg(JSON.parse(o.actual_count)); t.confirmed_people += o.people_fed_confirmed || 0; } else t.without_proof++;
      }
    }
    t.escalated = one('SELECT COUNT(DISTINCT COALESCE(opportunity_id, subject)) c FROM approvals WHERE created_at>=?', since).c;
    for (const k of ['estimated_kg', 'confirmed_kg']) t[k] = Math.round(t[k] * 10) / 10;
    return t;
  }
  function weeklyText() {
    const t = totals(now() - 7 * DAY);
    return `Weekly summary\nConfirmed food rescued: ${t.confirmed_kg} kg\nConfirmed people fed: ${t.confirmed_people}\nClosed without proof: ${t.without_proof}\nEscalated to you: ${t.escalated}`;
  }

  // ---------- timers ----------
  const missingText = (donorId) => gaps(JSON.parse(one('SELECT data FROM drafts WHERE donor_id=?', donorId).data)).join('; ');
  function escalateDraft(donorId, why) {
    const d = one('SELECT * FROM donors WHERE id=?', donorId);
    const draft = one('SELECT * FROM drafts WHERE donor_id=?', donorId);
    const r = JSON.parse(draft.data);
    const missing = draft.duplicate_of ? `whether this is a new batch or the same as ${draft.duplicate_of}` : missingText(donorId);
    run('UPDATE drafts SET escalated=1 WHERE donor_id=?', donorId);
    raise('incomplete', {
      subject: donorId, title: `incomplete food request from ${d.name} (${donorId})`,
      knows: `${r.items.length ? itemText(r.items.filter((i) => i.unit)) : 'No food items yet'}. Ready by ${time(r.ready_by)}, safe until ${time(r.safe_until)}. ${why}${d.phone ? ` Phone: ${d.phone}.` : ''}`,
      unknown: missing, options: [{ label: 'Remind the donor', effect: { type: 'remind', missing } }, { label: 'Set this request aside', effect: { type: 'drop' } }],
    });
  }
  function tick() {
    tx(() => {
      for (const d of all('SELECT * FROM drafts WHERE escalated=0 AND asked_at<=?', now() - rules.donor_reply_minutes * MIN)) escalateDraft(d.donor_id, `No reply in ${rules.donor_reply_minutes} minutes.`);
      for (const o of all("SELECT * FROM opportunities WHERE status='Requested' AND vehicle_id IS NOT NULL AND acked_at IS NULL AND ack_due<=?", now())) {
        setOpp(o.id, { ack_due: null });
        const other = all('SELECT * FROM vehicles WHERE available=1').filter((v) => !busy(v.id)).slice(0, 1);
        raise('no-ack', {
          opp: o.id, title: `no reply from the driver on ${o.id}`,
          knows: `${o.driver_name} has not accepted the pickup from ${o.donor_name} in ${rules.ack_minutes} minutes. The food is safe until ${time(o.safe_until)}.`,
          unknown: 'Whether the driver has seen the job.',
          options: [{ label: `Keep waiting for ${o.driver_name}`, effect: { type: 'continue' } }, ...other.map((v) => ({ label: `Give it to ${v.vehicle_number} (${v.driver})`, effect: { type: 'vehicle', id: v.id } }))],
        });
      }
      for (const o of all('SELECT * FROM opportunities WHERE choosing IS NOT NULL AND choosing_at<?', now() - CHOOSING_MS)) finishChoice(o, { option: null, why: 'the app was interrupted' });
      for (const o of all("SELECT * FROM opportunities WHERE status IN ('Requested','In-Progress') AND blocked=0 AND safe_until<?", now())) raiseLate(o);
      if (now() - Number(one("SELECT v FROM meta WHERE k='last_weekly'").v) >= 7 * DAY) {
        run("UPDATE meta SET v=? WHERE k='last_weekly'", String(now()));
        sayAdmin(weeklyText());
      }
      // A location that stops coming is no longer shown as live, and is deleted after a day.
      const quietSince = now() - rules.live_location_minutes * MIN;
      if (one('SELECT 1 FROM vehicles WHERE loc_live=1 AND loc_at<?', quietSince)) run('UPDATE vehicles SET loc_live=0 WHERE loc_live=1 AND loc_at<?', quietSince);
      for (const v of all('SELECT id FROM vehicles WHERE loc_at<?', now() - DAY)) forgetLocation(v.id);
      quietRun('DELETE FROM sessions WHERE expires_at<?', now());
      quietRun('DELETE FROM tries WHERE until<?', now());
    });
  }

  /** Runs the background checks. A failure is logged, and the next run tries again. */
  function safeTick() {
    try { tick(); quietRun("INSERT OR REPLACE INTO meta VALUES ('last_tick',?)", String(now())); } catch (e) { console.error(e); logs.record({ source: 'Background', action: 'background checks', message: e.message, detail: e.stack }); }
  }

  // ---------- chat ----------
  function problemChat(role, userId, text, opp, added) {
    const detail = text.replace(/^\s*(?:(?:please|hi|hello|hey|i|we|want|need|would|like|to|can|could|have|having|facing|there|is|are|'s|a|an|the|some|report|raise|log|problems?|issues?|complaints?|errors?|bugs?)\b[\s,.:!-]*)+/i, '');
    if (detail.length < 5) return { opp, text: 'What is the problem? Choose the button and describe it. It goes straight to the NGO admin.', actions: [{ type: 'report', label: 'Report a problem' }] };
    const r = logs.report(role, userId, { text, opportunity_id: opp });
    return { opp: r.opp || opp, dropPhotos: true, text: `I've sent this to the NGO admin as problem ${r.ref}. The answer will appear here.${added ? ' I can\'t attach photos to a problem, so I haven\'t kept that one.' : ''}` };
  }

  const HELLO = "I'm AnnSetu, the food rescue agent. ";
  const HELP = {
    donor: 'I can arrange a pickup for surplus food. Tell me the food with quantities, when it is ready and until when it is safe, for example: "25 kg biryani and 10 kg dal, ready by 2 pm, safe until 6 pm". You can also ask about your current and past requests, for example "who is collecting my food", "driver\'s phone number", "where is the driver", "my past requests" or "how much did I donate this month". If something is wrong, tell me the problem and I\'ll send it to the NGO admin.',
    driver: 'I can show your current job, record that you accept it, compare the food you collect with the donor\'s estimate, and record your pickup and delivery. When you collect the food, tell me the amounts, for example "collected 25 kg rice and 10 kg dal" or "same as estimated", answer the food check, and send a photo with the photo button. When you have handed it over, say "delivered" and send a photo. You can also ask about your current and past jobs, for example "where do I deliver", "when will I reach", "my past jobs" or "what did I deliver yesterday". If something is wrong, tell me the problem and I\'ll send it to the NGO admin.',
    admin: 'I can answer questions about the records, add donors, hunger spots and drivers, show what is waiting for you, track opportunities, prepare approvals and closures, and report totals and conversation costs. Try "phone of DN4", "which drivers are free", "where are the vehicles", "add a hunger spot", "add a driver", "what is pending", "status OPP0001" or "any errors or problems".',
  };
  const OUT_OF_SCOPE = 'I can only help with food rescue, so I can\'t answer that.';
  const statusLine = (o) => `${o.id}: ${o.status}. ${itemText(JSON.parse(o.actual_count || o.estimated_count))} from ${o.donor_name}${o.spot_name ? ` to ${o.spot_name}` : ', hunger spot not decided yet'}${o.driver_name ? `, ${o.driver_name}` : ''}.${openHolds(o.id).length ? ' Waiting for the NGO admin.' : ''}`;

  const STAGES = ['Requested', 'In-Progress', 'Delivered', 'Closed'];
  /** "the driver already took it", "mark it delivered": what the donor says has happened, as a status. Questions and "not yet" do not count. */
  function claimedStage(t) {
    if (/\?\s*$|^\s*(?:has|have|had|is|are|was|were|did|does|do|when|where|who|whom|what|which|how|why|will|can|could|if)\b(?!.*\b(?:mark|close)\b)/i.test(t) || /\b(?:not|never|nobody|no\s+one|yet|until|till|when|once|before|if|will|to\s+be|yesterday|today|(?:this|last)\s+(?:week|month|year))\b|n'?t\b/i.test(t)) return 0;
    if (/\bclose\s+(?:it|this|that|the|my|opp)\b|\bclose\s*[.!]*$|\b(?:is|was|been|already|mark\w*\b.{0,20})\s+(?:closed|completed?)\b/i.test(t)) return 3;
    if (/\bdelivered\b|\b(?:reached|dropped\s+(?:it\s+)?(?:off|at))\b/i.test(t)) return 2;
    return /\b(?:driver|he|she|they|someone|somebody|food|it|already|has|have|was|been)\b.{0,40}\b(?:collected|picked\s+(?:it\s+|(?:the\s+|my\s+)?food\s+)?up|took|taken)\b/i.test(t) ? 1 : 0;
  }
  const NOT_YET = ['the driver has not recorded the pickup', 'the driver has recorded the pickup, but not the delivery', 'the food is delivered, but the NGO admin has not closed it'];

  function donorChat(userId, p, text) {
    if (p.intent === 'problem') return problemChat('donor', userId, text, p.opportunity_id || one("SELECT id FROM opportunities WHERE donor_id=? AND status<>'Closed' ORDER BY n DESC", userId)?.id);
    const draft = one('SELECT * FROM drafts WHERE donor_id=?', userId);
    if (draft?.duplicate_of && ['yes', 'no'].includes(p.intent)) {
      const r = answerDuplicate(userId, p.intent === 'yes');
      return { opp: r.id || r.of, text: r.status === 'created' ? `Thank you. I've created it as a new batch: ${r.id}.` : r.status === 'dropped' ? `Understood. I won't create another one. ${r.of} continues.` : `I still need: ${r.missing.join('; ')}.` };
    }
    if (p.intent === 'request') {
      const data = draft && !draft.duplicate_of ? JSON.parse(draft.data) : { items: [], ready_by: null, safe_until: null, pickup_location: null };
      for (const i of cleanItems(p.items)) {
        const at = data.items.findIndex((x) => normName(x.food_item) === normName(i.food_item));
        if (at >= 0) data.items[at] = { ...data.items[at], ...i }; else data.items.push(i);
      }
      const open = data.items.filter((i) => i.unit && !isWeight(i.unit) && !i.servings);
      if (p.servings > 0 && open.length === 1) open[0].servings = p.servings;
      for (const k of ['ready_by', 'safe_until', 'pickup_location']) if (p[k]) data[k] = p[k];
      const r = submitRequest(userId, data);
      if (r.status === 'created') return { opp: r.id, text: `Your request is saved as ${r.id}.` };
      if (r.status === 'duplicate') return { pending: true, text: `This looks the same as ${r.of}, which is still open. Is it a new batch? Reply yes or no.`, actions: [{ type: 'duplicate', yes: true, label: 'Yes, new batch' }, { type: 'duplicate', yes: false, label: 'No, same food' }] };
      const askedBefore = draft && !draft.duplicate_of;
      run('INSERT INTO drafts (donor_id,data,asked_at) VALUES (?,?,?) ON CONFLICT(donor_id) DO UPDATE SET data=excluded.data, duplicate_of=NULL, asked_at=CASE WHEN drafts.duplicate_of IS NULL THEN drafts.asked_at ELSE excluded.asked_at END', userId, JSON.stringify(r.request), now());
      if (!askedBefore) return { pending: true, text: `To arrange the pickup I still need: ${r.missing.join('; ')}.` };
      if (!draft.escalated) escalateDraft(userId, 'I asked the donor once and some details are still missing.');
      return { pending: true, text: `Some details are still missing: ${r.missing.join('; ')}. I've sent your request to the NGO admin. You can still send the details here.` };
    }
    if ((['status', 'yes', 'no', 'other'].includes(p.intent) || /^\s*(?:please\s+)?(?:mark|close)\b/i.test(text)) && !draft) {
      const claimed = claimedStage(text), o = claimed && (p.opportunity_id ? one('SELECT * FROM opportunities WHERE donor_id=? AND id=?', userId, p.opportunity_id) : one("SELECT * FROM opportunities WHERE donor_id=? AND status<>'Closed' ORDER BY n DESC", userId));
      if (o && STAGES.indexOf(o.status) < claimed) return { opp: o.id, text: `My records don't show that. ${o.id} is still ${o.status}: ${NOT_YET[STAGES.indexOf(o.status)]}. I can't change this from your chat. If the records are wrong, say "report a problem" and what happened, and I'll send it to the NGO admin.` };
    }
    if (['status', 'where'].includes(p.intent) && draft && !p.opportunity_id && !one('SELECT 1 FROM opportunities WHERE donor_id=?', userId)) return donorFallback(userId, p, text, draft); // "just send the driver"
    if (p.intent === 'where') {
      const mine = p.opportunity_id ? all('SELECT * FROM opportunities WHERE donor_id=? AND id=?', userId, p.opportunity_id) : all("SELECT * FROM opportunities WHERE donor_id=? AND status IN ('Requested','In-Progress') ORDER BY n DESC LIMIT 5", userId);
      if (!mine.length) return { text: p.opportunity_id ? `I can't find ${p.opportunity_id} among your requests.` : 'You have no pickup under way right now.' };
      return { opp: mine[0].id, text: mine.map((o) => whereText(o, 'donor')).join('\n') };
    }
    if (p.intent === 'query' && p.query) return answerOwnQuestion({ ...p.query, mention: p.query.mention || p.opportunity_id }, { role: 'donor', rows: ownRecords('donor', userId), clock });
    if (p.intent === 'status') {
      const mine = all('SELECT * FROM opportunities WHERE donor_id=? ORDER BY n DESC LIMIT 5', userId);
      const asked = p.opportunity_id && mine.find((o) => o.id === p.opportunity_id);
      if (p.opportunity_id && !asked) return { text: `I can't find ${p.opportunity_id} among your requests.` };
      return { opp: asked?.id || mine[0]?.id, text: mine.length ? (asked ? [asked] : mine).map(statusLine).join('\n') : 'You have no food requests yet.' };
    }
    return donorFallback(userId, p, text, draft);
  }
  /** Nothing else fits. With a request half done, the agent says again what it still needs. */
  function donorFallback(userId, p, text, draft) {
    if (draft && !draft.duplicate_of && p.intent !== 'help') {
      const about = ['yes', 'no'].includes(p.intent) || /\b(?:(?:don'?t|do\s+not|can'?t|cannot)\s+(?:know|say|tell|remember)|(?:not|un)\s*sure|no\s+idea|send|come|just|someone|anyone|anytime|any\s+time|soon|later|asap|hurry|urgent\w*|pick\s?-?up|collect|driver|food)\b/i.test(text);
      return { pending: true, text: `${about ? "I can't arrange the pickup yet." : `${OUT_OF_SCOPE} About your pickup:`} I still need: ${missingText(userId)}. Even a safe estimate helps. If you can't find out, say "report a problem" and I'll ask the NGO admin to help.` };
    }
    return { text: p.intent === 'help' ? HELLO + HELP.donor : ['yes', 'no'].includes(p.intent) ? 'I have no question waiting for that answer. ' + HELP.donor : OUT_OF_SCOPE };
  }

  // ---------- the driver's count of the collected food ----------
  const estimateOf = (o) => JSON.parse(o.estimated_count);
  const collectedOf = (o) => JSON.parse(o.actual_count || o.estimated_count);
  const jobOf = (userId) => one("SELECT * FROM opportunities WHERE vehicle_id=? AND status IN ('Requested','In-Progress') ORDER BY n DESC", Number(userId));
  /** What the driver has said in chat so far. details: the food check before pickup, or { difference } before delivery. */
  function countOf(o) {
    const c = one('SELECT * FROM counts WHERE opportunity_id=? AND vehicle_id=?', o.id, o.vehicle_id);
    return c && { items: JSON.parse(c.items), confirmed: Boolean(c.confirmed), details: JSON.parse(c.details) };
  }
  const saveCount = (o, items, confirmed, details) => run('INSERT OR REPLACE INTO counts (opportunity_id,vehicle_id,items,confirmed,details,updated_at) VALUES (?,?,?,?,?,?)', o.id, o.vehicle_id, JSON.stringify(items), confirmed ? 1 : 0, JSON.stringify(details), now());

  const ASKED = {
    amounts: 'The agent asked how much was collected.', confirm: 'The agent showed the amounts and asked if they are right.', photo: 'The agent asked for a photo.',
    finish: 'The agent showed a summary and asked the driver to confirm the pickup.', delivered: 'The agent asked whether the food has been delivered, or for a delivery photo.',
  };
  /** The one thing the agent is waiting for before the pickup can be confirmed. */
  function pickupNeeds(o, c) {
    if (!c) return null;
    if (compareCount(estimateOf(o), c.items).missing.length) return 'amounts';
    const check = nextCheck(c.details), photo = waitingPhotos(o.id).length > 0;
    if (!check && photo) return 'finish'; // the summary also shows the amounts
    return !c.confirmed ? 'confirm' : check || 'photo';
  }
  /** What the reader needs to know: the foods, what is counted, and what the agent is waiting for. */
  function countingFor(userId) {
    const o = jobOf(userId);
    if (!o) return null;
    const c = countOf(o), pickup = o.status === 'Requested';
    const foods = (pickup ? estimateOf(o) : collectedOf(o)).map((e) => ({ food_item: e.food_item, quantity: e.quantity, unit: e.unit, counted: Boolean(c?.items.some((i) => normName(i.food_item) === normName(e.food_item))) }));
    return { stage: pickup ? 'pickup' : 'delivery', foods, asked: pickup ? pickupNeeds(o, c) : c ? 'delivered' : null };
  }
  const useForm = (o, items) => [{ type: 'pickup', id: o.id, items, label: 'Use the form' }];
  const photoCount = (n) => `${n} photo${n === 1 ? '' : 's'}`;
  const PHOTO_HOW = 'use the photo button next to the message box';
  const warnGap = (o, items) => (mismatchPercent(estimateOf(o), items) > rules.mismatch_percent ? `That is more than ${rules.mismatch_percent}% different, so after the pickup I'll ask the NGO admin to decide before you deliver.` : '');

  /** Collects the amounts, the food check and a photo, in any order, then confirms the pickup when the driver says yes to the summary. */
  function pickupChat(o, p, added) {
    if (openHolds(o.id).length || o.blocked) return { opp: o.id, text: 'Please wait: the NGO admin has a decision to make on this job.' };
    const estimated = estimateOf(o);
    const before = countOf(o) || { items: [], confirmed: false, details: {} };
    const asked = pickupNeeds(o, added ? null : countOf(o)); // a new photo is shown in the summary before anything is confirmed
    const answers = Object.fromEntries(Object.entries(cleanCheck(p.check)).filter(([k, v]) => before.details[k] !== v));
    const checking = Object.keys(answers).length > 0;
    const inList = (i) => normName(i.food_item) !== UNNAMED && estimated.some((e) => mergeCount([e], [], [i]).items[0]?.food_item === e.food_item);
    const said = cleanItems(p.items).filter((i) => i.unit && !(checking && !isWeight(i.unit) && !inList(i))); // "covered, in 3 boxes" is not an amount of food
    const only = (intent) => p.intent === intent && !said.length && !checking;

    if (only('no') && asked === 'confirm') return { opp: o.id, text: `What is the right amount? For example: "${estimated[0].food_item} 20 kg".` };
    if (only('no') && asked === 'finish') return { opp: o.id, text: 'What should I correct? Send the right amount, for example "' + `${estimated[0].food_item} 20 kg` + '", or the right food check answer, for example "not covered".' };
    const details = { ...before.details, ...answers };
    const { items, unclear } = said.length ? mergeCount(estimated, before.items, said) : { items: before.items, unclear: [] };
    const { lines, missing, same } = compareCount(estimated, items);
    const changed = JSON.stringify(items) !== JSON.stringify(before.items);
    const agreed = only('yes') && ['confirm', 'finish'].includes(asked);
    if (agreed && !items.some((i) => i.quantity > 0)) return { opp: o.id, text: 'There is no food to pick up in that count. Please contact the NGO admin, or send the right amounts.' };
    const confirmed = !unclear.length && !missing.length && (same || agreed || (before.confirmed && !changed));
    saveCount(o, items, confirmed, details);
    const total = waitingPhotos(o.id).length;
    const have = itemText(items.filter((i) => i.quantity > 0));

    if (agreed && asked === 'finish') {
      const { held } = pickup(o.vehicle_id, { id: o.id, items, checklist: details, photos: [] });
      return { opp: o.id, text: `I've recorded the pickup of ${have}, with ${photoCount(total)}. ${held ? 'Please don\'t deliver it until the NGO admin decides.' : 'When you have handed the food over, say "delivered" and send a photo here.'}` };
    }
    const reply = (...text) => ({ opp: o.id, text: [added && `Photo added. I have ${photoCount(total)} for this pickup.`, ...text].filter(Boolean).join('\n'), actions: useForm(o, items) });
    const noted = checking && `Noted: ${Object.keys(answers).map((k) => ({ type: answers.type, time_cooked: `time cooked: ${answers.time_cooked}`, held: `held hot or chilled: ${answers.held}`, covered: `covered: ${answers.covered}`, normal: `looks and smells normal: ${answers.normal}` })[k]).join('; ')}.`;
    const which = unclear.map((i) => `Which food is the ${itemText([{ ...i, food_item: '' }]).trim()}: ${i.among.join(' or ')}?`);
    if (!items.length) return reply(noted, `The donor estimated ${itemText(estimated)} for ${o.id}.`, ...(which.length ? which : ['How much did you collect? Give each food with its amount and unit, or reply "same as estimated".']));
    const compared = [`${o.id}, compared with the donor's estimate:`, ...lines];
    if (which.length) return reply(noted, ...compared, ...which);
    if (missing.length) return reply(noted, ...compared, `How much ${missing.join(' and ')} did you collect? You can also reply "same as estimated" or "missing".`);

    const step = pickupNeeds(o, countOf(o));
    if (step === 'finish') {
      const bad = badAnswers(details);
      return reply(`Please check ${o.id} before I confirm the pickup:`, ...lines, `Food check: ${checkText(details)}`, `Photos: ${total}`, warnGap(o, items),
        bad.length && `Because of the food check (${bad.join(', ')}), I'll ask the NGO admin to decide before you deliver.`, 'Reply yes to confirm the pickup, or send a correction.');
    }
    if (step === 'confirm') return reply(noted, ...compared, warnGap(o, items), 'Is this right? Reply yes, or send the correct amount.');
    const news = (!before.confirmed || changed) && [`Quantities confirmed for ${o.id}: ${have}.`, warnGap(o, items)].filter(Boolean).join('\n');
    if (step === 'photo') return reply(noted, news, `Now send a photo of the food: ${PHOTO_HOW}.`);
    return reply(noted, news, !Object.keys(details).length && 'Next is the food check. You can answer one question at a time, or all together, for example: "cooked 1 hour ago, held hot, covered, looks and smells normal".', CHECK[step].ask);
  }

  /** Delivery needs the driver's word that the food was handed over, and a photo. */
  function deliverChat(o, p, added) {
    const c = countOf(o); // there is one only while the agent is waiting for an answer about the delivery
    const total = waitingPhotos(o.id).length;
    const reply = (text) => ({ opp: o.id, text: [added && 'Photo added.', text].filter(Boolean).join(' '), actions: [{ type: 'deliver', id: o.id, label: 'Use the form' }] });
    if (p.intent === 'no') {
      run('DELETE FROM counts WHERE opportunity_id=?', o.id);
      const kept = usePhotos(o.id, 'pickup').length; // taken before the delivery, so it cannot be proof of it
      return { opp: o.id, text: `${o.id} is not marked as delivered.${kept ? ` I've kept ${photoCount(kept)} with the pickup photos.` : ''} When you have handed the food over, say "delivered" and send a photo.` };
    }
    const collected = collectedOf(o);
    const said = p.intent === 'deliver' ? mergeCount(collected, [], cleanItems(p.items).filter((i) => i.unit)).items : [];
    const differs = said.length > 0 && !compareCount(collected.filter((e) => said.some((i) => normName(i.food_item) === normName(e.food_item))), said).same;
    const difference = differs ? `The driver said ${itemText(said)} was delivered; ${itemText(collected)} was collected.` : said.length ? '' : c?.details.difference || '';
    const amounts = said.length ? itemText(said) : c?.details.amounts || itemText(collected);
    const told = p.intent === 'deliver' || p.intent === 'yes' || Boolean(c?.details.told);
    const settled = !difference || p.intent === 'yes' || Boolean(c?.details.settled && !differs);
    saveCount(o, [], false, { told, difference, settled, amounts });
    if (told && (openHolds(o.id).length || o.blocked)) return { opp: o.id, text: `Please hold the food: the NGO admin has to decide before it can be delivered, or has said not to deliver it.${total ? ' I\'ve kept your photo.' : ''}` };
    if (!told) return reply(`Have you handed over the food from ${o.id} to ${o.spot_name}? Reply yes to mark it as delivered, or no.`);
    if (!settled) return reply(`You collected ${itemText(collected)}, and you said ${amounts} was delivered. Reply yes if that is right, and I'll tell the NGO admin. If not, send the right amount.`);
    if (!total) return reply(`To mark ${o.id} as delivered, send a photo of the delivery: ${PHOTO_HOW}.`);
    if (now() > o.safe_until) raiseLate(o);
    if (openHolds(o.id).length || o.blocked) return { opp: o.id, text: 'Please hold the food: the NGO admin has to decide before it can be delivered, or has said not to deliver it. I\'ve kept your photo.' };
    deliver(o.vehicle_id, { id: o.id, photos: [] }, difference);
    return { opp: o.id, text: `I've recorded the delivery of ${amounts} to ${o.spot_name}, with ${photoCount(total)}.` };
  }

  /** "Does it match the estimate?", for the current job, or an earlier one of this driver's. */
  function compareChat(userId, p) {
    const mine = all('SELECT * FROM opportunities WHERE vehicle_id=? ORDER BY n DESC', Number(userId));
    const o = p.opportunity_id ? mine.find((x) => x.id === p.opportunity_id) : mine.find((x) => ['Requested', 'In-Progress'].includes(x.status)) || mine[0];
    if (!o) return { text: p.opportunity_id ? "I can't find that among your jobs." : 'You have no jobs on record yet.' };
    const estimated = estimateOf(o), c = countOf(o);
    const items = o.actual_count ? JSON.parse(o.actual_count) : c?.items;
    if (!items?.length) return { opp: o.id, text: `The donor estimated ${itemText(estimated)} for ${o.id}.${o.status === 'Requested' ? ' When you collect it, tell me the amounts and I\'ll compare them.' : ' No collected amount is on record.'}` };
    const r = compareCount(estimated, items);
    const waiting = !o.actual_count && !c.confirmed;
    return { opp: o.id, text: [`${o.id}, compared with the donor's estimate:`, ...r.lines, ...(waiting ? [r.missing.length ? `How much ${r.missing.join(' and ')} did you collect?` : 'Is this right? Reply yes, or send the correct amount.'] : [])].join('\n') };
  }

  /** added: how many photos came with this message. */
  function driverChat(userId, p, added = 0, text = '') {
    if (p.intent === 'problem') return problemChat('driver', userId, text, p.opportunity_id || jobOf(userId)?.id, added);
    const o = one("SELECT * FROM opportunities WHERE vehicle_id=? AND status IN ('Requested','In-Progress') ORDER BY n DESC", Number(userId));
    if (p.intent === 'help' && !added) return { opp: o?.id, text: HELLO + HELP.driver };
    if (p.intent === 'other' && !added) return { opp: o?.id, text: OUT_OF_SCOPE };
    if (p.intent === 'query' && p.query && !added) return answerOwnQuestion({ ...p.query, mention: p.query.mention || p.opportunity_id }, { role: 'driver', rows: ownRecords('driver', userId), clock });
    if (p.intent === 'compare' && !added) return compareChat(userId, p);
    if (!o) return { text: 'You have no job right now. I\'ll message you when a pickup is assigned.' };
    if (p.intent === 'where' && !added) return { opp: o.id, text: `${whereText(o, 'driver')}${jobLocation(o)?.fresh ? '' : ' To share it, choose "Share my live location" at the top of your page.'}` };
    const count = countOf(o);
    const open = o.status === 'Requested';
    // A photo with other words, such as "here it is", is just a photo.
    const intent = added && !['pickup', 'deliver', 'yes', 'no'].includes(p.intent) ? 'photo' : p.intent;
    if (!open && ['deliver', 'photo'].includes(intent)) return deliverChat(o, { ...p, intent }, added);
    if (count && ['yes', 'no'].includes(intent)) return open ? pickupChat(o, p, added) : deliverChat(o, p, added);
    if (open && (intent === 'photo' || (added && intent !== 'deliver'))) return pickupChat(o, { ...p, intent: intent === 'yes' ? 'photo' : intent }, added);
    if (!open && added && intent !== 'pickup') return deliverChat(o, { ...p, intent: 'photo' }, added);
    if (p.intent === 'no') return { opp: o.id, text: 'I have no question waiting for that answer. ' + HELP.driver };
    if (['ack', 'yes'].includes(p.intent)) {
      if (o.status !== 'Requested' || o.acked_at) return { opp: o.id, text: `${o.id} is already accepted.` };
      acknowledge(userId, o.id);
      return { opp: o.id, text: `Collect from ${o.donor_name}, ${o.pickup_location}.` };
    }
    if (p.intent === 'pickup') {
      if (open) return pickupChat(o, p, added);
      if (added) usePhotos(o.id, 'pickup');
      return { opp: o.id, text: `${added ? 'I\'ve added that to the pickup photos. ' : ''}${o.id} is already picked up: ${itemText(collectedOf(o))}. To correct the amounts, please contact the NGO admin.` };
    }
    if (p.intent === 'deliver') {
      return { opp: o.id, text: `${o.id} is not picked up yet. Please confirm the pickup first: tell me how much you collected.${added ? ' I haven\'t kept that photo. Please send it again when you deliver.' : ''}`, dropPhotos: true, actions: useForm(o, count?.items || []) };
    }
    return { opp: o.id, text: `${statusLine(o)} Pickup: ${o.pickup_location}. Safe until ${time(o.safe_until)}.` };
  }

  // ---------- questions about the records ----------
  /** Every table the admin can ask about. Passwords are only ever "Set" or "Not set". */
  function records() {
    const by = (x) => (x.created_by === 'agent' ? 'Agent' : 'Admin');
    const vehicles = all('SELECT id,vehicle_number,driver,phone,available,last_pincode,created_by,length(pass_hash)>0 AS has_password FROM vehicles ORDER BY id');
    return {
      donors: all('SELECT id,name,address,pincode,contact_name,phone,map_link,status,created_by,pass_hash IS NOT NULL AS has_password FROM donors ORDER BY rowid').map((d) => ({ ...d, added_by: by(d), password: d.has_password ? 'Set' : 'Not set' })),
      hunger_spots: all('SELECT id,name,address,pincode,people,contact_name,phone,map_link,status,created_by FROM hunger_spots ORDER BY rowid').map((s) => ({ ...s, added_by: by(s) })),
      vehicles: vehicles.map((v) => ({ key: v.id, vehicle_number: v.vehicle_number, driver: v.driver, phone: v.phone, last_pincode: v.last_pincode, availability: busy(v.id) ? 'On a job' : v.available ? 'Free' : 'Not available', added_by: by(v), password: v.has_password ? 'Set' : 'Not set' })),
      opportunities: all('SELECT * FROM opportunities ORDER BY n DESC').map((o) => ({
        id: o.id, status: o.status, food: itemText(JSON.parse(o.actual_count || o.estimated_count)), donor: o.donor_name, spot: o.spot_name, driver: o.driver_name, vehicle_number: vehicles.find((v) => v.id === o.vehicle_id)?.vehicle_number,
        pickup_location: o.pickup_location, pincode: o.donor_pincode, created_at: o.created_at, ready_by: o.food_ready_by, safe_until: o.safe_until, pickup_eta: o.pickup_eta, pickedup_at: o.pickedup_at, delivered_at: o.delivered_at, closed_at: o.closed_at,
        people_fed: o.people_fed_confirmed, proof: o.proof_status, reason: o.closure_reason, donor_id: o.donor_id, spot_ids: [o.hungerspot_id, o.second_spot_id], vehicle_id: o.vehicle_id,
      })),
      distances: all('SELECT a,b,km FROM distances ORDER BY a,b').map((d) => ({ from: d.a, to: d.b, km: d.km })),
    };
  }

  /** The driver a donor may contact. If the vehicle has a new driver since, that person's number is not theirs to see. */
  function donorsDriver(o) {
    const v = o.vehicle_id ? one('SELECT vehicle_number,driver,phone FROM vehicles WHERE id=?', o.vehicle_id) : null;
    return { driver: o.driver_name, vehicle_number: v?.vehicle_number, driver_phone: v && v.driver === o.driver_name ? v.phone : null };
  }
  /** A donor's requests or a driver's jobs, and nobody else's. */
  function ownRecords(role, userId) {
    const mine = role === 'donor' ? all('SELECT * FROM opportunities WHERE donor_id=? ORDER BY n DESC', userId) : all('SELECT * FROM opportunities WHERE vehicle_id=? ORDER BY n DESC', Number(userId));
    return mine.map((o) => {
      const items = JSON.parse(o.actual_count || o.estimated_count);
      const drops = [o.hungerspot_id, o.second_spot_id].filter(Boolean).map((s) => one('SELECT name,address,pincode,map_link,contact_name,phone FROM hunger_spots WHERE id=?', s)).filter(Boolean);
      const each = (f) => drops.map(f).filter(Boolean).join(' and ');
      return {
        id: o.id, status: o.status, food: itemText(items), kg: totalKg(items), spot: o.spot_name, spots: drops.map((s) => s.name), pickup_location: o.pickup_location,
        created_at: o.created_at, ready_by: o.food_ready_by, safe_until: o.safe_until, pickup_eta: o.pickup_eta, pickedup_at: o.pickedup_at, delivered_at: o.delivered_at, closed_at: o.closed_at, people_fed: o.people_fed_confirmed,
        ...(role === 'donor' ? donorsDriver(o)
          : { donor: o.donor_name, pickup_map: o.pickup_map, drop_address: each((s) => `${s.address} ${s.pincode}`), spot_map: each((s) => s.map_link), spot_contact: each((s) => s.contact_name), spot_phone: each((s) => s.phone) }),
      };
    });
  }

  // ---------- adding a donor, hunger spot or driver by chat ----------
  const ADDING = {
    donor: { label: 'donor', fields: ['name', 'address', 'pincode', 'contact_name', 'phone', 'map_link'] },
    spot: { label: 'hunger spot', fields: ['name', 'address', 'pincode', 'people', 'contact_name', 'phone', 'map_link'] },
    vehicle: { label: 'driver', fields: ['vehicle_number', 'driver', 'phone', 'last_pincode', 'available'] },
  };
  const OPTIONAL = ['contact_name', 'phone', 'map_link', 'last_pincode'];
  const SAME = { name: 'driver', contact_name: 'driver', pincode: 'last_pincode' }; // what these mean when adding a driver
  const FIELD_NAME = { name: 'Name', address: 'Address', pincode: 'Pincode', people: 'People to be fed', contact_name: 'Contact person', phone: 'Phone', map_link: 'Google Maps link', vehicle_number: 'Vehicle number', driver: 'Driver name', last_pincode: 'Last known pincode', available: 'Available for pickups' };
  const ASK = {
    name: (l) => `What is the name of the ${l}?`, address: () => 'What is the full address? You can include the pincode.', pincode: () => 'What is the 6-digit pincode?',
    people: () => 'How many people need food there?', contact_name: () => 'Who is the contact person? You can include their phone number, or skip this.',
    phone: () => 'What is the contact phone number? You can skip this.', map_link: () => 'Do you have a Google Maps link? You can paste it, or skip this.',
    vehicle_number: () => 'What is the complete vehicle number? For example TS00ZZ1001.', driver: () => 'What is the driver\'s name? You can include their phone number.',
    last_pincode: () => 'Which 6-digit pincode is the driver usually in? You can skip this.', available: () => 'Is the driver available for pickups now?',
  };
  const CLEAN = {
    name: (v) => required(v, 'name', 120), address: (v) => required(v, 'address', 300), pincode: pin, map_link: link, contact_name: (v) => required(v, 'contact person', 80),
    people: (v) => { const n = Number(v); need(Number.isInteger(n) && n > 0, 'Enter how many people need food, as a whole number.'); return n; },
    phone: (v) => { const s = str(v, 20); need(/^[+\d\s()-]+$/.test(s) && s.replace(/\D/g, '').length >= 8, 'Enter a phone number with at least 8 digits, or skip this.'); return s; },
    vehicle_number: (v) => { const num = plate(v); need(!one('SELECT 1 FROM vehicles WHERE vehicle_number=?', num), `${num} is already on record. Give me a different vehicle number, or say cancel.`); return num; },
    driver: (v) => required(v, 'driver name', 80), last_pincode: pin, available: (v) => { need([true, false, 'yes', 'no'].includes(v), 'Please answer yes or no: is the driver available for pickups now?'); return v === true || v === 'yes'; },
  };
  const ADDING_MS = HOUR; // after this, a forgotten question no longer catches the next message
  const saveAdding = (a) => (a ? run("INSERT OR REPLACE INTO meta VALUES ('adding', ?)", JSON.stringify(a)) : run("DELETE FROM meta WHERE k='adding'"));
  function getAdding() { const r = one("SELECT v FROM meta WHERE k='adding'"); const a = r && JSON.parse(r.v); return a && now() - a.at < ADDING_MS ? a : null; }
  const nextField = (a) => ADDING[a.kind].fields.find((f) => a.data[f] === undefined);

  function alreadyThere(a) {
    const digits = (s) => String(s || '').replace(/\D/g, '').slice(-10);
    const name = a.data.name ?? a.data.driver;
    const same = all({ donor: 'SELECT id,name,phone FROM donors', spot: 'SELECT id,name,phone FROM hunger_spots', vehicle: 'SELECT vehicle_number id,driver name,phone FROM vehicles' }[a.kind]).filter((x) => normName(x.name) === normName(name) || (a.data.phone && digits(x.phone) === digits(a.data.phone)));
    return same.length ? `\nPlease check: ${same.map((x) => `${x.name} (${x.id})`).join(', ')} is already on record with the same name or phone number.` : '';
  }
  /** Saves where we are and asks the next question, or shows the summary to confirm. */
  function askNext(a, before = '', only = false) {
    const { label, fields } = ADDING[a.kind];
    const f = nextField(a);
    a.asked = f || 'confirm'; a.turn += 1; a.at = now();
    saveAdding(a);
    const button = (text, l) => ({ type: 'say', id: `${a.started}-${a.turn}`, text, label: l });
    const lead = before ? `${before}${only ? '' : '\n'}` : '';
    if (f) return { text: lead + (only ? '' : ASK[f](label)), actions: [...(f === 'available' ? [button('yes', 'Yes, available'), button('no', 'Not now')] : OPTIONAL.includes(f) ? [button('skip', 'Skip')] : []), button('cancel', 'Cancel')] };
    return {
      text: `${lead}Please check this new ${label}:\n${fields.map((x) => `${FIELD_NAME[x]}: ${typeof a.data[x] === 'boolean' ? (a.data[x] ? 'Yes' : 'No') : a.data[x] ?? 'Not given'}`).join('\n')}${alreadyThere(a)}\nShall I create it? To correct something, say for example "change phone to 98000 00000".`,
      actions: [button('yes', `Create this ${label}`), button('cancel', 'Cancel')],
    };
  }
  function createPlace(a) {
    saveAdding(null);
    if (a.kind === 'vehicle') {
      saveVehicle(a.data, 'agent');
      const { id } = one('SELECT id FROM vehicles WHERE vehicle_number=?', a.data.vehicle_number);
      return { text: `I've added ${a.data.driver} with vehicle ${a.data.vehicle_number}. To sign in, the driver needs a setup code to choose a password.${a.data.available ? '' : ' They get no pickups until you mark them available on the Vehicles and drivers tab.'}`,
        actions: [{ type: 'driver-code', id, label: 'Get a setup code' }] };
    }
    if (a.kind === 'donor') {
      const { id } = saveDonor(a.data, 'agent');
      return { text: `I've created ${a.data.name} as ${id}. It stays in Requested until you approve it. To sign in, the donor needs a setup code to choose a password.`,
        actions: [{ type: 'donor-status', id, status: 'Approved', label: `Approve ${id}` }, { type: 'donor-code', id, label: 'Get a setup code' }] };
    }
    const { id } = saveSpot(a.data, 'agent');
    return { text: `I've created ${a.data.name} as ${id}. It gets food only after you check it and approve it.`, actions: [{ type: 'spot-status', id, status: 'In-Progress', label: `Start checking ${id}` }] };
  }
  /** Returns the reply, or null when the message is about something else. */
  function addByChat(p) {
    const kind = { add_donor: 'donor', add_spot: 'spot', add_vehicle: 'vehicle' }[p.intent];
    let a = getAdding();
    if (!a) {
      if (['answer', 'skip', 'change', 'yes', 'cancel'].includes(p.intent)) return { text: `I have no question waiting for that answer. ${HELP.admin}` };
      if (!kind) return null;
      a = { kind, data: {}, started: now(), turn: 0 };
    } else if (kind && kind !== a.kind) return askNext(a, `I'm still adding a ${ADDING[a.kind].label}${a.data.name || a.data.driver ? `, ${a.data.name || a.data.driver}` : ''}. Let's finish that first, or say cancel.`);
    else if (!kind && !['answer', 'skip', 'change', 'yes', 'cancel'].includes(p.intent)) return null;

    if (p.intent === 'cancel') { saveAdding(null); return { text: `Cancelled. No ${ADDING[a.kind].label} was created.` }; }
    if (a.kind === 'vehicle') {
      p = { ...p, place: { ...p.place }, field: SAME[p.field] || p.field };
      for (const [from, to] of Object.entries(SAME)) p.place[to] ??= p.place[from];
      if (a.asked === 'available' && p.intent === 'yes') p.place.available ??= true;
    }
    if (p.intent === 'yes' && !nextField(a) && a.asked === 'confirm') {
      try { if (a.kind === 'vehicle') CLEAN.vehicle_number(a.data.vehicle_number); return createPlace(a); } catch (e) { // added on the form in the meantime
        if (!(e instanceof UserError)) throw e;
        delete a.data.vehicle_number;
        return askNext(a, e.message, true);
      }
    }
    const wrong = [];
    for (const f of ADDING[a.kind].fields) {
      const v = p.place?.[f];
      if (v === undefined || v === null || v === '') continue;
      try { a.data[f] = CLEAN[f](v); } catch (e) { if (!(e instanceof UserError)) throw e; wrong.push([f, e.message]); }
    }
    if (p.intent === 'skip' && a.asked !== 'confirm') {
      if (OPTIONAL.includes(a.asked)) a.data[a.asked] = null;
      else wrong.push([a.asked, `I need this one to create the ${ADDING[a.kind].label}. ${ASK[a.asked](ADDING[a.kind].label)}`]);
    }
    if (p.intent === 'change') {
      if (!p.field || !ADDING[a.kind].fields.includes(p.field)) return askNext(a, 'What should I change? Say for example "change address to 12 Main Road", or say yes to create it.');
      delete a.data[p.field];
    }
    const f = nextField(a);
    return askNext(a, wrong.map(([, m]) => m).join(' ') || (kind && !a.turn ? `I'll add a new ${ADDING[a.kind].label}.` : ''), wrong.length === 1 && wrong[0][0] === f);
  }

  function adminChat(p, about, text) {
    const added = addByChat(p);
    if (added) return added;
    const r = adminAnswer(p, about, text);
    const a = getAdding();
    if (!a) return r;
    const q = askNext(a, `${r.text}\n\nWe are still adding a ${ADDING[a.kind].label}.`);
    return { ...r, text: q.text, actions: [...(r.actions || []), ...q.actions] };
  }

  function namedVehicle(text) {
    const squeezed = text.toUpperCase().replace(/[^A-Z0-9]/g, ''), words = ` ${normName(text)} `;
    return all('SELECT * FROM vehicles').find((v) => squeezed.includes(v.vehicle_number) || words.includes(` ${normName(v.driver)} `));
  }
  function whereAdmin(o, text) {
    const v = namedVehicle(text);
    if (v) {
      const job = jobOf(v.id), p = position(v);
      if (job) return { opp: job.id, text: whereText(job, 'admin') };
      return { text: !p ? `${v.driver} (${v.vehicle_number}) is not sharing a live location. Last known pincode: ${v.last_pincode || 'not known'}.` : `${v.driver} (${v.vehicle_number}) has no job now. ${p.fresh ? 'The live location was updated' : 'The live location has stopped. It was last updated'} at ${time(p.at)}.`, actions: p ? [{ type: 'tab', tab: 'vehicles', label: 'Open vehicles' }] : [] };
    }
    if (o) return { opp: o.id, text: whereText(o, 'admin') };
    const jobs = all("SELECT * FROM opportunities WHERE vehicle_id IS NOT NULL AND status IN ('Requested','In-Progress') ORDER BY n DESC LIMIT 10");
    const free = all('SELECT * FROM vehicles').filter((x) => isFresh(x) && !busy(x.id));
    const lines = [...jobs.map((x) => whereText(x, 'admin')), ...(free.length ? [`Free and sharing a live location: ${free.map((x) => `${x.driver} (${x.vehicle_number})`).join(', ')}.`] : [])];
    return { text: lines.join('\n') || 'No vehicle is on a job or sharing a live location now.', actions: [{ type: 'tab', tab: 'vehicles', label: 'Open vehicles' }] };
  }

  function adminAnswer(p, about, text) {
    const id = p.opportunity_id || about || null;
    const o = id ? one('SELECT * FROM opportunities WHERE id=?', id) : null;
    if (id && !o && ['status', 'close', 'cost'].includes(p.intent)) return { text: `${id} is not on record.` };
    const at = { opp: o?.id };
    if (['query', 'summary', 'status', 'other'].includes(p.intent) && !p.opportunity_id) {
      const q = readReportQuestion(text, clock.date(now()), (s) => namedIn(s, records()));
      if (q && (!about || q.period)) return reports.answer(q); // with a rescue chosen and no dates given, the question is about that rescue
    }
    switch (p.intent) {
      case 'where': return whereAdmin(o, text);
      case 'query':
        if (/^\s*where(?:'?s|\s+is)\b/i.test(text) && namedVehicle(text)) return whereAdmin(null, text);
        return answerQuestion(p.query || { text }, { data: records(), clock, about });
      case 'pending': {
        const a = all("SELECT * FROM approvals WHERE status='open' ORDER BY id");
        const d = all("SELECT id,name FROM donors WHERE status IN ('Requested','Pending')");
        const s = all("SELECT id,name,status FROM hunger_spots WHERE status IN ('Requested','Pending','In-Progress')");
        const lines = [...a.map((x) => `Decision: ${x.title}`), ...d.map((x) => `Donor registration: ${x.name} (${x.id})`), ...s.map((x) => `Hunger spot: ${x.name} (${x.id}), ${x.status}`)];
        return { ...at, text: lines.length ? `Waiting for you:\n${lines.join('\n')}` : 'Nothing is waiting for you.', actions: a.length ? [{ type: 'tab', tab: 'approvals', label: 'Open approvals' }] : [] };
      }
      case 'approve': {
        const donor = p.target_id && one('SELECT * FROM donors WHERE id=?', p.target_id);
        const spot = p.target_id && one('SELECT * FROM hunger_spots WHERE id=?', p.target_id);
        if (donor) return { ...at, text: donor.status === 'Approved' ? `${donor.name} is already approved.` : `${donor.name} (${donor.id}), ${donor.address}, ${donor.pincode}. Approve this donor?`, actions: donor.status === 'Approved' ? [] : [{ type: 'donor-status', id: donor.id, status: 'Approved', label: `Approve ${donor.id}` }] };
        if (spot) {
          const next = spot.status === 'In-Progress' ? 'Approved' : 'In-Progress';
          return { ...at, text: spot.status === 'Approved' ? `${spot.name} is already approved.` : `${spot.name} (${spot.id}), ${spot.people} people, is ${spot.status}. The next step is ${next}.`, actions: spot.status === 'Approved' ? [] : [{ type: 'spot-status', id: spot.id, status: next, label: `Move ${spot.id} to ${next}` }] };
        }
        return { ...at, text: 'Tell me which one, for example "approve DN4", or open the decisions waiting for you.', actions: [{ type: 'tab', tab: 'approvals', label: 'Open approvals' }] };
      }
      case 'close':
        if (!o) return { text: 'Which opportunity should be closed? For example "close OPP0001".' };
        if (o.status === 'Closed') return { ...at, text: `${o.id} is already closed.` };
        return { ...at, text: proofGaps(o).length ? `${o.id} has no ${proofGaps(o).join(', no ')}. Closing it needs a reason, and it won't count in the confirmed totals.` : `${o.id} has full proof. Check it and confirm the closure.`, actions: [{ type: 'opportunity', id: o.id, label: 'Check and close' }] };
      case 'cost': {
        if (o) return { ...at, text: costText(o.id) };
        const t = one('SELECT COALESCE(SUM(input_tokens+output_tokens),0) k, COALESCE(SUM(cost_usd),0) c FROM usage');
        return { text: `All conversations so far: ${t.k.toLocaleString('en-IN')} tokens, ${usd(t.c)}. The Costs tab shows each opportunity.`, actions: [{ type: 'tab', tab: 'costs', label: 'Open costs' }] };
      }
      case 'health': return { ...at, text: logs.summary(), actions: [{ type: 'tab', tab: 'logs', label: 'Open logs' }] };
      case 'summary': return { ...at, text: weeklyText(), actions: [{ type: 'tab', tab: 'reports', label: 'Open reports' }] };
      case 'status': {
        const list = o ? [o] : all("SELECT * FROM opportunities WHERE status<>'Closed' ORDER BY n DESC LIMIT 10");
        return { ...at, text: list.length ? list.map(statusLine).join('\n') : 'There are no open opportunities.' };
      }
      default: {
        if (p.intent === 'help') return { ...at, text: HELLO + HELP.admin };
        const data = records();
        return namesRecord(text, data) ? answerQuestion({ text }, { data, clock, about }) : { ...at, text: OUT_OF_SCOPE };
      }
    }
  }

  async function chat(role, userId, rawText, { about, photos = [] } = {}) {
    const sent = role === 'driver' && Array.isArray(photos) ? photos : [];
    const text = sent.length ? str(rawText, 2000) : required(rawText, 'message', 2000);
    need(sent.length <= MAX_PHOTOS, `Send up to ${MAX_PHOTOS} photos.`);
    need(!sent.length || jobOf(userId), 'You have no job right now, so there is nothing to add a photo to.');
    const draft = role === 'donor' ? one('SELECT * FROM drafts WHERE donor_id=?', userId) : null;
    const context = draft ? (draft.duplicate_of ? 'The agent asked whether this is a new batch.' : `The agent asked the donor for: ${missingText(userId)}. Items so far: ${itemText(JSON.parse(draft.data).items.filter((i) => i.unit)) || 'none'}`) : '';
    const a = role === 'admin' ? getAdding() : null;
    const adding = a && { kind: a.kind, asked: a.asked };
    const counting = role === 'driver' ? countingFor(userId) : null;
    const known = counting ? `${counting.stage === 'delivery' ? 'The driver has picked up the food and is delivering it.' : 'The driver is collecting food.'} ${CHECK[counting.asked] ? `The agent asked: ${CHECK[counting.asked].ask}` : ASKED[counting.asked] || 'The agent has not asked anything.'} The donor's estimate, or the amounts collected if it is picked up, and what is counted so far: ${JSON.stringify(counting)}` : a ? `The agent is adding a new ${ADDING[a.kind].label} and asked for: ${a.asked}. Details so far: ${JSON.stringify(a.data)}` : role === 'admin' && about ? `The admin picked the opportunity ${str(about, 20)}. "The driver", "the donor" or "it" without a name refers to that opportunity.` : context;
    const { parsed, usage, problem } = !text ? { parsed: { intent: 'photo', items: [], check: {} } } : await reader.read({ role, text, now: now(), context: known, adding, counting });
    if (problem) logs.record({ level: 'Warning', source: reader.name, role, user: userId, action: 'chat', message: problem });
    return tx(() => {
      say(role, userId, text, { sender: 'user' });
      const typed = Number(one('SELECT last_insert_rowid() id').id);
      let ids = [];
      if (sent.length) {
        const o = jobOf(userId);
        need(o, 'You have no job right now, so there is nothing to add a photo to.');
        need(waitingPhotos(o.id).length + sent.length <= MAX_PHOTOS, `You can send up to ${MAX_PHOTOS} photos for one pickup or delivery.`);
        ids = sent.map((p) => savePhoto(o, 'waiting', p, o.driver_name));
      }
      const r = role === 'donor' ? donorChat(userId, parsed, text) : role === 'driver' ? driverChat(userId, parsed, ids.length, text) : adminChat(parsed, about && one('SELECT id FROM opportunities WHERE id=?', about)?.id, text);
      if (r.opp) run('UPDATE messages SET opportunity_id=? WHERE id=?', r.opp, typed);
      if (r.dropPhotos) for (const id of ids.splice(0)) run('DELETE FROM photos WHERE id=?', id);
      if (ids.length) run('UPDATE messages SET photos=? WHERE id=?', JSON.stringify(ids), typed);
      say(role, userId, r.text, { opp: r.opp, actions: r.actions });
      const u = usage || reader.estimate(text, r.text);
      if (text) run('INSERT INTO usage (persona,user_id,opportunity_id,pending,mode,model,input_tokens,output_tokens,cost_usd,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
        role, String(userId), r.opp || null, r.pending ? 1 : 0, u.mode, u.model, u.input, u.output, u.cost, now());
      return { text: r.text };
    });
  }

  // ---------- what each page may see ----------
  const messagesFor = (role, userId) => all('SELECT * FROM (SELECT * FROM messages WHERE role=? AND user_id=? ORDER BY id DESC LIMIT 150) ORDER BY id', role, String(userId))
    .map((m) => ({ id: m.id, sender: m.sender, text: m.text, opportunity_id: m.opportunity_id, photos: JSON.parse(m.photos), actions: JSON.parse(m.actions), at: m.created_at }));
  const view = (o) => ({
    id: o.id, status: o.status, donor_name: o.donor_name, pickup_location: o.pickup_location, pickup_map: o.pickup_map, spot_name: o.spot_name,
    vehicle_number: o.vehicle_id ? one('SELECT vehicle_number n FROM vehicles WHERE id=?', o.vehicle_id)?.n : null, driver_name: o.driver_name,
    estimated: JSON.parse(o.estimated_count), actual: o.actual_count ? JSON.parse(o.actual_count) : null, ready_by: o.food_ready_by, safe_until: o.safe_until,
    pickup_eta: o.pickup_eta, drop_eta: o.drop_eta, late: isLate(o), acked_at: o.acked_at, pickedup_at: o.pickedup_at, delivered_at: o.delivered_at, closed_at: o.closed_at, created_at: o.created_at,
    people_fed: o.people_fed_confirmed, photos: photosOf(o.id), waiting: openHolds(o.id).length > 0, blocked: Boolean(o.blocked),
  });

  function donorState(id) {
    const d = one('SELECT id,name,address,pincode FROM donors WHERE id=?', id);
    const draft = one('SELECT duplicate_of FROM drafts WHERE donor_id=?', id);
    const mine = all('SELECT * FROM opportunities WHERE donor_id=? ORDER BY n DESC', id);
    return { me: d, opportunities: mine.map(view), live: jobLocations(mine), duplicate_of: draft?.duplicate_of || null, messages: messagesFor('donor', id) };
  }
  function driverState(id) {
    const v = one('SELECT id,vehicle_number,driver,sharing FROM vehicles WHERE id=?', Number(id));
    const mine = all('SELECT * FROM opportunities WHERE vehicle_id=? ORDER BY n DESC LIMIT 30', Number(id));
    const jobs = mine.map((o) => ({
      ...view(o), counted: o.status === 'Requested' ? countOf(o) : null, waiting_photos: waitingPhotos(o.id).length, drops: [o.hungerspot_id, o.second_spot_id].filter(Boolean).map((s) => one('SELECT name,address,pincode,map_link,contact_name,phone FROM hunger_spots WHERE id=?', s)),
    }));
    return { me: v, jobs, live: jobLocations(mine), messages: messagesFor('driver', id) };
  }
  function adminState() {
    return {
      default_password: Boolean(one('SELECT 1 FROM admins WHERE is_default=1')),
      reader: reader.mode, alerts: logs.counts(),
      approvals: all('SELECT * FROM approvals ORDER BY id DESC LIMIT 100').map((a) => ({ ...a, options: JSON.parse(a.options).map((o) => o.label) })),
      donors: all('SELECT id,name,address,pincode,map_link,status,contact_name,phone, pass_hash IS NOT NULL AS has_password, created_by FROM donors ORDER BY rowid'),
      spots: all('SELECT * FROM hunger_spots ORDER BY rowid'),
      vehicles: all('SELECT id,vehicle_number,driver,phone,available,last_pincode, length(pass_hash)>0 AS has_password, created_by FROM vehicles ORDER BY id').map((v) => ({ ...v, busy: busy(v.id) })),
      distances: all('SELECT * FROM distances ORDER BY a,b'),
      opportunities: all('SELECT * FROM opportunities ORDER BY n DESC').map((o) => ({ ...view(o), donor_id: o.donor_id, choosing: Boolean(o.choosing), spot_by: o.spot_by, driver_by: o.driver_by, choice_reason: o.choice_reason, spot_people: o.spot_people, notes: o.notes, proof_status: o.proof_status, closure_reason: o.closure_reason, duplicate_of: o.duplicate_of, people_estimated: o.people_fed_estimated, food_now: available(JSON.parse(o.actual_count || o.estimated_count)), proof_missing: proofGaps(o), cost: costOf(o.id) })),
      live: { jobs: jobLocations(all("SELECT * FROM opportunities WHERE status IN ('Requested','In-Progress')")), vehicles: Object.fromEntries(all('SELECT * FROM vehicles').map((v) => [v.id, position(v)]).filter(([, p]) => p)) },
      totals: totals(), messages: messagesFor('admin', 'admin'),
    };
  }

  function photo(id, who) {
    const p = one('SELECT p.*, o.donor_id, o.vehicle_id FROM photos p JOIN opportunities o ON o.id=p.opportunity_id WHERE p.id=?', id);
    const allowed = p && (who.admin || (who.donor === p.donor_id && p.stage !== 'waiting') || (who.driver && Number(who.driver) === p.vehicle_id));
    need(allowed, 'Photo not found.', 404);
    return p;
  }

  // ---------- sign-in ----------
  const SESSION_MS = 8 * HOUR;
  function login(role, user, password) {
    let id = null, ok = false;
    if (role === 'admin') { const a = one('SELECT * FROM admins WHERE username=?', str(user, 40)); ok = checkPassword(password, a?.pass_hash); id = a?.username; }
    if (role === 'donor') {
      const d = one('SELECT * FROM donors WHERE id=?', str(user, 10).toUpperCase());
      ok = checkPassword(password, d?.pass_hash); id = d?.id;
      if (ok) need(d.status === 'Approved', d.status === 'Rejected' ? 'Your registration was not approved. Please contact the NGO.' : 'Your registration is waiting for the NGO admin to approve it.', 403);
    }
    if (role === 'driver') { const v = one('SELECT * FROM vehicles WHERE vehicle_number=?', normalizeVehicle(user)); ok = checkPassword(password, v?.pass_hash); id = v?.id; }
    need(ok, 'The user ID or password is not right.', 401);
    const token = newToken();
    quietRun('INSERT INTO sessions VALUES (?,?,?,?)', sha256(token), role, String(id), now() + SESSION_MS);
    quietRun('INSERT INTO audit (who,action,detail,created_at) VALUES (?,?,?,?)', role === 'driver' ? normalizeVehicle(user) : String(id), 'signed in', '', now());
    quietRun("DELETE FROM audit WHERE action='signed in' AND created_at<?", now() - 30 * DAY);
    return token;
  }
  function session(role, token) {
    if (!token) return null;
    const s = one('SELECT * FROM sessions WHERE token_hash=? AND role=? AND expires_at>?', sha256(token), role, now());
    if (!s) return null;
    if (role === 'donor' && one('SELECT status FROM donors WHERE id=?', s.user_id)?.status !== 'Approved') return null;
    return s.user_id;
  }
  /** A sign-in problem is logged with the account only if it exists: people sometimes type a password in the wrong box. */
  function signInProblem(role, account, message, action = 'sign in') {
    const id = role === 'driver' ? one('SELECT id FROM vehicles WHERE vehicle_number=?', normalizeVehicle(account))?.id : role === 'donor' ? one('SELECT id FROM donors WHERE id=?', str(account, 10).toUpperCase())?.id : one('SELECT username FROM admins WHERE username=?', str(account, 40))?.username;
    logs.record({ level: 'Warning', source: 'Sign-in', role, user: id ?? null, action, message: id === undefined ? `${message} The account name was not recognised.` : message });
  }
  // Kept in the database, so a restart does not hand out fresh tries.
  const tries = (k) => one('SELECT n FROM tries WHERE k=? AND until>?', k, now())?.n ?? 0;
  const addTry = (k) => quietRun('INSERT OR REPLACE INTO tries VALUES (?,?,COALESCE((SELECT until FROM tries WHERE k=? AND until>?),?))', k, tries(k) + 1, k, now(), now() + 15 * MIN);
  const clearTries = (k) => quietRun('DELETE FROM tries WHERE k=?', k);
  /** One more practice chat? At most 20 from one address in 15 minutes and 100 a day, so that practice can never use up the space the real app needs. */
  function allowPractice(ip) {
    const key = `practice:${ip}`, today = clock.date(now()), last = one("SELECT v FROM meta WHERE k='practice'")?.v.split(' ') ?? [];
    const n = last[0] === today ? Number(last[1]) : 0;
    if (tries(key) >= 20 || n >= 100) return false;
    addTry(key);
    quietRun("INSERT OR REPLACE INTO meta VALUES ('practice',?)", `${today} ${n + 1}`);
    return true;
  }
  const logout = (token) => quietRun('DELETE FROM sessions WHERE token_hash=?', sha256(token || ''));
  function adminPassword({ current, password }) {
    const a = one("SELECT * FROM admins WHERE username='admin'");
    need(checkPassword(current, a.pass_hash), 'The current password is not right.', 401);
    need(String(password || '').length >= 10, 'Use a new password of at least 10 characters.');
    run("UPDATE admins SET pass_hash=?, is_default=0 WHERE username='admin'", hashPassword(password));
    run("DELETE FROM sessions WHERE role='admin'");
    audit('admin', 'password changed');
  }

  return {
    registerDonor, donorSetPassword, tries, addTry, clearTries, allowPractice, login, session, logout, adminPassword, chat, tick, photo, version, donorState, driverState, adminState,
    submitRequest, answerDuplicate, acknowledge, pickup, deliver, saveDonor, setDonorStatus, donorSetupCode, saveSpot, setSpotStatus,
    saveVehicle, driverSetupCode, driverSetPassword, saveDistance, decide, close, override, remove, rematch, settle, costOf, totals, weeklyText, reportFor,
    sendWeekly: () => sayAdmin(weeklyText()),
    shareLocation, stopLocation, safeTick, record: logs.record, signInProblem, logsView: logs.view, markChecked: logs.markChecked,
    report: (role, me, b) => tx(() => { const { ref, opp } = logs.report(role, me, b); say(role, me, `Your problem is with the NGO admin as ${ref}. The answer will appear here.`, { opp }); return { ref }; }),
    resolveIssue: (id, note) => tx(() => { logs.resolve(id, note); audit('admin', 'problem resolved', `P${Number(id)}`); }),
  };
}
