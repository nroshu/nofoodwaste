// Asks an open model on Cloudflare Workers AI for JSON. The binding (env.AI) needs no key: it belongs to the Cloudflare account.
// These models do not always keep to the schema, so every reply is checked here before the app uses it.

const USD_PER_NEURON = 0.011 / 1000;

/** What an unusable value becomes: always "not stated", never a guess. undefined = there is no such value, so the whole part is dropped. */
const blank = (s) => (s.anyOf ? null : s.type === 'array' ? [] : s.type === 'string' ? (s.enum ? s.enum.find((x) => ['Not stated', 'none'].includes(x)) : '') : undefined);

/** Fits a reply to one of the app's schemas. Throws if a part that has no "not stated" is wrong, such as the intent. */
export function fit(schema, v) {
  const no = () => { throw new Error('not as expected'); };
  if (schema.anyOf) return v === undefined || v === null || v === '' || v === 'null' ? null : fit(schema.anyOf.find((s) => s.type !== 'null'), v);
  if (schema.type === 'object') {
    if (!v || typeof v !== 'object' || Array.isArray(v)) no();
    return Object.fromEntries(Object.entries(schema.properties).map(([k, s]) => {
      try { return [k, fit(s, v[k])]; } catch (e) {
        if (s.type === 'object') return [k, fit(s, {})];
        const none = blank(s);
        if (none === undefined) throw e;
        return [k, none];
      }
    }));
  }
  if (schema.type === 'array') return Array.isArray(v) ? v.flatMap((x) => { try { return [fit(schema.items, x)]; } catch { return []; } }) : [];
  if (schema.type === 'number') { const n = typeof v === 'string' && v.trim() ? Number(v) : v; return Number.isFinite(n) ? n : no(); }
  if (schema.type === 'boolean') return typeof v === 'boolean' ? v : no();
  if (typeof v !== 'string') no();
  return !schema.enum || schema.enum.includes(v) ? v : schema.enum.find((x) => x.toLowerCase() === v.trim().toLowerCase()) ?? no();
}

const HINTS = {
  donor: 'ready_by and safe_until are different things: "fine till", "good until", "eat before" is safe_until. Leave a time out unless the message gives it. "lots of rice" has no quantity, so leave the item out. Asking when or whether the driver comes is where.',
  driver: 'Something that will happen later ("I will deliver at 5") is status, not deliver. Handing the food to the hunger spot is deliver. Anything about how the food looks, smells, is covered or kept is pickup with check filled: steaming or warm = Hot, from the fridge = Chilled, no lid = covered No, a bad smell = normal No. Leave every check that the message does not mention as Not stated.',
  admin: 'Asking for details of people, places, vehicles or requests is query. Asking what needs a decision is pending.',
};

/** Units used since the free allowance last started again, at 00:00 UTC. Counted from the app's own records. */
export const unitsToday = (db, now) => db.prepare("SELECT COALESCE(SUM(cost_usd),0) c FROM usage WHERE mode='cloudflare' AND created_at>=?").get(now - (now % 864e5)).c / USD_PER_NEURON;

// Cloudflare puts its own error number at the start of the message.
const STATUS = { 3036: 402, 3040: 503, 3007: 504, 3008: 504, 5007: 404, 5028: 410, 5035: 403, 5016: 403, 3023: 403 };

const textOf = (r) => r?.choices?.[0]?.message?.content ?? r?.response ?? null;

/** ai: the binding. settings: see cloudflare_ai in config.json. spent(): units used today, so that the app stops itself before anything could be charged. */
export function cloudflareAi(ai, settings, spent = () => 0) {
  const { model, neurons_per_million_tokens: rate } = settings;
  return async (system, schema, content) => {
    const hint = HINTS[/The sender is a (\w+)/.exec(system)?.[1]];
    // The schema goes in the prompt: with a strict format these models can fill the whole reply with blank space.
    if (settings.daily_units && spent() >= settings.daily_units) throw Object.assign(new Error('daily limit'), { status: 402 });
    const r = await ai.run(model, {
      messages: [{ role: 'system', content: `${system}${hint ? `\n${hint}` : ''}\n\nReply with one JSON object on one line that fits this JSON Schema, and nothing else:\n${JSON.stringify(schema)}` }, { role: 'user', content }],
      temperature: 0, max_tokens: 700, response_format: { type: 'json_object' }, chat_template_kwargs: { enable_thinking: false },
    }).catch((e) => { throw Object.assign(e, { status: STATUS[/\b(\d{4}):/.exec(e.message)?.[1]] }); });
    const input = r?.usage?.prompt_tokens ?? 0, output = r?.usage?.completion_tokens ?? 0;
    const usage = { mode: 'cloudflare', model, input, output, cost: ((input * rate.input + output * rate.output) / 1e6) * USD_PER_NEURON };
    if (r?.choices?.[0]?.finish_reason === 'length') return { usage, parsed: null, why: 'the reply was cut off' };
    const raw = textOf(r);
    try { return { usage, parsed: fit(schema, typeof raw === 'string' ? JSON.parse(raw.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, '')) : raw) }; } catch { return { usage, parsed: null, why: 'unreadable reply' }; }
  };
}

// ---------- checking what the model read ----------
const WORDS = Object.fromEntries('zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ').map((w, n) => [w, n]));
'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ').forEach((w, n) => { WORDS[w] = 20 + n * 10; });
Object.assign(WORDS, { fourty: 40, a: 1, an: 1, half: 0.5, couple: 2, dozen: 12 });
/** Every number in the text, in digits or in words: "twenty five", "a hundred and twenty", "two dozen", "two and a half". */
export function numbersIn(text) {
  const out = new Set(), t = text.toLowerCase().replace(/(\d),(?=\d{3}\b)/g, '$1');
  let n = null;
  const end = () => { if (n !== null) out.add(n); n = null; };
  for (const w of t.match(/\d+(?:\.\d+)?|[a-z]+/g) || []) {
    const v = /^\d/.test(w) ? Number(w) : Object.hasOwn(WORDS, w) ? WORDS[w] : null;
    if (w === 'and' || w === 'of') continue;
    if (w === 'hundred' || w === 'dozen' || w === 'thousand') { n = (n ?? 1) * { hundred: 100, dozen: 12, thousand: 1000 }[w]; out.add(n); } else if (v === null) end();
    else if (w === 'a' || w === 'an') { if (n === null) n = 1; } // "two and a half"
    else if (w === 'half') { n = n === null || (n === 1 && /\b(?:half an?|half a)\b/.test(t)) ? 0.5 : n + 0.5; out.add(0.5); } else if (w === 'couple') { n = 2; } else if (n !== null && !/^\d/.test(w) && ((n % 100 === 0 && n && v < 100) || (n % 100 >= 20 && n % 10 === 0 && v < 10 && v > 0))) n += v;
    else { end(); n = v; }
  }
  end();
  return out;
}

const MORNING = /\bmorning\b/i, LATER = /\b(?:afternoon|evening|tonight|night)\b/i;
/** Is this time really in the message? "6" alone could be morning or evening, so it is not enough. */
function timeStated(ms, text, now, clock) {
  if (!ms) return false;
  const [date, hm] = clock.isoLocal(ms).split('T'), [h, m] = hm.split(':').map(Number);
  if (Math.abs(ms - now) < 2 * 60e3) return /\b(?:now|already|immediately|anytime|any time)\b/i.test(text);
  for (const x of text.matchAll(/\b(\d+(?:\.\d+)?|an?|half an|two|three|four|five|six|seven|eight)\s*(hours?|hrs?|minutes?|mins?)\b/gi)) {
    const n = Number(x[1]) || (/half/i.test(x[1]) ? 0.5 : WORDS[x[1].toLowerCase()]);
    if (Math.abs(ms - now - n * (/^h/i.test(x[2]) ? 3600e3 : 60e3)) < 2 * 60e3) return true;
  }
  const today = date === clock.isoLocal(now).split('T')[0];
  if (!today && !/\b(?:tomorrow|midnight|night|tonight)\b/i.test(text)) return false;
  if (m === 0 && ((h === 12 && /\bnoon\b/i.test(text)) || (h === 0 && /\bmidnight\b/i.test(text)))) return true;
  for (const x of text.matchAll(/\b(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|a\.m\.?|p\.m\.?)?(?![\d.]*\s*(?:kgs?|kilos?|g|grams?|pieces|plates|packets|boxes|trays|lit))/gi)) {
    const hour = Number(x[1]), half = (x[3] || '').toLowerCase()[0];
    if (Number(x[2] || 0) !== m || hour % 12 !== h % 12) continue;
    if (hour > 12 ? hour === h : half ? (half === 'p') === (h >= 12) : h >= 12 ? LATER.test(text) : MORNING.test(text)) return true;
  }
  return false;
}

const TALKS_OF = {
  type: /\b(?:cook\w*|made|prepared|packag\w*|packets?|sealed)\b/i, time_cooked: /\b(?:hours?|hrs?|minutes?|mins?|morning|afternoon|evening|night|noon|yesterday|just|\d{1,2}\s*(?:am|pm))\b/i,
  held: /\b(?:hot|warm|steam\w*|heat\w*|cold|chill\w*|cool\w*|fridge|ice|frozen|temperature)\b/i, covered: /\b(?:cover\w*|uncovered|lids?|open|closed|sealed|wrapp?\w*|foil|shut)\b/i,
  normal: /\b(?:smell\w*|look\w*|fresh|spoil\w*|stale|sour|rotten|off|normal|weird|strange|bad)\b/i,
};

const squeeze = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const DOUBT = /\b(?:not|no|never|without|cannot|unable|bad|off|sour|stale|funny|odd|weird|strange|spoil\w*|rotten|half|part(?:ly)?|maybe|unsure|doubt\w*)\b|n['’]?t\b/i;
const LATER_ON = /\b(?:will|going to|about to|yet|not|never|cannot|unable|soon|later|when|before|on (?:my|the) way)\b|n['’]?t\b|['’]ll\b/i;

/**
 * Puts together what the text patterns found and what the model read. The patterns win where they found something, the model fills the gaps,
 * and an amount or time the model gives is used only if it is in the message. Returns null when the model adds nothing safe.
 */
export function combine(patterns, model, { role, text, now, clock, known = [] }) {
  if (['yes', 'no'].includes(model.intent)) return null; // confirming something is never left to a guess
  const said = numbersIn(text), sameAsKnown = (i) => known.some((k) => k.food_item.toLowerCase() === i.food_item.toLowerCase() && k.quantity === i.quantity && k.unit === i.unit);
  const items = (model.items || []).filter((i) => i.quantity > 0 && (said.has(i.quantity) || (role === 'driver' && sameAsKnown(i)))).map((i) => ({ ...i, servings: said.has(i.servings) ? i.servings : null }));
  const inText = (v) => typeof v === 'string' && squeeze(text).includes(squeeze(v));
  const out = { ...model, items };
  for (const k of ['opportunity_id', 'target_id']) if (!inText(out[k])) out[k] = null;
  if (role === 'driver') {
    // An answer to the food check counts only if the message talks about that question. What the patterns read comes first.
    out.check = { ...Object.fromEntries(Object.entries(model.check || {}).filter(([k]) => TALKS_OF[k]?.test(text))), ...patterns.check };
    // "Yes" is the answer that lets food go ahead, so any word of doubt means the driver is asked instead.
    const doubted = (k) => text.split(/[,;.!\n]|\bbut\b|\band\b/i).some((part) => TALKS_OF[k].test(part) && DOUBT.test(part));
    for (const k of ['covered', 'normal']) if (out.check[k] === 'Yes' && !patterns.check[k] && doubted(k)) delete out.check[k];
    if (patterns.items.length) out.items = patterns.items;
    if (out.intent === 'deliver' && LATER_ON.test(text)) out.intent = 'status';
    if (out.intent === 'ack' && DOUBT.test(text)) out.intent = 'problem';
  }
  if (role === 'admin') {
    if (['answer', 'skip', 'change', 'cancel'].includes(out.intent)) return null; // only make sense while the agent is asking, which the patterns handle
    out.place = Object.fromEntries(Object.entries(model.place || {}).map(([k, v]) => [k, typeof v === 'string' ? (inText(v) ? v : null) : typeof v === 'number' ? (said.has(v) ? v : null) : v]));
  }
  if (role === 'donor') {
    const amounts = (l) => l.map((i) => `${i.quantity}${i.unit}`).sort().join();
    if (patterns.items.length && amounts(patterns.items) !== amounts(items)) out.items = patterns.items;
    for (const k of ['ready_by', 'safe_until']) out[k] = patterns[k] ?? (timeStated(model[k], text, now, clock) ? model[k] : null);
    // One time in the message cannot be both.
    if (out.ready_by && out.ready_by === out.safe_until) { if (!patterns.ready_by) out.ready_by = null; else out.safe_until = patterns.safe_until; }
    out.servings = patterns.servings ?? (said.has(model.servings) ? model.servings : null);
    if (patterns.intent === 'request') out.intent = 'request';
    if (!out.ready_by && READY_NOW.test(text)) out.ready_by = now;
  }
  return out;
}

const READY_NOW = /\b(?:any\s?time|right (?:now|away)|immediately|straight\s?away)\b(?!\s+(?:after|from|before|between|tomorrow))/i;
const TIMES = /\b(?:now|noon|midnight|any\s?time|immediately|right away|straight\s?away)\b|\b\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm|a\.m|p\.m)\b|\b(?:till?|until|up to|at|by|before)\s+(?:about\s+|around\s+)?\d{1,2}\b|\b(?:\d+|an?|two|three|four|five|six)\s*(?:hours?|hrs?)\b/gi;
const AMOUNT_WORDS = new RegExp(`\\b(?:${Object.keys(WORDS).filter((w) => !['a', 'an'].includes(w)).join('|')}|hundred|thousand)\\b`, 'i');
/** Are the text patterns sure enough, so that no units are spent? A donor's message is only sure if every amount and time in it was found. */
export function sure(p, { role, text }) {
  if (p.intent === 'other') return false;
  if (role === 'admin' && p.intent === 'query') return Boolean(p.query?.table || p.query?.mention || p.opportunity_id);
  // Part of a food check understood is not enough: "lid is on but smells a bit off" must not lose the smell.
  if (role === 'driver' && ['pickup', 'deliver'].includes(p.intent)) return Object.keys(TALKS_OF).every((k) => p.check[k] || !TALKS_OF[k].test(text));
  if (role !== 'donor' || p.intent !== 'request') return true;
  const times = (text.match(TIMES) || []).length, found = Number(Boolean(p.ready_by)) + Number(Boolean(p.safe_until));
  const amounts = text.replace(TIMES, ' ');
  return found >= Math.min(2, times) && (p.items.length > 0 || !(/\d/.test(amounts) || AMOUNT_WORDS.test(amounts)));
}
