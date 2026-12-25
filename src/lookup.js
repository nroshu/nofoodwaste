// Answers questions about the records: the admin's about all of them, a donor's or driver's about their own opportunities. It only reads, and passwords are never among the fields.
// A question becomes { table, fields, filters, mention, order }, written by the text patterns here or by the AI.
import { normName } from './rules.js';

const DAY = 86400000;
export const TABLES = {
  donors: {
    one: 'donor', many: 'donors', tab: 'donors', brief: ['address', 'pincode', 'status'],
    fields: { id: 'ID', name: 'Name', address: 'Address', pincode: 'Pincode', contact_name: 'Contact person', phone: 'Phone', map_link: 'Google Maps link', status: 'Status', added_by: 'Added by', password: 'Password' },
  },
  hunger_spots: {
    one: 'hunger spot', many: 'hunger spots', tab: 'spots', brief: ['address', 'pincode', 'people', 'status'],
    fields: { id: 'ID', name: 'Name', address: 'Address', pincode: 'Pincode', people: 'People to be fed', contact_name: 'Contact person', phone: 'Phone', map_link: 'Google Maps link', status: 'Status', added_by: 'Added by' },
  },
  vehicles: {
    one: 'driver', many: 'drivers', tab: 'vehicles', brief: ['phone', 'availability'],
    fields: { vehicle_number: 'Vehicle', driver: 'Driver', phone: 'Phone', availability: 'Availability', last_pincode: 'Last pincode', added_by: 'Added by', password: 'Password' },
  },
  opportunities: {
    one: 'opportunity', many: 'opportunities', tab: 'opportunities', brief: ['status', 'food', 'donor', 'spot', 'driver'],
    fields: {
      id: 'ID', status: 'Status', food: 'Food', donor: 'Donor', spot: 'Hunger spot', driver: 'Driver', vehicle_number: 'Vehicle', pickup_location: 'Pickup location', pincode: 'Donor pincode',
      created_at: 'Created', ready_by: 'Ready by', safe_until: 'Safe until', pickup_eta: 'Expected pickup', pickedup_at: 'Picked up', delivered_at: 'Delivered', closed_at: 'Closed', people_fed: 'People fed', proof: 'Proof', reason: 'Closure reason',
    },
  },
  distances: { one: 'distance', many: 'distances', tab: 'distances', brief: ['km'], fields: { from: 'From', to: 'To', km: 'Distance in km' } },
};
export const FIELD_NAMES = [...new Set(Object.values(TABLES).flatMap((t) => Object.keys(t.fields)))];
export const OPS = ['is', 'not', 'contains', 'more', 'less', 'at_least', 'at_most', 'missing', 'present'];
const DATES = ['created_at', 'ready_by', 'safe_until', 'pickup_eta', 'pickedup_at', 'delivered_at', 'closed_at'];

// ---------- reading a question with text patterns ----------
const NOUNS = [
  ['donors', /\bdonors?\b/i], ['hunger_spots', /\bhunger\s?spots?\b|\bspots?\b/i], ['vehicles', /\b(?:drivers?|vehicles?|vans?|trucks?)\b/i],
  ['distances', /\bdistances?\b|\bhow far\b/i],
];
const OPP_NOUN = /\bopportunit(?:y|ies)\b|\bfood requests?\b|\bfood rescues?\b/i;
const WEAK_OPP = /\b(?:pickups?|deliver(?:y|ies)|requests|rescues)\b/i;
const FIELD_WORDS = [
  ['last_pincode', /\blast (?:known )?(?:pin\s?code|location)\b/i], ['pincode', /\bpin\s?codes?\b/i],
  ['phone', /\b(?:phones?|mobiles?|telephones?|contact (?:number|details?|info(?:rmation)?)s?|phone numbers?)\b/i], ['contact_name', /\bcontacts?\b(?! number)/i],
  ['map_link', /\bmaps?\b/i], ['pickup_location', /\bpick\s?-?up (?:location|address|point)\b/i], ['address', /\baddress(?:es)?\b|\blocations?\b|\bwhere (?:is|are)\b|\blocated\b/i],
  ['added_by', /\b(?:added|created|registered) by\b|\bwho (?:added|created|registered)\b/i], ['password', /\bpasswords?\b/i], ['people_fed', /\bpeople (?:were |was )?fed\b/i],
  ['people', /\bpeople\b|\bcapacity\b|\bhow many (?:can|does|do)\b/i], ['food', /\bwhat food\b|\bfood items?\b|\bquantit(?:y|ies)\b|\bhow much\b/i],
  ['ready_by', /\bready\b/i], ['safe_until', /\bsafe\b/i], ['pickup_eta', /\beta\b|\bexpected\b/i], ['pickedup_at', /\bpicked up\b|\bcollected\b/i],
  ['delivered_at', /\bwhen\b.*\bdelivered\b|\bdelivery time\b/i], ['closed_at', /\bwhen\b.*\bclosed\b/i], ['created_at', /\bwhen\b.*\b(?:created|requested|raised)\b/i],
  ['proof', /\bproof\b/i], ['reason', /\breasons?\b/i], ['availability', /\bavailability\b/i], ['status', /\bstatus(?:es)?\b/i],
  ['vehicle_number', /\bvehicle (?:number|no\b)|\bregistration number\b/i],
];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const AREA = /\b(?:in|near|around|at|from)\s+(?:the\s+)?(?!(?:progress|total|all|each|every|pin|list|table|database|records?|agent|admin|donor|driver|vehicle|hunger|system|short|my|our|past|last|this|detail)s?\b)([a-z][\w .'&-]*?)(?:\s+area)?(?=\s*(?:[?.,!;]|$|\b(?:and|with|without|who|which|that|have|has|are|is|added|created|need|needs)\b))/i;
/** Whether a message opens like a question or a request for a list. */
export const ASKING = /^\s*(?:please\s+)?(?:which|what|who|whose|whom|when|where|how\s+(?:many|much|far)|did|does|do|is|are|has|have|was|were|show|list|find|give\s+me|tell\s+me|display|search)\b/i;

export function readQuestion(text, { now, clock, force = null }) {
  let t = text.trim();
  const take = (re, use) => { const m = re.exec(t); if (m) { use(m); t = `${t.slice(0, m.index)} ${t.slice(m.index + m[0].length)}`; } return Boolean(m); };
  const opp = /\bOPP[-\s]?\d+\b/i.test(t);
  const first = NOUNS.map(([table, re]) => ({ table, at: re.exec(t)?.index ?? -1 })).filter((x) => x.at >= 0).sort((a, b) => a.at - b.at)[0]?.table;
  let table = force || (first === 'distances' || /\bhow far\b|\bdistances?\b/i.test(t) ? 'distances' : OPP_NOUN.test(t) && !(opp && first) ? 'opportunities' : first || (WEAK_OPP.test(t) ? 'opportunities' : null));
  const filters = [], fields = [];
  const want = (f) => { if (!fields.includes(f)) fields.push(f); };
  const only = (field, op, value = '') => filters.push({ field, op, value: String(value) });
  const isOpp = table === 'opportunities', isVehicle = table === 'vehicles', isPlace = table === 'donors' || table === 'hunger_spots';

  if (table && table !== 'distances') {
    take(/\b(?:not|no|without|haven'?t|hasn'?t|yet to)\b[^.?]{0,25}\bpasswords?\b/i, () => only('password', 'is', 'Not set'))
      || take(/\b(?:have|has|with|who|that)\s+(?:already\s+)?(?:set\s+)?(?:a|an|their|own)\s+(?:own\s+)?passwords?\b/i, () => only('password', 'is', 'Set'));
    const has = { phone: 'phone', mobile: 'phone', contact: 'contact_name', map: 'map_link', driver: 'driver', 'hunger spot': 'spot', proof: 'proof', pin: isVehicle ? 'last_pincode' : 'pincode' };
    const THING = '(phone|mobile|contact|map|driver|hunger spot|proof|pin)\\s*(?:code|numbers?|person|links?)*\\b';
    while (take(new RegExp(`\\b(?:without|no|missing|lacks?|lacking|(?:don'?t|doesn'?t|do not|does not) have|not have)\\s+(?:a\\s+|an\\s+|any\\s+|the\\s+)?(?:google\\s+)?${THING}`, 'i'), (m) => only(has[m[1].toLowerCase()], 'missing')));
    take(new RegExp(`\\b(?:with|having|have|has)\\s+(?:a|an)\\s+(?:google\\s+)?${THING}`, 'i'), (m) => only(has[m[1].toLowerCase()], 'present'));
    if (!isOpp) {
      take(/\b(?:added|created|made|registered|entered)\b[^.?]*?\b(agent|admin|chat|form)\b/i, (m) => only('added_by', 'is', /agent|chat/i.test(m[1]) ? 'Agent' : 'Admin'))
        || take(/\b(agent|admin)\b[^.?]{0,20}?\b(?:added|created?|add|made|registered)\b/i, (m) => only('added_by', 'is', /agent/i.test(m[1]) ? 'Agent' : 'Admin'));
    }
    if (isVehicle) {
      take(/\b(?:unavailable|not\s+(?:\w+\s+)?(?:available|free))\b/i, () => only('availability', 'not', 'Free')) || take(/\b(?:available|free)\b/i, () => only('availability', 'is', 'Free'))
        || take(/\b(?:busy|on a job|on duty|working)\b/i, () => only('availability', 'is', 'On a job'));
    }
    if (isOpp) {
      const day = (back) => clock.date(now - back * DAY);
      const verb = /\bdelivered\b/i.test(t) ? 'delivered_at' : /\bclosed\b/i.test(t) ? 'closed_at' : /\b(?:picked up|collected)\b/i.test(t) ? 'pickedup_at' : 'created_at';
      const dated = take(/\btoday(?:'s)?\b/i, () => only(verb, 'is', day(0))) || take(/\byesterday(?:'s)?\b/i, () => only(verb, 'is', day(1)))
        || take(/\b(?:this|last|past)\s+week\b/i, () => only(verb, 'at_least', day(6))) || take(/\b(?:last|past)\s+(\d{1,3})\s+days?\b/i, (m) => only(verb, 'at_least', day(Number(m[1]) - 1)))
        || take(/\b(?:last|past|previous)\s+month\b/i, () => { const start = `${day(0).slice(0, 8)}01`, [y, m] = start.split('-').map(Number); only(verb, 'at_least', m === 1 ? `${y - 1}-12-01` : `${y}-${String(m - 1).padStart(2, '0')}-01`); only(verb, 'less', start); })
        || take(/\bthis month\b/i, () => only(verb, 'at_least', `${day(0).slice(0, 8)}01`))
        || take(new RegExp(`\\b(?:on\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MONTHS.join('|')})[a-z]*\\b`, 'i'), (m) => {
          const md = `${String(MONTHS.indexOf(m[2].toLowerCase()) + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`, year = Number(day(0).slice(0, 4));
          only(verb, 'is', `${`${year}-${md}` > day(0) ? year - 1 : year}-${md}`);
        });
      if (dated) take(/\b(?:delivered|closed|picked up|collected|created|requested|raised)\b/i, () => {}); // the date already says it
    }
    const STATUS = isOpp ? 'open|requested|pending|in[- ]progress|delivered|closed' : 'approved|pending|requested|rejected|in[- ]progress';
    if ((isOpp || isPlace) && !/\bwhen\b/i.test(t)) {
      take(new RegExp(`\\b(?:not\\s+(?:yet\\s+|been\\s+)*|un)(${STATUS})\\b`, 'i'), (m) => only('status', 'not', m[1])) || take(new RegExp(`\\b(${STATUS})\\b`, 'i'), (m) => only('status', 'is', m[1]));
    }
    if (table === 'hunger_spots' || isOpp) {
      const f = isOpp ? 'people_fed' : 'people', num = '(\\d{1,5}(?:,\\d{3})*)(?!\\d)\\s*(?:people|persons)?', n = (s) => s.replace(/,/g, '');
      take(new RegExp(`${num}\\s+or\\s+more\\b`, 'i'), (m) => only(f, 'at_least', n(m[1]))) || take(new RegExp(`(?:\\b(?:at least|minimum(?: of)?)|>=)\\s*${num}`, 'i'), (m) => only(f, 'at_least', n(m[1])))
        || take(new RegExp(`(?:\\b(?:more than|over|above|greater than)|>)\\s*${num}`, 'i'), (m) => only(f, 'more', n(m[1]))) || take(new RegExp(`(?:\\b(?:at most|up to)|<=)\\s*${num}`, 'i'), (m) => only(f, 'at_most', n(m[1])))
        || take(new RegExp(`(?:\\b(?:less than|fewer than|under|below)|<)\\s*${num}`, 'i'), (m) => only(f, 'less', n(m[1])));
    }
    take(/(?:\b(?:in|near|at|from|around|with|for)\s+)?(?:\bpin\s?code\s*(?:is|of|=|:)?\s*)?\b(\d{6})\b/i, (m) => only(isVehicle ? 'last_pincode' : 'pincode', 'is', m[1]));
  }
  let order = 'none';
  if (table === 'hunger_spots') take(/\b(?:most|largest|biggest|highest|maximum)\b/i, () => { order = 'most'; }) || take(/\b(?:least|smallest|fewest|lowest|minimum)\b/i, () => { order = 'least'; });
  if (isOpp) take(/\b(?:latest|newest|most recent|last)\b/i, () => { order = 'most'; }) || take(/\b(?:oldest|earliest|first)\b/i, () => { order = 'least'; });

  const plain = t; // before the area is taken out, because "at Jubilee Hills Community Point" is a name
  if (table && table !== 'distances') take(isOpp ? new RegExp(AREA.source.replace('in|near|around|at|from', 'in|near|around'), 'i') : AREA, (m) => only(isOpp ? 'pickup_location' : isVehicle ? 'address' : 'address', 'contains', m[1].trim()));
  for (const [f, re] of FIELD_WORDS) take(re, () => want(f));
  if (/\bcontact (?:details?|info(?:rmation)?)s?\b/i.test(text)) want('contact_name');
  if (isOpp || opp) {
    if (table === 'opportunities' && /\bdonors?\b/i.test(t) && !/\bdonors?\s+(?:DN|[A-Z])/.test(t)) want('donor');
    if (isOpp && /\bhunger\s?spots?\b/i.test(t)) want('spot');
    if (isOpp && /\bdrivers?\b/i.test(t) && !/\bdrivers?\s+[A-Z]/.test(t)) want('driver');
  }
  if (!table && /^\s*(?:is|are|was|has)\b/i.test(t)) { // "is Taj Deccan approved?"
    if (/\b(?:approved|rejected|closed|delivered)\b/i.test(t)) want('status');
    if (/\b(?:free|available|busy)\b/i.test(t)) want('availability');
  }
  if (!table && !fields.length) return null;
  // A name that may not be on record, so the agent can say so instead of listing everything.
  const named = /\b(?:of|for|about|is|does|did|has|named|called|by|from|to|donors?|drivers?|vehicles?|spots?)\s+((?!(?:OPP|DN|HSP|Agent|Admin|Google|NGO|I)\b)[A-Z][\w'&.-]*(?:\s+[A-Z0-9][\w'&.-]*)*)/.exec(t)
    || /\b(?:of|for|about)\s+(?!(?:the|all|each|every|any|this|that|my|our|these|those|donors?|drivers?|hunger|vehicles?|opp|dn|hsp|pick\s?-?ups?|deliver(?:y|ies)|jobs?|work|now|today|tomorrow|food|people|approval|us|me|it|them)\b)([a-z][\w' ]{2,40}?)\s*[?.!]*$/i.exec(t);
  return { table, fields, filters, mention: named?.[1].trim() || null, order, text: plain, single: /\b(?:the|its|this)\s+(?:donor|driver|vehicle|hunger\s?spot)\b(?!s)/i.test(text) };
}

// ---------- finding the answer ----------
const flat = (s) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const words = (s) => normName(s).split(' ').filter(Boolean);
// Words found in many names, which do not point to one record by themselves.
const COMMON = new Set('the and for who has are how can all any was not its hospital hospitals international school community point camp area food court kitchen railway station labour shelter near hyderabad hotel home house aged driver drivers donor donors hunger spot spots sample test person contact hills colony road street number phone status address people what which where show list tell give about with from this that vehicle available free'.split(' '));
const nameOf = (table, r) => (table === 'vehicles' ? r.driver : table === 'opportunities' ? r.id : r.name);
const titleOf = (table, r) => (table === 'vehicles' ? `${r.driver} (${r.vehicle_number})` : table === 'opportunities' ? r.id : table === 'distances' ? `${r.from} to ${r.to}` : `${r.name} (${r.id})`);

/** The records a text names: by ID or vehicle number, then by full name, then by a word that stands out. */
function findNamed(text, data, prefer, loose) {
  const raw = String(text || ''), padded = ` ${normName(raw)} `, squashed = flat(raw);
  const everyone = ['donors', 'hunger_spots', 'vehicles'].flatMap((table) => data[table].map((row) => ({ table, row })));
  const ids = [...raw.matchAll(/\b(OPP|DN|HSP)[-\s]?0*(\d+)\b/gi)].map((m) => (m[1].toUpperCase() === 'OPP' ? `OPP${m[2].padStart(4, '0')}` : m[1].toUpperCase() + m[2]));
  if (ids.length) {
    const all = [...everyone, ...data.opportunities.map((row) => ({ table: 'opportunities', row }))];
    const found = ids.map((id) => all.find((x) => x.row.id === id));
    if (found.includes(undefined)) return { missing: ids[found.indexOf(undefined)] };
    return { found };
  }
  const plates = [...raw.matchAll(/\b[A-Z]{2}[\s-]?\d{1,2}[\s-]?[A-Z]{0,3}[\s-]?\d{4}\b/gi)].map((m) => flat(m[0]));
  const byPlate = everyone.filter((x) => x.table === 'vehicles' && squashed.includes(x.row.vehicle_number));
  if (byPlate.length) return { found: byPlate };
  if (plates.length) return { missing: plates[0] };
  const narrow = (list) => (list.some((x) => x.table === prefer) ? list.filter((x) => x.table === prefer) : list);
  let full = everyone.filter((x) => padded.includes(` ${normName(nameOf(x.table, x.row))} `));
  full = full.filter((x) => !full.some((y) => normName(nameOf(y.table, y.row)).length > normName(nameOf(x.table, x.row)).length && normName(nameOf(y.table, y.row)).includes(normName(nameOf(x.table, x.row)))));
  if (full.length) return { found: narrow(full), full: true };
  if (!loose) return { found: [] };
  const said = new Set(words(raw));
  const scored = everyone.map((x) => { const hit = words(nameOf(x.table, x.row)).filter((w) => said.has(w)); return { ...x, score: hit.some((w) => w.length > 2 && !COMMON.has(w) && !/^\d+$/.test(w)) ? hit.length : 0 }; }).filter((x) => x.score);
  const pool = narrow(scored), best = Math.max(0, ...pool.map((x) => x.score));
  return { found: pool.filter((x) => x.score === best) };
}

const WAITING = { donors: ['requested', 'pending'], hunger_spots: ['requested', 'pending', 'inprogress'], opportunities: ['requested'] };
const squash = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
function matches(table, row, { field, op, value }, clock) {
  let v = row[field];
  const empty = v === null || v === undefined || v === '';
  if (op === 'missing') return empty;
  if (op === 'present') return !empty;
  if (op === 'not') return !matches(table, row, { field, op: 'is', value }, clock);
  if (empty) return false;
  if (field === 'status' && (op === 'is' || op === 'contains')) {
    const s = squash(v), x = squash(value);
    if (x === 'current' || x === 'past') return ['requested', 'inprogress'].includes(s) === (x === 'current');
    return x === 'pending' ? WAITING[table].includes(s) : x === 'open' ? s !== 'closed' : s === x;
  }
  let x = value;
  if (DATES.includes(field)) { v = clock.date(v); x = String(value).slice(0, 10); }
  else if (typeof v === 'number') x = Number(String(value).replace(/[^\d.]/g, '') || NaN);
  else if (op === 'is' || op === 'contains') { v = squash(v); x = squash(value); }
  return { is: v === x, contains: String(v).includes(String(x)), more: v > x, less: v < x, at_least: v >= x, at_most: v <= x }[op] ?? false;
}
const OP_WORDS = { is: 'is', not: 'is not', contains: 'includes', more: 'more than', less: 'less than', at_least: 'at least', at_most: 'at most', missing: 'not given', present: 'given' };
const DATE_WORDS = { is: 'on', not: 'not on', more: 'after', less: 'before', at_least: 'on or after', at_most: 'on or before' };
function filterText(table, { field, op, value }) {
  const label = TABLES[table].fields[field];
  if (op === 'missing' || op === 'present') return `${label} ${OP_WORDS[op]}`;
  if (field === 'status' && squash(value) === 'pending' && table !== 'opportunities') return `${label} ${OP_WORDS[op]} waiting for approval`;
  return `${label} ${(DATES.includes(field) && DATE_WORDS[op]) || OP_WORDS[op]} ${field === 'status' ? value.charAt(0).toUpperCase() + value.slice(1).toLowerCase() : value}`;
}

const LIMIT = 15;
/** data: the rows of every table, with the field names in TABLES. about: the opportunity picked above the chat box. */
export function answerQuestion(q, { data, clock, about = null }) {
  let table = TABLES[q.table] ? q.table : null;
  let fields = (q.fields || []).filter((f) => FIELD_NAMES.includes(f));
  let filters = (q.filters || []).filter((f) => FIELD_NAMES.includes(f.field) && OPS.includes(f.op)).map((f) => ({ ...f, value: String(f.value ?? '') }));
  const show = (f, v) => (v === null || v === undefined || v === '' ? 'Not given' : DATES.includes(f) ? clock.fmt(v) : typeof v === 'number' ? v.toLocaleString('en-IN') : v);
  const open = (t, rows) => (t === 'opportunities' && rows.length === 1 ? [{ type: 'opportunity', id: rows[0].id, label: `Open ${rows[0].id}` }] : [{ type: 'tab', tab: TABLES[t].tab, label: `Open ${TABLES[t].many}` }]);

  if (table === 'distances') return distance(q, data, show, open);

  const area = filters.find((f) => f.op === 'contains');
  let hit = findNamed(q.text ?? q.mention, data, table, false);
  if (!hit.missing && !hit.found.length && !(area && q.text)) hit = findNamed(q.text ?? q.mention, data, table, true);
  if (hit.missing) return { text: `${hit.missing} is not on record.` };
  if (!hit.found.length && q.single && about) hit = findNamed(about, data, table, false);
  if (!hit.found?.length && q.mention) return { text: `I can't find "${q.mention}" in ${table ? `the ${TABLES[table].many}` : 'the donors, hunger spots, drivers or opportunities'}.` };

  let rows, among = '';
  if (hit.found.length) {
    const from = hit.found[0].table;
    if (!table) table = from;
    const named = hit.found.filter((x) => x.table === from).map((x) => x.row);
    if (table === from) {
      // One record was named, so conditions become things to show: "is Taj Deccan approved?" shows its status.
      rows = named;
      for (const f of filters) if (f.op !== 'contains' && TABLES[table].fields[f.field] && !fields.includes(f.field)) fields.push(f.field);
      filters = [];
    } else {
      const linked = (o, t, r) => (t === 'donors' ? o.donor_id === r.id : t === 'hunger_spots' ? o.spot_ids.includes(r.id) : o.vehicle_id === r.key);
      if (from === 'opportunities') {
        rows = data[table].filter((r) => named.some((o) => linked(o, table, r)));
        if (!rows.length) return { text: `${named.map((o) => o.id).join(', ')} has no ${TABLES[table].one} yet.`, actions: open('opportunities', named) };
        among = ` on ${named.map((o) => o.id).join(', ')}`;
        filters = [];
      } else {
        if (table !== 'opportunities') { // "which drivers delivered to Kondapur Labour Camp": the opportunities say so
          const f = { donors: 'donor', hunger_spots: 'spot', vehicles: 'driver' }[table];
          fields = [f, ...fields.filter((x) => x !== f)];
          filters = filters.filter((x) => TABLES.opportunities.fields[x.field] && !['pincode', 'added_by'].includes(x.field));
        }
        table = 'opportunities';
        rows = data.opportunities.filter((o) => named.some((r) => linked(o, from, r)));
        filters = filters.filter((f) => f.op !== 'contains');
        among = ` for ${named.map((r) => titleOf(from, r)).join(', ')}`;
      }
    }
  } else if (!table) return { text: 'Which record do you mean? Give me a name or an ID, for example "phone of DN4", or say donors, hunger spots, drivers or opportunities.' };
  else rows = data[table];

  const T = TABLES[table];
  const odd = filters.find((f) => !T.fields[f.field]);
  if (odd) return { text: table === 'vehicles' && ['address', 'pincode'].includes(odd.field) ? 'Drivers have no address on record. I can look for them by last known pincode, for example "drivers in 500034".' : `The ${T.one} records don't hold that, so I can't search by it.` };
  const total = rows.length;
  rows = rows.filter((r) => filters.every((f) => matches(table, r, f, clock)));
  const by = { hunger_spots: 'people', opportunities: 'created_at' }[table];
  let pick = '';
  if (by && ['most', 'least'].includes(q.order) && rows.length) {
    const edge = Math[q.order === 'most' ? 'max' : 'min'](...rows.map((r) => r[by]));
    rows = table === 'opportunities' ? [rows.at(q.order === 'most' ? 0 : -1)] : rows.filter((r) => r[by] === edge); // opportunities come newest first
    pick = by === 'people' ? ` (${q.order === 'most' ? 'most' : 'fewest'} people)` : ` (${q.order === 'most' ? 'latest' : 'oldest'})`;
    if (by === 'people' && !fields.includes(by)) fields.push(by);
  }

  if (fields.includes('contact_name') && table === 'vehicles') fields = fields.map((f) => (f === 'contact_name' ? 'phone' : f));
  if (fields.includes('address') && table === 'opportunities') fields = fields.map((f) => (f === 'address' ? 'pickup_location' : f));
  if (fields.includes('people') && table === 'opportunities') fields = fields.map((f) => (f === 'people' ? 'people_fed' : f));
  if (table === 'vehicles') fields = fields.map((f) => ({ address: 'last_pincode', pincode: 'last_pincode', status: 'availability' })[f] || f);
  fields = [...new Set(fields)];
  const unknown = fields.filter((f) => !T.fields[f]);
  fields = fields.filter((f) => T.fields[f] && !(rows.length > 1 && ['id', 'name'].includes(f)));
  const notes = [];
  if (unknown.length) {
    const labels = unknown.map((f) => Object.values(TABLES).find((x) => x.fields[f]).fields[f].toLowerCase());
    notes.push(`The ${T.one} records don't hold: ${labels.join(', ')}.`);
  }
  if (fields.includes('password')) notes.push('I can only say whether a password is set. Passwords are never shown.');
  const tail = notes.length ? `\n${notes.join('\n')}` : '';
  const conditions = filters.map((f) => filterText(table, f)).join(', ');
  const plural = (n) => (n === 1 ? T.one : T.many);

  if (!rows.length) return { text: `No ${T.many}${among}${conditions ? ` match: ${conditions}` : ' on record'}.${tail}`, actions: open(table, rows) };
  const one = rows.length === 1 && !conditions;
  if (one) {
    const list = fields.length ? fields : Object.keys(T.fields).filter((f) => !(['id', 'name', 'driver', 'vehicle_number', 'password'].includes(f) && table !== 'opportunities') && !(f === 'id') && !(table === 'opportunities' && [null, undefined, ''].includes(rows[0][f])));
    return { opp: table === 'opportunities' ? rows[0].id : undefined, text: `${titleOf(table, rows[0])}${among}${pick}\n${list.map((f) => `${T.fields[f]}: ${show(f, rows[0][f])}`).join('\n')}${tail}`, actions: open(table, rows) };
  }
  const cols = fields.length ? fields : T.brief.filter((f) => !filters.some((x) => x.field === f && x.op === 'is' && squash(x.value) !== 'pending' && squash(x.value) !== 'open'));
  const lines = rows.slice(0, LIMIT).map((r) => `${titleOf(table, r)}: ${cols.map((f) => ([null, undefined, ''].includes(r[f]) ? `${T.fields[f]} not given` : cols.length === 1 || ['address', 'food', 'donor', 'spot', 'driver'].includes(f) ? show(f, r[f]) : `${T.fields[f]} ${show(f, r[f])}`)).join('; ')}`);
  const head = `${conditions || pick ? `${rows.length} of ${total}` : rows.length} ${plural(conditions || pick ? total : rows.length)}${among}${pick}${conditions ? `. ${conditions}` : ''}:`;
  const sum = cols.includes('people') && rows.length > 1 ? `\nTotal people to be fed: ${rows.reduce((n, r) => n + r.people, 0).toLocaleString('en-IN')}` : '';
  return { text: `${head}\n${lines.join('\n')}${rows.length > LIMIT ? `\nAnd ${rows.length - LIMIT} more. Open the ${T.many} tab to see them all.` : ''}${sum}${tail}`, actions: open(table, rows) };
}

function distance(q, data, show, open) {
  const text = q.text ?? [q.mention, ...(q.filters || []).map((f) => f.value)].filter(Boolean).join(' and ');
  const ends = [...text.matchAll(/\b\d{6}\b/g)].map((m) => ({ pin: m[0], name: m[0] }));
  // Names are looked up one part at a time: "from Taj Deccan to Kondapur Labour Camp".
  for (const part of text.split(/\b(?:from|to|and|between|is)\b/i)) {
    if (/\b\d{6}\b/.test(part)) continue;
    const { found = [], missing } = findNamed(part, data, null, true);
    if (missing) return { text: `${missing} is not on record.` };
    const at = found.find((x) => x.row.pincode);
    if (at) ends.push({ pin: at.row.pincode, name: `${at.row.name} (${at.row.pincode})` });
  }
  const actions = open('distances', []);
  if (ends.length >= 2) {
    const [a, b] = ends;
    if (a.pin === b.pin) return { text: `${a.name} and ${b.name} share the pincode ${a.pin}.`, actions };
    const d = data.distances.find((x) => (x.from === a.pin && x.to === b.pin) || (x.from === b.pin && x.to === a.pin));
    return { text: d ? `${a.name} to ${b.name}: ${show('km', d.km)} km. This is the distance on record between their pincodes.` : `The distance between ${a.pin} and ${b.pin} is not on record. You can add it on the Distances tab.`, actions };
  }
  if (!ends.length && /\bhow far\b/i.test(text)) return { text: 'Which two places? Give me names, IDs or pincodes, for example "how far is DN1 from HSP3".' };
  const rows = data.distances.filter((x) => !ends.length || x.from === ends[0].pin || x.to === ends[0].pin).sort((a, b) => a.km - b.km);
  if (!rows.length) return { text: `No distances${ends.length ? ` from ${ends[0].name}` : ''} are on record. You can add them on the Distances tab.`, actions };
  const other = (x) => (ends.length ? (x.from === ends[0].pin ? x.to : x.from) : `${x.from} to ${x.to}`);
  return { text: `${rows.length} ${rows.length === 1 ? 'distance' : 'distances'}${ends.length ? ` from ${ends[0].name}` : ''}, nearest first:\n${rows.slice(0, LIMIT).map((x) => `${other(x)}: ${show('km', x.km)} km`).join('\n')}${rows.length > LIMIT ? `\nAnd ${rows.length - LIMIT} more. Open the distances tab to see them all.` : ''}`, actions };
}
/** Whether a text gives the full name or ID of a record, for questions with no other clue, such as "tell me about Taj Deccan". */
export const namesRecord = (text, data) => { const r = findNamed(text, data, null, false); return Boolean(r.found?.length); };

/** The donor, hunger spot or driver a text names, by ID, vehicle number, full name or a word that stands out. */
export const namedIn = (text, data) => findNamed(text, data, null, true);

// ---------- a donor's or driver's questions about their own opportunities ----------
const OWN_FIELDS = { id: 'ID', status: 'Status', food: 'Food' };
const OWN_TIMES = { created_at: 'Requested', ready_by: 'Ready by', safe_until: 'Safe until', pickup_eta: 'Pickup expected', pickedup_at: 'Picked up', delivered_at: 'Delivered', closed_at: 'Closed', people_fed: 'People fed' };
/** What each person may see of their own opportunities. */
export const OWN = {
  donor: { one: 'request', many: 'requests', brief: ['status', 'food', 'spot', 'created_at'], fields: { ...OWN_FIELDS, spot: 'Hunger spot', driver: 'Driver', driver_phone: 'Driver phone', vehicle_number: 'Vehicle', pickup_location: 'Pickup location', ...OWN_TIMES } },
  driver: {
    one: 'job', many: 'jobs', brief: ['status', 'food', 'donor', 'spot', 'delivered_at'],
    fields: { ...OWN_FIELDS, donor: 'Donor', pickup_location: 'Pickup location', pickup_map: 'Pickup map', spot: 'Hunger spot', drop_address: 'Delivery address', spot_map: 'Delivery map', spot_contact: 'Hunger spot contact', spot_phone: 'Hunger spot phone', ...OWN_TIMES },
  },
};
const THINGS = '(?:requests?|donations?|pick\\s?-?ups?|deliver(?:y|ies)|jobs?|trips?|orders?|opportunit(?:y|ies)|rescues?|assignments?)';
const PLURAL = '(?:requests|donations|pick\\s?-?ups|deliveries|jobs|trips|orders|opportunities|rescues|assignments)';
const MANY = /\b(?:requests|donations|pick\s?-?ups|deliveries|jobs|trips|orders|opportunities|rescues|assignments|all|history|how many|total|ever|list|so far)\b/i;
const PAST = /\b(?:past|previous(?:ly)?|completed|finished|earlier|older?|history|done|made)\b/i, CURRENT = /\b(?:current(?:ly)?|active|ongoing|open|pending|upcoming|right now)\b/i;

/** Returns null unless the message asks about the sender's opportunities. "detailed": it also gives food with a time, so it is a request, not a question. */
export function readOwnQuestion(text, { role, now, clock, detailed = false, hasFood = false }) {
  const reach = role === 'donor' && !hasFood && /\b(?:driver|vehicle|van|truck)\b/i.test(text) && /\b(?:contact|call|reach|phone|mobile|ring)\b/i.test(text); // "how do I contact the driver"
  if (detailed || (!reach && /^\s*(?:how\s+(?:do|can|should|to)\b|(?:can|could|will|would|please)\b.*\b(?:pick|collect|take)\b)/i.test(text))) return null;
  const strong = /^\s*(?:please\s+|and\s+|so\s+)?(?:which|what|who|whose|whom|when|where|how\s+(?:many|much)|did|was|were|show|list|find|give\s+me|tell\s+me|display|search)\b/i.test(text);
  const opp = /\bOPP[-\s]?\d+\b/i.test(text);
  // Without a question word it must be a list ("closed requests") or name a detail ("phone of the hunger spot"): "my pickup is done" is news, not a question.
  const asks = strong || reach || (!hasFood && (/\?\s*$/.test(text) || /^\s*(?:status of\s+)?OPP[-\s]?\d+\s*[?.]*$/i.test(text) || (new RegExp(`\\b${PLURAL}\\b`, 'i').test(text) && !/^\s*(?:we|i|there)\b/i.test(text))
    || new RegExp(`\\b(?:past|previous|earlier|old|current|recent|last|latest)\\s+(?:food\\s+)?${THINGS}\\b|\\bhistory\\b`, 'i').test(text) || /^\s*(?:the\s+)?(?:phone|contact|address|map|details?|name|vehicle|driver|hunger\s?spot|location)\b[^?]*\b(?:of|for|number|details?|person)\b/i.test(text)));
  if (!asks && !(role === 'donor' && opp && !hasFood)) return null;

  let t = text;
  const cut = (re) => { const m = re.exec(t); if (m) t = `${t.slice(0, m.index)} ${t.slice(m.index + m[0].length)}`; return m; };
  const extra = [];
  const few = cut(/\b(?:last|latest|recent|past)\s+(\d{1,2})\b(?!\s*(?:days?|weeks?|months?))/i);
  const past = PAST.test(t.replace(/\bpast\s+(?:week|month|\d+\s+days?)\b/gi, '')) && cut(/\b(?:past(?!\s+(?:week|month|\d))|previous(?:ly)?|completed|finished|earlier|older?|history|done|made)\b/i);
  const current = !past && cut(CURRENT);
  if (past) extra.push({ field: 'status', op: 'is', value: 'Past' });
  if (current) extra.push({ field: 'status', op: 'is', value: 'Current' });
  // "did I deliver yesterday" and "what did I pick up" mean the day it happened
  const told = t.replace(/\b(?:did|have|has)\b([^.?]*?)\bdeliver\b/i, 'did$1delivered').replace(/\b(?:did|have|has)\b([^.?]*?)\bpick(?:ed)?\s+up\b/i, 'did$1picked up').replace(/\b(?:did|have|has)\b([^.?]*?)\bcollect\b/i, 'did$1collected');
  const q = readQuestion(told, { now, clock, force: 'opportunities' });
  const add = (...f) => f.forEach((x) => { if (!q.fields.includes(x)) q.fields.push(x); });
  const drop = (...f) => { q.fields = q.fields.filter((x) => !f.includes(x)); };
  const has = (re) => re.test(text);

  const topic = opp || past || current || few || q.fields.length || has(new RegExp(`\\b${THINGS}\\b`, 'i')) || has(/\b(?:food|driver|vehicle|hunger\s?spot|spot|donated?|deliver(?:ed)?|pick(?:ed)?\s?-?up|collect(?:ed)?)\b/i);
  if (!topic) return null;
  if (has(/\b(?:DN|HSP)\s?\d+\b/i) || has(role === 'donor' ? /\b(?:donors|(?:all|other|free|available)\s+(?:the\s+)?(?:drivers?|vehicles?)|hunger\s?spots?\s+(?:in|near|for|with))\b/i : /\b(?:drivers|vehicles|(?:all|list|other)\s+(?:the\s+)?(?:donors|hunger\s?spots))\b/i)) return { others: true };

  if (/\bwhere\b|\baddress\b|\blocations?\b|\bmaps?\b|\bdirections?\b/i.test(text)) {
    const collect = has(/\b(?:pick|collect|donor|from)\b|\bpick\s?-?up\b/i), deliver = has(/\b(?:deliver(?:ed|y)?|drop|hunger|spot|go(?:ing)?|went|gone|taken?)\b/i);
    drop('address', 'map_link', 'pickup_location');
    if (role === 'donor') {
      if (has(/\b(?:driver|vehicle|van|truck)\b/i)) add('driver', 'pickup_eta', 'status'); else if (collect && !deliver) add('pickup_location'); else add('spot', 'status');
    } else {
      if (collect || !deliver) add('pickup_location', 'pickup_map');
      if (deliver || !collect) add('spot', 'drop_address', 'spot_map');
    }
  }
  if (q.fields.some((f) => ['phone', 'contact_name'].includes(f)) && role === 'driver' && !(has(/\bdonor/i) && !has(/\b(?:hunger|spot|deliver|drop)/i))) {
    const both = q.fields.includes('contact_name') || has(/\bwho\b/i);
    drop('phone', 'contact_name');
    if (both) add('spot_contact');
    add('spot_phone');
  }
  if (role === 'donor' && (reach || (q.fields.some((f) => ['phone', 'contact_name'].includes(f)) && !has(/\bhunger|\bspot\b/i)))) { // the donor's contact is the driver
    drop('phone', 'contact_name');
    add('driver', 'driver_phone', 'vehicle_number');
  }
  if (has(/\bwhen\b/i)) {
    if (has(/\b(?:arriv|com(?:e|ing)|reach|pick|collect)/i)) add('pickup_eta', 'pickedup_at');
    if (has(/\bdeliver/i)) add('delivered_at', 'safe_until');
  }
  if (has(/\bvehicle\b/i) && role === 'donor') add('vehicle_number', 'driver');
  if (has(/\bdriver\b/i) && role === 'donor') add('driver');
  if (has(/\bwho\b.*\b(?:pick|collect|com(?:e|ing)|deliver)/i) && role === 'donor') add('driver', 'driver_phone', 'vehicle_number');
  if (has(/\b(?:which|what)\s+(?:hunger\s?)?spot\b|\bwho\s+(?:got|received|ate)\b/i)) add('spot');
  if (has(/\b(?:which|what|who)\b.*\bdonor\b/i) && role === 'driver') add('donor');
  if (has(/\bwhat\s+(?:food|did|do|have|should)\b|\bhow much\b/i)) add('food');
  if (/\bhow many people\b|\bfed\b/i.test(text)) { drop('people'); add('people_fed'); }
  // "was my food delivered?" asks about one request; "which were delivered" picks from all of them
  const yesNo = /^\s*(?:is|are|was|were|has|have|did)\b/i.test(text) && !MANY.test(text);
  if (yesNo) for (const f of q.filters.splice(0)) DATES.includes(f.field) || f.field === 'people_fed' ? q.filters.push(f) : add(...(f.field === 'status' ? ['status', 'delivered_at'] : [f.field]));
  const filters = [...extra, ...q.filters];
  if (!opp && !filters.length && !few && q.order === 'none' && !MANY.test(text) && !(q.mention && /[A-Z]/.test(q.mention))) filters.push({ field: 'status', op: 'is', value: 'Current' });
  return { fields: q.fields, filters, order: q.order, limit: few ? Number(few[1]) : 0, mention: /[A-Z]/.test(q.mention || '') ? q.mention : null, text };
}

/** rows: the sender's own opportunities only, newest first. Nothing else is looked at, so nothing else can be shown. */
export function answerOwnQuestion(q, { role, rows: mine, clock }) {
  const T = OWN[role];
  if (q.others) return { text: `I can only look up your own ${T.many}.` };
  const said = [q.text, q.mention].filter(Boolean).join(' ');
  if (!mine.length && !/\bOPP[-\s]?\d/i.test(said)) return { text: role === 'donor' ? 'You have no food requests yet.' : 'You have no jobs on record yet.' };
  const notMine = { text: `I can't find that among your ${T.many}.` };
  const uniq = (list, key) => [...new Map(list.map((x) => [x[key], x])).values()];
  const data = {
    donors: role === 'driver' ? uniq(mine.map((r) => ({ name: r.donor })), 'name') : [], hunger_spots: uniq(mine.flatMap((r) => r.spots.map((name) => ({ name }))), 'name'),
    vehicles: role === 'donor' ? uniq(mine.filter((r) => r.vehicle_number).map((r) => ({ vehicle_number: r.vehicle_number, driver: r.driver })), 'vehicle_number') : [], opportunities: mine,
  };
  let hit = findNamed(said, data, null, false);
  if (!hit.missing && !hit.found.length) hit = findNamed(said, data, null, true);
  if (hit.missing || (q.mention && !hit.found.length)) return notMine;

  let rows = mine, among = '', fields = [...(q.fields || [])];
  let filters = (q.filters || []).filter((f) => OPS.includes(f.op)).map((f) => ({ ...f, value: String(f.value ?? '') }))
    .map((f) => (f.field === 'status' && squash(f.value) === 'delivered' && ['is', 'not'].includes(f.op) ? { field: 'delivered_at', op: f.op === 'is' ? 'present' : 'missing', value: '' } : f)); // a closed one was delivered too
  if (hit.found.length) {
    const ids = hit.found.filter((x) => x.table === 'opportunities').map((x) => x.row.id);
    if (ids.length) {
      rows = mine.filter((r) => ids.includes(r.id));
      for (const f of filters) if (T.fields[f.field] && !fields.includes(f.field) && !['current', 'past'].includes(squash(f.value))) fields.push(f.field);
      filters = [];
    } else {
      const is = (r, x) => (x.table === 'donors' ? r.donor === x.row.name : x.table === 'hunger_spots' ? r.spots.includes(x.row.name) : r.vehicle_number === x.row.vehicle_number);
      rows = mine.filter((r) => hit.found.some((x) => is(r, x)));
      among = ` for ${hit.found.map((x) => nameOf(x.table, x.row)).join(', ')}`;
      filters = filters.filter((f) => f.op !== 'contains');
    }
  }
  const odd = filters.find((f) => !T.fields[f.field]);
  if (odd) return { text: `Your ${T.many} don't show that, so I can't search by it.` };
  const total = rows.length, all = rows;
  rows = rows.filter((r) => filters.every((f) => matches('opportunities', r, f, clock)));
  const say = (f) => (f.field === 'status' && ['current', 'past'].includes(squash(f.value)) ? (squash(f.value) === 'current' ? 'Not delivered yet' : 'Delivered or closed')
    : f.field === 'delivered_at' && ['present', 'missing'].includes(f.op) ? (f.op === 'present' ? 'Delivered' : 'Not delivered yet') : `${T.fields[f.field]}${filterText('opportunities', f).slice(TABLES.opportunities.fields[f.field]?.length ?? 0)}`);
  const conditions = filters.map(say).join(', ');
  let before = '';
  if (!rows.length) {
    const onlyCurrent = filters.length === 1 && squash(filters[0].value) === 'current';
    if (!onlyCurrent || !all.length) return { text: `You have no ${T.many}${among}${conditions ? ` that match: ${conditions}` : ''}.` };
    rows = [all[0]];
    before = `You have no current ${T.many}${among}. Your latest one was:\n`;
    filters = [];
  }
  let pick = '';
  if (['most', 'least'].includes(q.order) && !q.limit) { rows = [rows.at(q.order === 'most' ? 0 : -1)]; pick = q.order === 'most' ? ' (latest)' : ' (oldest)'; }
  if (q.limit) { rows = rows.slice(0, q.limit); pick = ' (latest)'; }

  fields = [...new Set(fields.map((f) => ({ address: 'pickup_location', people: 'people_fed' })[f] || f))];
  const unknown = fields.filter((f) => !T.fields[f]);
  fields = fields.filter((f) => T.fields[f] && !(rows.length > 1 && f === 'id'));
  const label = (f) => (TABLES.opportunities.fields[f] || TABLES.donors.fields[f] || TABLES.hunger_spots.fields[f] || TABLES.vehicles.fields[f] || f).toLowerCase();
  const tail = unknown.length ? `\nYour ${T.many} don't show: ${unknown.map(label).join(', ')}.` : '';
  const none = { spot: 'Not decided yet', driver: 'Not assigned yet', vehicle_number: 'Not assigned yet', driver_phone: 'Not on record', delivered_at: 'Not yet', pickedup_at: 'Not yet', closed_at: 'Not yet', people_fed: 'Not confirmed yet' };
  const show = (f, v) => (v === null || v === undefined || v === '' ? none[f] || 'Not given' : DATES.includes(f) ? clock.fmt(v) : typeof v === 'number' ? v.toLocaleString('en-IN') : v);
  if (rows.length === 1) {
    const r = rows[0], done = Boolean(r.delivered_at || r.closed_at);
    const list = fields.length ? fields.filter((f) => f !== 'id') : Object.keys(T.fields).filter((f) => f !== 'id' && !([null, undefined, ''].includes(r[f]) && !['spot', 'driver'].includes(f)) && !(done && ['pickup_eta', 'ready_by'].includes(f)));
    return { opp: r.id, text: `${before}${r.id}${pick}\n${(list.length ? list : ['status']).map((f) => `${T.fields[f]}: ${show(f, r[f])}`).join('\n')}${tail}` };
  }
  const cols = fields.length ? fields : T.brief.filter((f) => !(f === 'delivered_at' && filters.some((x) => squash(x.value) === 'current')));
  const plain = ['status', 'food', 'spot', 'donor', 'driver', 'drop_address', 'pickup_location'];
  const lines = rows.slice(0, LIMIT).map((r) => `${r.id}: ${cols.map((f) => ([null, undefined, ''].includes(r[f]) ? `${T.fields[f]} ${show(f, r[f]).toLowerCase()}` : plain.includes(f) ? show(f, r[f]) : `${T.fields[f]} ${show(f, r[f])}`)).join('; ')}`);
  const kg = Math.round(rows.reduce((n, r) => n + r.kg, 0) * 100) / 100, fed = rows.reduce((n, r) => n + (r.people_fed || 0), 0);
  const sums = [cols.includes('food') && kg && `Total weight: ${kg.toLocaleString('en-IN')} kg`, (cols.includes('people_fed') || fed) && `Total people fed, as confirmed by the NGO: ${fed.toLocaleString('en-IN')}`].filter(Boolean);
  return { text: `${conditions || pick ? `${rows.length} of your ${total}` : `Your ${rows.length}`} ${T.many}${among}${pick}${conditions ? `. ${conditions}` : ''}:\n${lines.join('\n')}${rows.length > LIMIT ? `\nAnd ${rows.length - LIMIT} more. Ask for a shorter period, for example "this month".` : ''}${sums.length ? `\n${sums.join('\n')}` : ''}${tail}` };
}
