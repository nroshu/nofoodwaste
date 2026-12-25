// Answers the admin's questions about the records. It only reads, and passwords are never among the fields.
// A question becomes { table, fields, filters, mention, order }, written by the text patterns here or by Claude.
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

export function readQuestion(text, { now, clock }) {
  let t = text.trim();
  const take = (re, use) => { const m = re.exec(t); if (m) { use(m); t = `${t.slice(0, m.index)} ${t.slice(m.index + m[0].length)}`; } return Boolean(m); };
  const opp = /\bOPP[-\s]?\d+\b/i.test(t);
  const first = NOUNS.map(([table, re]) => ({ table, at: re.exec(t)?.index ?? -1 })).filter((x) => x.at >= 0).sort((a, b) => a.at - b.at)[0]?.table;
  let table = first === 'distances' || /\bhow far\b|\bdistances?\b/i.test(t) ? 'distances' : OPP_NOUN.test(t) && !(opp && first) ? 'opportunities' : first || (WEAK_OPP.test(t) ? 'opportunities' : null);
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
