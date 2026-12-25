// The driver's food check, read from chat messages. A field is filled only when the message clearly answers it.
export const CHECK = {
  type: { ask: 'Is the food cooked or packaged?', values: ['Cooked', 'Packaged', 'Unsure'] },
  time_cooked: { ask: 'When was it cooked, or how long ago? If you don\'t know, reply "unsure".' },
  held: { ask: 'Was it held hot or chilled? Reply hot, chilled, neither or unsure.', values: ['Hot', 'Chilled', 'No', 'Unsure'] },
  covered: { ask: 'Is the container covered? Reply yes, no or unsure.', values: ['Yes', 'No', 'Unsure'] },
  normal: { ask: 'Does the food look and smell normal? Reply yes, no or unsure.', values: ['Yes', 'No', 'Unsure'] },
};
export const nextCheck = (check) => Object.keys(CHECK).find((k) => !check[k]) || null;
/** Keeps only answers the form would also accept. */
export function cleanCheck(c) {
  const out = {};
  for (const [k, { values }] of Object.entries(CHECK)) {
    const v = String(c?.[k] ?? '').trim();
    // An AI may write "Not stated" where the message has no answer. That is not an answer: the driver must still be asked.
    if (values ? values.includes(v) : v && !/^(?:not (?:stated|given|mentioned|known|specified|provided)|null|none|unknown|n\/?a|-)\.?$/i.test(v)) out[k] = v.slice(0, 80);
  }
  return out;
}
export const checkText = (c) => `${c.type}; cooked ${c.time_cooked}; held hot or chilled: ${c.held}; covered: ${c.covered}; looks and smells normal: ${c.normal}`;
/** The answers that need the NGO admin to decide. */
export const badAnswers = (c) => [c.type === 'Unsure' && 'cooked or packaged', /unsure|don'?t know|not sure/i.test(c.time_cooked) && 'time cooked', ['No', 'Unsure'].includes(c.held) && 'held hot or chilled',
  c.covered !== 'Yes' && 'container covered', c.normal !== 'Yes' && 'looks and smells normal'].filter(Boolean);

const UNSURE = /\b(?:unsure|not\s+sure|no\s+idea|(?:don'?t|do\s+not|can'?t|cannot)\s+(?:know|say|tell))\b/i;
const NOT = /\b(?:not|never|no|isn'?t|wasn'?t|aren'?t|weren'?t|doesn'?t|don'?t|without)\b/i;
const AGO = /\b(?:about\s+|around\s+)?(?:\d+(?:\.\d+)?|an?|one|two|three|four|five|six|half\s+an?|a\s+few)(?:\s+and\s+a\s+half)?\s*(?:hours?|hrs?|minutes?|mins?)(?:\s+(?:ago|back|before))/i;
const CLOCK = /\b(?:cooked|made|prepared)\b[^,;.\n]*?\b((?:(?:at|around|about|by)\s+)?\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm)|(?:early\s+)?(?:this\s+|yesterday\s+)?(?:morning|afternoon|evening)|last\s+night|yesterday|just\s+now)\b/i;

/** asked: the food check question the agent is waiting for, if any. */
export function readCheck(text, asked = null) {
  const out = {};
  const t = text.trim();
  if (/\?\s*$/.test(t)) return out;
  // The more careful answer wins: "looks normal but smells sour" is a No.
  const rank = { Yes: 0, Unsure: 1, No: 2 };
  const put = (k, v) => { if (!out[k] || (rank[v] ?? 0) > (rank[out[k]] ?? 0)) out[k] = v; };
  for (const c of t.split(/[,;\n!]|\.(?!\d)|\band\b(?!\s+smell)|\bbut\b/i)) {
    const unsure = UNSURE.test(c), not = NOT.test(c);
    const time = AGO.exec(c)?.[0] || CLOCK.exec(c)?.[1];
    if (time && !not) out.time_cooked = time.trim();
    else if (unsure && /\b(?:when|time|how\s+long)\b/i.test(c)) out.time_cooked = 'unsure';
    const amount = /\d\s*(?:kgs?|kilos?|g|gms?|grams?|plates?|packets?|packs?|pieces?|pcs|box(?:es)?|trays?|lit(?:re|er)s?)\b/i.test(c); // "24 kg cooked rice" names the food
    if (/\bcooked\b/i.test(c) && !not && !unsure && (!amount || time)) out.type = 'Cooked';
    else if (/\b(?:pre-?)?packaged\b/i.test(c) && !not && !unsure && !amount) out.type = 'Packaged';
    if (/\b(?:hot|chilled|refrigerated|fridge|ice\s?box|room\s+temperature)\b/i.test(c)) {
      if (unsure) put('held', 'Unsure');
      else if (not || /room\s+temperature/i.test(c)) out.held = 'No';
      else out.held = /\bhot\b/i.test(c) ? 'Hot' : 'Chilled';
    }
    if (/\buncovered\b|\bno\s+(?:lid|cover)\b|\b(?:container|lid|box|tray)s?\s+(?:is|are|was|were)\s+open\b/i.test(c)) put('covered', 'No');
    else if (/\b(?:covered|lids?|closed|sealed)\b/i.test(c)) put('covered', unsure ? 'Unsure' : not ? 'No' : 'Yes');
    if (/\b(?:spoil\w*|sour|stale|rotten|mou?ldy|(?:smells?|looks?)\s+(?:bad|off|odd|strange|weird|funny))\b/i.test(c)) put('normal', not ? 'Unsure' : 'No');
    else if (/\bnormal\b|\b(?:looks?|smells?)\b.*\b(?:fine|good|ok|okay|fresh)\b/i.test(c)) put('normal', unsure ? 'Unsure' : not ? 'No' : 'Yes');
  }
  if (asked && CHECK[asked] && !out[asked]) {
    const yes = /^\s*(?:yes|yeah|yep)\b/i.test(t) && !NOT.test(t) && !/\bbut\b/i.test(t), no = /^\s*(?:no|nope|not?\s+(?:really|at all))\b/i.test(t);
    if (UNSURE.test(t)) out[asked] = asked === 'time_cooked' ? 'unsure' : 'Unsure';
    else if (['covered', 'normal'].includes(asked) && (yes || no)) out[asked] = yes ? 'Yes' : 'No';
    else if (asked === 'held' && (/^\s*(?:neither|none)\b/i.test(t) || /^\s*(?:no|nope)\s*[.!]*\s*$/i.test(t))) out.held = 'No';
    else if (asked === 'time_cooked' && !NOT.test(t) && t.length <= 60 && !/\d\s*(?:kg|kilo|g\b|plate|packet|piece|box|tray|lit)/i.test(t) && /\d\s*(?:am|pm|hours?|hrs?|h|minutes?|mins?)\b|\d[:.]\d{2}|\b(?:hours?|minutes?|morning|afternoon|evening|night|noon|yesterday|just\s+now)\b/i.test(t)) out.time_cooked = t.replace(/[.!]+$/, '');
  }
  return out;
}
