// Reports the NGO admin can share: what the initiative achieved in a day, week, month or year.
// Each audience gets its own version, chosen here on the server: a donor's report never carries another donor's name or figures,
// and only the food safety report lists every collection, including food that was stopped.
// A rescue counts on the day its food was delivered, with the amounts the driver counted. Rescues closed without proof are left out.
import { isWeight, totalKg } from './rules.js';
import { badAnswers } from './check.js';

export const PERIODS = ['day', 'week', 'month', 'year'];
export const AUDIENCES = ['team', 'donor', 'regulator'];
const DAY = 86400e3;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const round = (n) => Math.round(n * 10) / 10;
// Calendar days are handled as UTC midnights, and only turned into real times by the clock, in the NGO's time zone.
const text = (t) => new Date(t).toISOString().slice(0, 10);
const nice = (t) => { const d = new Date(t); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`; };

/** The calendar days a period covers: from the first day up to, not including, `end`. Null if the date does not exist. */
export function periodOf(period, date) {
  const m = /^(20\d\d)-(\d\d)-(\d\d)$/.exec(date || '');
  const at = m && Date.UTC(m[1], m[2] - 1, m[3]);
  if (!PERIODS.includes(period) || !m || text(at) !== date) return null;
  const d = new Date(at), y = d.getUTCFullYear(), mo = d.getUTCMonth();
  if (period === 'day') return { start: at, end: at + DAY, label: nice(at) };
  if (period === 'week') { const start = at - ((d.getUTCDay() + 6) % 7) * DAY; return { start, end: start + 7 * DAY, label: `${nice(start)} to ${nice(start + 6 * DAY)}` }; }
  if (period === 'month') return { start: Date.UTC(y, mo, 1), end: Date.UTC(y, mo + 1, 1), label: `${MONTHS[mo]} ${y}` };
  return { start: Date.UTC(y, 0, 1), end: Date.UTC(y + 1, 0, 1), label: String(y) };
}

export function createReports({ all, clock, now, itemText }) {
  const ms = (day) => clock.parse(`${text(day)}T00:00`);
  const delivered = (p) => all("SELECT * FROM opportunities WHERE delivered_at>=? AND delivered_at<? AND COALESCE(proof_status,'')<>'Closed-Without-Proof'", ms(p.start), ms(p.end))
    .map((o) => ({ ...o, items: JSON.parse(o.actual_count || '[]'), fed: o.people_fed_confirmed || 0 })).map((o) => ({ ...o, kg: totalKg(o.items) }));
  const sum = (rows, f) => round(rows.reduce((t, r) => t + f(r), 0));
  const head = (rows) => ({ deliveries: rows.length, kg: sum(rows, (r) => r.kg), people: sum(rows, (r) => r.fed) });

  function group(rows, key, name) {
    const m = new Map();
    for (const r of rows) { const k = key(r); if (!m.has(k)) m.set(k, { key: k, name: name(r), rows: [] }); m.get(k).rows.push(r); }
    return [...m.values()];
  }
  const most = (a, b) => b.kg - a.kg || b.people - a.people || b.deliveries - a.deliveries || a.name.localeCompare(b.name);
  /** Food that is not weighed, such as "200 pieces chapati". */
  function foods(rows) {
    const m = new Map();
    for (const r of rows) for (const i of r.items.filter((x) => x.quantity > 0)) {
      const weighed = isWeight(i.unit), k = `${i.food_item.trim().toLowerCase()}|${weighed ? 'kg' : i.unit}`;
      const f = m.get(k) || { name: i.food_item.trim(), unit: weighed ? 'kg' : i.unit.toLowerCase(), amount: 0, deliveries: new Set() };
      f.amount += weighed ? totalKg([i]) : i.quantity; f.deliveries.add(r.id); m.set(k, f);
    }
    return [...m.values()].map((f) => ({ ...f, amount: round(f.amount), deliveries: f.deliveries.size })).sort((a, b) => (b.unit === 'kg') - (a.unit === 'kg') || b.amount - a.amount);
  }

  /** Food safety: every collection in the period, whatever became of it. */
  function safety(p) {
    const list = all('SELECT * FROM opportunities WHERE pickedup_at>=? AND pickedup_at<? ORDER BY pickedup_at', ms(p.start), ms(p.end)).map((o) => {
      const items = JSON.parse(o.actual_count || '[]'), c = o.checklist ? JSON.parse(o.checklist) : null, bad = c ? badAnswers(c) : [];
      const late = o.delivered_at && o.safe_until && o.delivered_at > o.safe_until;
      const decisions = all("SELECT kind,decision,note FROM approvals WHERE opportunity_id=? AND kind IN ('safety','late') AND status='decided' ORDER BY id", o.id).map((a) => `${a.kind === 'late' ? 'Past the safe time' : 'Food check'}: ${a.decision}${a.note ? ` (${a.note})` : ''}`);
      const outcome = o.delivered_at ? (late ? 'Delivered after the safe time' : 'Delivered in time') : o.blocked ? 'Stopped, not delivered' : o.status === 'Closed' ? 'Closed, no delivery recorded' : o.status === 'Delivered' ? 'Delivered, time not recorded' : 'On the way or waiting';
      return { id: o.id, donor: o.donor_name, place: [o.pickup_location, o.pickup_location?.includes(o.donor_pincode) ? null : o.donor_pincode].filter(Boolean).join(', '), food: itemText(items), kg: totalKg(items), check: c, bad, collected: o.pickedup_at, safe_until: o.safe_until, delivered: o.delivered_at,
        spot: o.spot_name, area: [o.hungerspot_id, o.second_spot_id].filter(Boolean).map((id) => all('SELECT name,address,pincode FROM hunger_spots WHERE id=?', id)[0]).filter(Boolean).map((s) => `${s.name}, ${s.address}, ${s.pincode}`).join('; '), vehicle: all('SELECT vehicle_number n FROM vehicles WHERE id=?', o.vehicle_id)[0]?.n || null, decisions, outcome, no_proof: o.proof_status === 'Closed-Without-Proof' };
    });
    const n = (f) => list.filter(f).length;
    return { list, totals: { collections: list.length, kg: sum(list, (x) => x.kg), checked: n((x) => x.check), concerns: n((x) => x.bad.length), stopped: n((x) => x.outcome.startsWith('Stopped')), in_time: n((x) => x.outcome === 'Delivered in time'), late: n((x) => x.outcome === 'Delivered after the safe time'), decided: n((x) => x.decisions.length) } };
  }

  function report({ period = 'week', date, audience = 'team', donor_id = null } = {}) {
    const today = clock.date(now()), p = periodOf(period, date || today);
    const donor = donor_id ? all('SELECT id,name FROM donors WHERE id=?', donor_id)[0] : null;
    if (!p || !AUDIENCES.includes(audience) || (donor_id && (audience !== 'donor' || !donor))) return null;
    const before = periodOf(period, text(p.start - DAY));
    const base = { period, audience, donor, label: p.label, date: text(p.start), zone: clock.timeZone, ongoing: today >= text(p.start) && today < text(p.end), at: now(), previous_date: text(before.start), next_date: text(p.end) <= today ? text(p.end) : null, today };
    if (audience === 'regulator') return { ...base, safety: safety(p) };
    const mine = (list) => (donor ? list.filter((r) => r.donor_id === donor.id) : list);
    const rows = mine(delivered(p)), asked = mine(all('SELECT id,donor_id,donor_name,status,delivered_at,proof_status FROM opportunities WHERE created_at>=? AND created_at<?', ms(p.start), ms(p.end)));
    const names = Object.fromEntries(all('SELECT id,name FROM donors').map((d) => [d.id, d.name]));
    const timed = rows.filter((r) => r.pickedup_at), dated = rows.filter((r) => r.safe_until);
    const other = foods(rows).filter((f) => f.unit !== 'kg');

    const donors = group([...rows, ...asked.map((a) => ({ ...a, ask: true }))], (r) => r.donor_id, (r) => names[r.donor_id] || r.donor_name)
      .map((g) => ({ id: g.key, name: g.name, requests: g.rows.filter((r) => r.ask).length, ...head(g.rows.filter((r) => !r.ask)) })).sort(most);
    const spots = group(rows, (r) => [r.hungerspot_id, r.second_spot_id].filter(Boolean).join('+'), (r) => r.spot_name || 'Not recorded').map((g) => ({ name: g.name, ...head(g.rows) })).sort(most);
    const drivers = group(rows, (r) => r.delivered_by || r.driver_name, (r) => r.delivered_by || r.driver_name || 'Not recorded').map((g) => ({ name: g.name, ...head(g.rows) })).sort(most);

    const trend = [];
    if (period !== 'day') for (let t = p.start; t < p.end;) {
      const d = new Date(t), next = period === 'year' ? Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) : t + DAY;
      const from = ms(t), to = ms(next);
      trend.push({ label: period === 'year' ? MONTHS[d.getUTCMonth()] : String(d.getUTCDate()), name: period === 'year' ? `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}` : nice(t), future: text(t) > today, ...head(rows.filter((r) => r.delivered_at >= from && r.delivered_at < to)) });
      t = next;
    }
    return {
      ...base,
      totals: {
        ...head(rows), other: other.map((f) => `${f.amount} ${f.unit} ${f.name}`),
        requests: asked.length, unchecked: rows.filter((r) => r.status !== 'Closed').length,
        donors: donors.filter((d) => d.deliveries).length, spots: new Set(rows.flatMap((r) => [r.hungerspot_id, r.second_spot_id]).filter(Boolean)).size,
        on_time: dated.length ? Math.round((dated.filter((r) => r.delivered_at <= r.safe_until).length / dated.length) * 100) : null,
        minutes: timed.length ? Math.round(timed.reduce((t, r) => t + r.delivered_at - r.pickedup_at, 0) / timed.length / 60000) : null,
        without_proof: mine(all("SELECT donor_id FROM opportunities WHERE proof_status='Closed-Without-Proof' AND closed_at>=? AND closed_at<?", ms(p.start), ms(p.end))).length,
      },
      previous: { label: before.label, ...head(mine(delivered(before))) },
      trend, spots, foods: foods(rows),
      ...(audience === 'team' && { donors, drivers }),
      ...(donor && { rescues: rows.sort((a, b) => a.delivered_at - b.delivered_at).map((r) => ({ id: r.id, at: r.delivered_at, food: itemText(r.items), spot: r.spot_name, people: r.status === 'Closed' ? r.fed : null })) }),
    };
  }

  // ---------- answers in the chat ----------
  const many = (n, one, more = `${one}s`) => `${n.toLocaleString('en-IN')} ${n === 1 ? one : more}`;
  const EXAMPLES = 'You can ask about a day, week, month or year, or "the last 10 days".';
  const SUBJECTS = {
    donor: { table: 'donors', many: 'donors', key: (o) => o.donor_id, name: (o) => o.donor_name, one: (o, id) => o.donor_id === id },
    spot: { table: 'hunger_spots', many: 'hunger spots', key: (o) => [o.hungerspot_id, o.second_spot_id].filter(Boolean).join('+'), name: (o) => o.spot_name || 'Not recorded', one: (o, id) => [o.hungerspot_id, o.second_spot_id].includes(id) },
    driver: { table: 'vehicles', many: 'drivers', key: (o) => o.delivered_by || o.driver_name, name: (o) => o.delivered_by || o.driver_name || 'Not recorded', one: (o, id) => o.vehicle_id === id },
  };

  /** q comes from readReportQuestion. */
  function answer(q) {
    const actions = [{ type: 'tab', tab: 'reports', label: 'Open reports', ...(q.period?.which && { report: q.period.which }) }];
    if (q.bad) return { text: `I can't work out which dates you mean. ${EXAMPLES}`, actions };
    if (q.missing) return { text: `${q.missing} is not on record.` };
    if (q.choose) return { text: `Which one do you mean? ${q.choose.map((x) => `${x.row.name || x.row.driver} (${x.row.id || x.row.vehicle_number})`).join(', ')}` };
    if (q.unknown) return { text: `I can't give a total for "${q.unknown}". I can for everyone, or for one donor, hunger spot or driver by name or ID.`, actions };
    const today = Date.parse(`${clock.date(now())}T00:00:00Z`), p = q.period || { start: Date.UTC(2000, 0, 1), end: today + DAY, label: 'All time' };
    const subject = q.one && Object.values(SUBJECTS).find((s) => s.table === q.one.table), id = q.one && (q.one.row.id ?? q.one.row.key), who = q.one && (q.one.row.name || q.one.row.driver);
    const mine = (o) => !subject || subject.one(o, id);
    const rows = delivered(p).filter(mine), t = head(rows), list = foods(rows), other = list.filter((f) => f.unit !== 'kg');
    const when = `${p.label[0].toUpperCase()}${p.label.slice(1)}${q.period?.which && today >= p.start && today < p.end ? ', so far' : ''}`, title = who ? `${when}, ${who}` : when;
    const say = (...lines) => ({ text: lines.filter(Boolean).join('\n'), actions });
    const unweighed = other.length ? `, and ${other.map((f) => `${f.amount} ${f.unit} ${f.name}`).join(', ')}` : '';
    const open = rows.filter((o) => o.status !== 'Closed');
    const waiting = open.length ? `${many(open.length, 'delivery is', 'deliveries are')} not closed yet (${open.slice(0, 5).map((o) => o.id).join(', ')}${open.length > 5 ? ' and more' : ''}), so the people fed are not counted yet. Close ${open.length === 1 ? 'it' : 'them'} to add the number.` : '';
    const shared = subject === SUBJECTS.spot && rows.some((o) => o.second_spot_id) && 'Some of this food was shared with another hunger spot, and the whole amount is counted here.';
    const none = `${title}: no food was delivered.`;

    if (q.ask === 'no_proof') {
      const n = all("SELECT * FROM opportunities WHERE proof_status='Closed-Without-Proof' AND closed_at>=? AND closed_at<?", ms(p.start), ms(p.end)).filter(mine);
      return say(`${title}: ${many(n.length, 'request was', 'requests were')} closed without proof${n.length ? ` (${n.slice(0, 10).map((o) => o.id).join(', ')}${n.length > 10 ? ' and more' : ''})` : ''}.`, n.length && 'They are not counted in the other totals.');
    }
    if (!rows.length) return say(none);
    if (q.ask === 'people') return say(`${title}: ${many(t.people, 'person was', 'people were')} fed, from ${many(rows.length - open.length, 'closed delivery', 'closed deliveries')}.`, q.meals && 'The app counts people fed, not meals.', waiting, shared);
    if (q.ask === 'deliveries') return say(`${title}: ${many(t.deliveries, 'delivery', 'deliveries')}, ${t.kg} kg of food${unweighed}.`);
    if (q.ask === 'food' && q.item) {
      const hit = list.filter((f) => ` ${f.name.toLowerCase()} `.includes(` ${q.item} `));
      return say(hit.length ? `${title}: ${hit.map((f) => `${f.amount} ${f.unit} ${f.name}`).join(', ')} delivered.` : `${title}: no delivery has "${q.item}" as a food name. The foods delivered were ${list.slice(0, 10).map((f) => f.name).join(', ')}.`);
    }
    if (q.ask === 'food') return say(`${title}: ${t.kg} kg of food${unweighed}, in ${many(t.deliveries, 'delivery', 'deliveries')}.`, shared);
    if (q.ask === 'foods') return say(`${title}, food delivered:`, ...list.slice(0, 15).map((f) => `${f.name}: ${f.amount} ${f.unit}`), list.length > 15 && `And ${list.length - 15} more. The Reports tab has them all.`);
    if (q.ask === 'on_time') {
      const known = rows.filter((o) => o.safe_until), good = known.filter((o) => o.delivered_at <= o.safe_until).length;
      return say(known.length ? `${title}: ${good} of ${many(known.length, 'delivery', 'deliveries')} reached the hunger spot within the safe time (${Math.round((good / known.length) * 100)}%), and ${known.length - good} late.` : none);
    }
    if (q.ask === 'minutes') {
      const known = rows.filter((o) => o.pickedup_at);
      return say(known.length ? `${title}: about ${many(Math.round(sum(known, (o) => (o.delivered_at - o.pickedup_at) / 60000) / known.length), 'minute')} from pickup to delivery on average, over ${many(known.length, 'delivery', 'deliveries')}.` : none);
    }
    const names = Object.fromEntries(all('SELECT id,name FROM donors').map((d) => [d.id, d.name]));
    const groups = (s) => group(rows, s.key, (o) => (s === SUBJECTS.donor && names[o.donor_id]) || s.name(o)).map((g) => ({ name: g.name, ...head(g.rows) })).sort(most);
    if (q.ask === 'count') { const g = groups(SUBJECTS[q.subject]); return say(`${title}: ${many(g.length, SUBJECTS[q.subject].many.slice(0, -1), SUBJECTS[q.subject].many)} took part in the deliveries: ${g.slice(0, 15).map((x) => x.name).join(', ')}${g.length > 15 ? ' and more' : ''}.`); }
    const line = (x) => `${x.name}: ${x.kg} kg, ${many(x.deliveries, 'delivery', 'deliveries')}, ${many(x.people, 'person', 'people')} fed`;
    if (q.ask === 'rank') {
      const s = SUBJECTS[q.subject], g = groups(s).sort((a, b) => (q.least ? a[q.by] - b[q.by] : b[q.by] - a[q.by]) || most(a, b));
      const best = g.filter((x) => x[q.by] === g[0][q.by]), by = { kg: 'food', people: 'people fed', deliveries: 'deliveries' }[q.by];
      return say(`${title}, ${s.many} by ${by}${q.least ? ', lowest first' : ''}:`, ...(q.all ? g : [...best, ...g.filter((x) => !best.includes(x)).slice(0, Math.max(0, 3 - best.length))]).slice(0, 15).map(line), q.least && 'Only those with a delivery in this period are listed.', q.by === 'people' && waiting);
    }
    const top = !subject && groups(SUBJECTS.donor)[0];
    return say(`Report for ${title}`, `Food delivered: ${t.kg} kg${unweighed}`, `People fed: ${t.people}`, `Deliveries: ${t.deliveries}`, !subject && `Donors whose food was delivered: ${groups(SUBJECTS.donor).length}`, top && `Most food from: ${top.name}, ${top.kg} kg`, waiting, shared);
  }
  return { report, answer };
}
