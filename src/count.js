// The driver's count of the collected food: reading it from a chat message, and comparing it with the donor's estimate.
import { isWeight, normName } from './rules.js';

const words = (s) => normName(s).split(' ');
const SAME = /\b(?:same|match(?:es|ed|ing)?|as\s+(?:estimated|expected|listed|requested)|correct|all\s+there)\b/i;
const NOT = /\b(?:not|never|don'?t|doesn'?t|didn'?t|isn'?t|wasn'?t|aren'?t|weren'?t|cannot|can'?t)\b/i;
const MISSING = /\b(?:missing|without|zero|none|nothing|not\s+(?:there|given|available|collected|received|ready|picked)|(?:didn'?t|did\s+not)\s+(?:get|give|receive|collect|pick)|wasn'?t\s+(?:there|given|available)|weren'?t\s+(?:there|given|available))\b/i;
const FILLER = new Set(`hi hello only just actually it its it's was is are were be been total totally in all got get received receive collect collected collecting picked pick up pickup i i've we we've have has had the a an of some about around approx approximately exactly
 yes yeah no nope ok okay correct corrected right sorry food foods item items quantity amount actual make change to there their weighed weighs weight from donor here now at by this that my please confirm confirmed done with also and as for estimated instead opp add plus remove deliver delivered handed over dropped`.split(/\s+/));
/** The foods on the donor's list that a name can mean: "rice" is "jeera rice", and also "plain rice" if that is there. */
function meant(foods, name) {
  const same = foods.filter((f) => normName(f.food_item) === normName(name));
  if (same.length) return same;
  const b = words(name);
  return foods.filter((f) => { const a = words(f.food_item); return a.every((w) => b.includes(w)) || b.every((w) => a.includes(w)); });
}
/** The name used when the driver gives an amount without saying which food. */
export const UNNAMED = 'food';

/** "was it the same as the estimate?", "compare with the estimate" */
export const asksToCompare = (t) => !/\d\s*(?:kg|kilo|g\b|gram|plate|packet|piece|box|tray|lit)/i.test(t) && (
  /^\s*(?:please\s+)?(?:compare|check)\b.*\b(?:estimat|food|count|quantit|amount|collected)/i.test(t)
  || (/\b(?:estimat\w*|match\w*|mismatch\w*|differen\w*|supposed\s+to\s+(?:collect|pick)|should\s+i\s+(?:collect|pick)|expected\s+(?:food|quantit\w*|amounts?))\b/i.test(t) && (/\?\s*$/.test(t) || /^\s*(?:what|how|is|are|was|were|did|does|do|show|tell|which|give)\b/i.test(t))));

/**
 * Reads the amounts in a message. foods: the donor's estimate, each with "counted" if the driver already gave it.
 * asked: 'amounts' or 'confirm' while the agent is waiting for an answer about the count.
 */
export function readCount(text, { foods, asked = null }, { unitRe, unitOf }) {
  let t = ` ${text} `;
  const known = [...foods.keys()].sort((a, b) => foods[b].food_item.length - foods[a].food_item.length);
  for (const i of known) t = t.replace(new RegExp(`(?<![a-z0-9])${foods[i].food_item.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9])`, 'gi'), `\u00ab${i}\u00bb`);
  const qty = `(\\d+(?:\\.\\d+)?)\\s*(${unitRe})\\b`;
  t = t.replace(/(\d),(?=\d{3}\b)/g, '$1').replace(new RegExp(`\\(?\\b(?:instead\\s+of|rather\\s+than|out\\s+of|against|not|vs\\.?)\\s+(?:the\\s+)?(?:estimated\\s+)?${qty}\\)?`, 'gi'), ' ');
  const same = asked === 'confirm' ? /\b(?:same|match(?:es|ed)?|as\s+estimated)\b/i : SAME; // "that's correct" then means the amounts shown
  const about = ['amounts', 'confirm'].includes(asked) || new RegExp(qty, 'i').test(t) || /\b(?:estimat\w*|donor|collect\w*|pick\w*|got|received)\b/i.test(text);
  const found = new Map();
  let unsure = false; // an amount that could be for more than one food
  const put = (said, quantity, unit) => {
    const m = said === UNNAMED ? [] : meant(foods, said);
    if (m.length > 1 || said === UNNAMED) unsure = true;
    const name = m.length === 1 ? m[0].food_item : said;
    found.set(normName(name), { food_item: name, quantity, unit });
  };
  const copy = (f, quantity = f.quantity) => put(f.food_item, quantity, f.unit);
  let rest = null;

  for (const clause of t.split(/[,;\n!?]|\.(?!\d)|\band\b|\bbut\b|&|\+/i)) {
    const marks = [...clause.matchAll(new RegExp(qty, 'gi'))];
    const name = (s) => { const m = /\u00ab(\d+)\u00bb/.exec(s); return m ? foods[m[1]].food_item : s.replace(/[^\p{L}\p{N}' -]/gu, ' ').split(/\s+/).filter((w) => w && !FILLER.has(w.toLowerCase()) && !/^(?:opp)?\d+$/i.test(w)).join(' '); };
    if (marks.length) {
      const before = marks.length > 1 && name(clause.slice(0, marks[0].index)); // "rice 20 kg dal 10 kg", or "20 kg rice 10 kg dal"
      marks.forEach((m, i) => {
        const end = m.index + m[0].length;
        const label = marks.length === 1 ? name(`${clause.slice(0, m.index)} ${clause.slice(end)}`)
          : before ? name(clause.slice(i ? marks[i - 1].index + marks[i - 1][0].length : 0, m.index)) : name(clause.slice(end, marks[i + 1]?.index));
        put(label || UNNAMED, Number(m[1]), unitOf(m[2]));
      });
      continue;
    }
    let named = [...clause.matchAll(/\u00ab(\d+)\u00bb/g)].map((m) => foods[m[1]]);
    if (!named.length) { // "rice" for "jeera rice", if no other food is rice
      const near = foods.filter((f) => words(f.food_item).some((w) => w.length > 2 && !FILLER.has(w) && words(clause).includes(w)));
      if (near.length === 1) named = near;
    }
    const gone = MISSING.test(clause) || /\bno\s+\u00ab/i.test(clause);
    if (gone && named.length) named.forEach((f) => copy(f, 0));
    else if (gone && /\b(?:rest|others?|else)\b/i.test(clause)) rest = 0;
    else if (about && same.test(clause) && !NOT.test(clause)) { if (named.length) named.forEach((f) => copy(f)); else rest = 1; }
  }
  if (rest !== null && !unsure) {
    const left = foods.filter((f) => !found.has(normName(f.food_item)));
    const open = left.filter((f) => !f.counted);
    // "the rest is the same" is about what has not been counted. On its own, "same" is about all of it.
    for (const f of found.size || open.length ? open : left) copy(f, rest * f.quantity);
  }
  return [...found.values()];
}

/** Matches the driver's names to the donor's: "rice" is "jeera rice" if no other food on the list is rice. */
export function mergeCount(estimated, before, said) {
  const items = before.map((i) => ({ ...i }));
  const unclear = [];
  for (const i of said) {
    const n = normName(i.food_item);
    let to = meant(estimated, i.food_item);
    if (!to.length && n === UNNAMED) {
      const open = estimated.filter((e) => !items.some((x) => normName(x.food_item) === normName(e.food_item)));
      to = open.length ? open : estimated;
    }
    if (to.length > 1) { unclear.push({ ...i, among: to.map((e) => e.food_item) }); continue; }
    const item = { ...i, food_item: to[0]?.food_item || i.food_item };
    const at = items.findIndex((x) => normName(x.food_item) === normName(item.food_item));
    if (at >= 0) items[at] = item; else items.push(item);
  }
  return { items: items.filter((i) => i.quantity > 0 || meant(estimated, i.food_item).length), unclear };
}

const grams = (i) => Math.round(i.quantity * (i.unit === 'KG' ? 1000 : 1));
const amount = (quantity, unit) => `${Math.round(quantity * 100) / 100} ${unit === 'KG' ? 'kg' : unit === 'G' ? 'g' : unit.toLowerCase()}`;
/** One line for each food, and whether everything is counted and equal. */
export function compareCount(estimated, items) {
  const find = (e) => items.find((x) => normName(x.food_item) === normName(e.food_item));
  let same = true;
  const missing = [];
  const lines = estimated.map((e) => {
    const a = find(e), was = amount(e.quantity, e.unit);
    if (!a) { missing.push(e.food_item); same = false; return `${e.food_item}: ${was} estimated, not counted yet`; }
    if (a.quantity === 0) { same = false; return `${e.food_item}: none collected, ${was} estimated`; }
    const is = amount(a.quantity, a.unit), weight = isWeight(a.unit) && isWeight(e.unit);
    if (!weight && a.unit !== e.unit) { same = false; return `${e.food_item}: ${is} collected, ${was} estimated (different units)`; }
    const [x, y] = weight ? [grams(a), grams(e)] : [a.quantity, e.quantity];
    if (x === y) return `${e.food_item}: ${is} collected, as estimated`;
    same = false;
    const gap = Math.abs(x - y);
    return `${e.food_item}: ${is} collected, ${was} estimated (${weight ? (gap >= 1000 ? amount(gap / 1000, 'KG') : amount(gap, 'G')) : amount(gap, e.unit)} ${x < y ? 'less' : 'more'}, ${Math.round((gap / y) * 100) || 'under 1'}%)`;
  });
  for (const i of items) if (i.quantity > 0 && !estimated.some((e) => normName(e.food_item) === normName(i.food_item))) { same = false; lines.push(`${i.food_item}: ${amount(i.quantity, i.unit)} collected, not in the estimate`); }
  return { lines, missing, same };
}
