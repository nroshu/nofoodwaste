// Questions the reports can answer, such as "how many people were fed today" or "who donated the most this month".
// It only works out what is asked. The numbers come from src/report.js, so the chat and the Reports tab always agree.
import { periodOf } from './report.js';

const DAY = 86400e3;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const iso = (t) => new Date(t).toISOString().slice(0, 10);

// ---------- spelling ----------
const SPELL = 'people persons meals served donated donate donation donations donor donors delivered deliver delivery deliveries rescued rescue rescues received collected distributed driver drivers hunger spots highest average percent today yesterday month monthly weekly yearly report reports quantity amount total number january february march april august september october november december'.split(' ');
/** One slip: a letter missing, added, wrong, or two swapped. */
function nearly(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0; while (i < a.length && a[i] === b[i]) i++;
  const x = a.slice(i), y = b.slice(i);
  return x.slice(1) === y || x === y.slice(1) || x.slice(1) === y.slice(1) || (x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2));
}
const spell = (t) => t.replace(/\bppl\b/g, 'people').replace(/[a-z]{4,}/g, (w) => (SPELL.includes(w) || KNOWN.has(w) ? w : SPELL.find((s) => nearly(w, s)) || w));

// ---------- periods ----------
/** Finds the period in a text and takes it out. Dates are calendar days, handled as UTC midnights. */
export function takePeriod(input, today) {
  let t = input, bad = false;
  const at = Date.parse(`${today}T00:00:00Z`), [Y, M, D] = today.split('-').map(Number);
  const take = (re, f) => { const m = re.exec(t); if (!m) return null; const r = f(m); if (!r) return null; t = `${t.slice(0, m.index)} ${t.slice(m.index + m[0].length)}`; return r; };
  const which = (period, date) => { const p = periodOf(period, date); if (!p) { bad = true; return { start: at, end: at + DAY, label: '' }; } return { ...p, which: { period, date } }; };
  const back = (n, label) => ({ start: at - (n - 1) * DAY, end: at + DAY, label });
  const days = [];
  const date = (y, m, d) => { const s = (yr) => `${yr}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`; const p = which('day', s(y || (s(Y) > today ? Y - 1 : Y))); days.push(p); return p; };
  t = t.replace(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s*(to|and|-|until|till)\\s*(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}\\b`), '$1 $4 $2 $3 $4');
  while (days.length < 3 && (take(/\b(20\d\d)-(\d\d)-(\d\d)\b/, (m) => date(m[1], m[2], m[3])) || take(/\b(\d{1,2})[/.](\d{1,2})[/.](20\d\d)\b/, (m) => date(m[3], m[2], m[1]))
    || take(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}\\b(?:,?\\s+(20\\d\\d))?`), (m) => date(m[3], MONTHS.indexOf(m[2].slice(0, 3)) + 1, m[1]))
    || take(new RegExp(`\\b${MONTH}\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?!\\d)(?:,?\\s+(20\\d\\d))?`), (m) => date(m[3], MONTHS.indexOf(m[1].slice(0, 3)) + 1, m[2]))));
  let p = null;
  if (days.length > 1) {
    const [a, b] = days.sort((x, y) => x.start - y.start);
    p = { start: a.start, end: b.end, label: `${a.label} to ${b.label}` }; bad ||= days.length > 2;
  } else if (days.length) p = days[0];
  p ||= take(/\b(?:today(?:'?s)?|daily|tonight|this (?:day|morning|afternoon|evening))\b/, () => which('day', today)) || take(/\byesterday(?:'?s)?\b/, () => which('day', iso(at - DAY)))
    || take(/\b(?:last|past|previous)\s+(\d{1,3})\s+(day|week)s?\b/, (m) => { const n = Number(m[1]) * (m[2] === 'week' ? 7 : 1); return n ? back(n, `the last ${m[1]} ${m[2]}${m[1] === '1' ? '' : 's'}`) : null; })
    || take(/\b(?:last|past|previous)\s+(\d{1,2})\s+months?\b/, (m) => (Number(m[1]) ? { start: Date.UTC(Y, M - 1 - Number(m[1]), D + 1), end: at + DAY, label: `the last ${m[1]} months` } : null))
    || take(/\b(?:last|previous|past)\s+(week|month|year)(?:'?s)?\b/, (m) => which(m[1], iso(periodOf(m[1], today).start - DAY)))
    || take(/\b(?:(?:this|current|the)\s+)(week|month|year)(?:'?s)?\b/, (m) => which(m[1], today)) || take(/\b(week|month|year)ly\b|\bannual(?:ly)?\b/, (m) => which(m[1] || 'year', today))
    || take(new RegExp(`\\b(?:in|for|of|during|since|from|this|last)\\s+(?:the\\s+month\\s+of\\s+)?${MONTH}\\b(?:,?\\s+(20\\d\\d))?`), (m) => { const mo = MONTHS.indexOf(m[1].slice(0, 3)) + 1; return which('month', `${m[2] || (mo > M ? Y - 1 : Y)}-${String(mo).padStart(2, '0')}-01`); })
    || take(new RegExp(`\\b(${MONTH.slice(1, -1).replace('|may|', '|')})\\b(?:,?\\s+(20\\d\\d))?`), (m) => { const mo = MONTHS.indexOf(m[1].slice(0, 3)) + 1; return which('month', `${m[2] || (mo > M ? Y - 1 : Y)}-${String(mo).padStart(2, '0')}-01`); })
    || take(/\b(20\d\d)\b/, (m) => which('year', `${m[1]}-01-01`));
  if (p && days.length < 2) {
    if (/\b(?:since|from)\b/.test(input)) p = { start: p.start, end: at + DAY, label: `${p.label} to now`, whole: true };
    else if (/\b(?:before|until|till|up to|after)\b/.test(input)) bad = true;
  }
  if (p && p.start > at) bad = true;
  return { period: p, bad, rest: t };
}

// ---------- questions ----------
const KNOWN = new Set(`a an the of in on at to for from by with and or so far till until since up now i we you they he she it us me our ours my your their them this that these those there here is are was were be been being am
  did do does done has have had can could will would should please tell show give me list find get got how many much what which who whom whose when where number count total totals overall all altogether every each per any some
  week month year weeks months years day days daily week's time times ever till date during between past last previous current currently today yesterday
  food foods surplus rice-less kg kgs kilo kilos kilogram kilograms amount quantity weight worth people person persons meal meals fed feed feeding feeds serve served serving ate eaten eat benefited benefit reached reach helped help
  donate donated donates donating donation donations given gave contribute contributed contribution contributions provide provided deliver delivered delivers delivery deliveries rescue rescued rescues rescuing collect collected pick picked save saved receive received receives distribute distributed supplied made make completed complete happened handled
  donor donors hunger spot spots driver drivers place places vehicle vehicles most highest largest biggest top best maximum max least lowest fewest smallest more than wise kind kinds type types item items sort
  average avg mean typical long take takes took minutes percent percentage % share rate late on-time safe before after closed close without proof no hungry needy poor number's report reports summary have's initiative ngo annsetu app agent program programme success successfully actually really just only also ok hi hello hey thanks s`.split(/\s+/));
const V_IN = 'donat\\w*|contribut\\w*|gave|given|give|provided?', V_OUT = 'deliver(?:ed|y|ies)?|rescued?|collected|picked up|saved?|received?|receives|got|distributed|supplied';
const VERB = new RegExp(`\\b(?:${V_IN}|${V_OUT})\\b`), PEOPLE = /\b(?:people|persons?|meals?|families|children|kids|students|men|women)\b/, FED = /\b(?:got|received?|fed|feed|served?|ate|eaten|eat|benefit(?:ed)?|reach(?:ed)?|help(?:ed)?)\b/;
const HOW = /\b(?:how (?:many|much)|number of|count|total|totals|amount|quantity|weight|overall)\b/;

/**
 * What is asked, or null when it is not a question for the reports.
 * find(text) gives { found: [{ table, row }] } or { missing }, for a donor, hunger spot or driver named in the text.
 */
export function readReportQuestion(raw, today, find) {
  if (/\bOPP[-\s]?\d+/i.test(raw)) return null;
  const named = find(raw), low = raw.toLowerCase().replace(/[’]/g, "'");
  let t = low;
  const one = named.found?.length === 1 ? named.found[0] : null;
  if (one) for (const w of [one.row.id, one.row.vehicle_number, ...String(one.row.name || one.row.driver).split(/[^\p{L}\p{N}]+/u)].filter(Boolean)) t = t.replace(new RegExp(`(?<![\\p{L}\\p{N}])${w.toLowerCase()}(?![\\p{L}\\p{N}])`, 'gu'), ' ');
  t = spell(t.replace(/\bon[\s-]time\b/g, 'on-time'));
  if (/\b(?:tomorrow|next|not|never|currently|being|going to|will|capacity|cost|costs|spen[dt]|tokens?|price|money|charge|open|pending|waiting|planned|expected|estimated?)\b|n't\b|\bto be fed\b|\b(?:more|less|fewer|greater) than\b|\b(?:over|under|above|below|at least|at most)\s+\d/.test(t)) return null;

  const { period, bad, rest } = takePeriod(t, today);
  t = rest;
  const subject = /\b(?:hunger )?spots?\b|\bplaces?\b/.test(t) ? 'spot' : /\bdrivers?\b/.test(t) ? 'driver' : /\bdonors?\b/.test(t) ? 'donor' : null;
  const did = VERB.test(t), food = /\b(?:foods?|kgs?|kilos?|kilograms?)\b/.test(t), people = PEOPLE.test(t), fed = FED.test(t), how = HOW.test(t);
  const by = people || /\bfed\b/.test(t) ? 'people' : /\b(?:deliver(?:ies|y)|rescues|times|often)\b/.test(t) ? 'deliveries' : 'kg';
  const least = /\b(?:least|lowest|fewest|smallest)\b/.test(t), rank = least || /\b(?:most|highest|largest|biggest|top|best|max(?:imum)?)\b/.test(t);
  const who = /\bwho\b/.test(t) ? (new RegExp(`\\b(?:${V_IN})\\b`).test(t) ? 'donor' : /\b(?:deliver(?:ed)?|collected|picked up)\b/.test(t) ? 'driver' : /\b(?:received?|got)\b/.test(t) ? 'spot' : null) : null;
  // "Hunger spots with the most people" is about their size, which is in the records and not in the reports.
  const size = subject === 'spot' && people && !/\b(?:fed|served|reached|helped)\b/.test(t);

  let q = null, m = null;
  if (/\breports?\b/.test(t) || (/\bsummary\b/.test(t) && period?.which && period.which.period !== 'week')) q = period || one ? { ask: 'overview' } : null;
  else if (/\bwithout (?:any )?proof\b/.test(t) && how) q = { ask: 'no_proof' };
  else if ((how || /\b(?:percent(?:age)?|share|rate)\b|%/.test(t)) && /\bon-time\b|\blate\b|\bsafe time\b/.test(t)) q = { ask: 'on_time' };
  else if ((/\b(?:average|avg|mean|typical)\b.*\b(?:time|minutes|long)\b/.test(t) && did) || /\bhow long\b.*\b(?:deliver(?:y|ies)|rescues?)\b.*\b(?:take|takes|took)\b/.test(t)) q = { ask: 'minutes' };
  else if (rank && (subject || who) && !size && (did || food || fed || people || /\b(?:top|best|biggest|largest)\b/.test(t))) q = { ask: 'rank', subject: subject || who, by, least, all: /\b(?:donors|drivers|spots|places)\b/.test(t) && !/\b(?:which|who|what)\b/.test(t) };
  else if (subject && !one && !size && (did || fed) && /\b(?:each|every|per)\b|\bwise\b/.test(t)) q = { ask: 'rank', subject, by, all: true };
  else if (how && subject && !one && !size && did && !food && !people && /\b(?:how many|number of|count)\b\s+(?:of\s+)?(?:\w+\s+){0,2}?(?:donors|drivers|spots|places)\b/.test(t)) q = { ask: 'count', subject };
  else if (people && !size && (/^\s*(?:people|persons|meals)\s+(?:fed|served)\b/.test(t) || (how && fed && !/\b(?:does|do|can|could|feeds)\b/.test(t)))) q = { ask: 'people', meals: /\bmeals?\b/.test(t) };
  else if (/\b(?:what|which|kinds?|types?)\b/.test(t) && !how && /\bfoods?\b/.test(t) && did && !subject) q = { ask: 'foods' };
  else if (how && /\b(?:deliveries|rescues)\b/.test(t) && !food) q = { ask: 'deliveries' };
  else if ((m = /\bhow (?:much|many (?:kgs?|kilos?|kilograms?)(?: of)?)\s+(?:kgs? of\s+)?((?!(?:food|foods|surplus|did|do|was|were|has|have|had|is|are|we|kgs?|kilos?|kilograms?|total|in|of|got|rescued|donated|delivered|collected|saved)\b)[a-z]+(?: (?!(?:did|was|were|has|have|had|is|are|we|got|rescued|donated|delivered|collected|saved)\b)[a-z]+){0,2})/.exec(t)) && (did || /\b(?:deliver|donate|rescue)\b/.test(t))) q = { ask: 'food', item: m[1].trim() };
  else if ((how && food && (period || /\btotal\b/.test(t))) || (did && how && (food || /\bhow much\b/.test(t))) || (did && food && (period || /\btotal\b/.test(t)) && /^\s*(?:the\s+)?(?:foods?|kgs?|kilos?)\s+(?:donated|rescued|delivered|saved|collected|distributed)\b/.test(t))) q = { ask: 'food' };
  if (!q) return null;
  q = { ...q, period, bad };
  if (named.missing) return { ...q, missing: named.missing };
  if (named.found?.length > 1) return { ...q, choose: named.found };
  // A word we do not know may be a name. Giving everyone's total instead would be wrong, so say so.
  const left = t.replace(q.item || '\u0000', ' ').replace(/[^\p{L}\p{N}%' -]+/gu, ' ').split(/\s+/).map((w) => w.replace(/^['-]+|(?:'s?|-)+$/g, '')).filter((w) => w && !KNOWN.has(w) && w !== 'on-time');
  return { ...q, one, unknown: q.ask === 'overview' ? null : left.join(' ') || null };
}
