// The brief's rules as plain calculations. No database and no AI in here.

const KG = { KG: 1, G: 0.001 };
export const isWeight = (unit) => unit in KG;
export const normName = (s) => String(s).toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
const round = (n) => Math.round(n * 100) / 100;

/** Weight in kg, counting only items measured by weight. */
export const totalKg = (items) => round(items.reduce((t, i) => t + (isWeight(i.unit) ? i.quantity * KG[i.unit] : 0), 0));

/** Food available on the brief's scale (1 kg feeds 1 person). Other units use the servings estimate. */
export const available = (items) =>
  round(items.reduce((t, i) => t + (isWeight(i.unit) ? i.quantity * KG[i.unit] : Number(i.servings) || 0), 0));

/** Section 7 decision table. */
export function band(ratio) {
  if (ratio >= 3) return 'far-too-much';
  if (ratio > 1.5) return 'too-much';
  if (ratio >= 0.75) return 'fits';
  if (ratio > 0.5) return 'short';
  return 'far-too-short';
}

/**
 * Pick a hunger spot. `spots` must already be limited to Approved ones and carry `km` (0 = same pincode, null = unknown).
 * Returns { action: 'proceed'|'ask', spots: [ids], notify, options: [plans from rankPlans, best first], ranked }.
 */
export function matchSpot(food, spots, nearbyKm) {
  const ranked = spots
    .map((s) => ({ ...s, ratio: round(food / s.people), band: band(food / s.people) }))
    .sort((a, b) => (a.km ?? 1e9) - (b.km ?? 1e9) || Math.abs(1 - a.ratio) - Math.abs(1 - b.ratio));
  if (!ranked.length) return { action: 'ask', noFit: true, options: [], ranked };

  const first = ranked[0];
  const proceed = (s, notify = null) => ({ action: 'proceed', spots: [s.id], notify, options: [], ranked });
  const near = (s) => s.km !== null && s.km <= nearbyKm;

  if (first.band === 'fits') return proceed(first);
  if (first.band === 'too-much') {
    const better = ranked.find((s) => s.band === 'fits' && near(s));
    return better
      ? proceed(better, `${first.name} is closer but would get too much food (ratio ${first.ratio}), so I chose ${better.name} (ratio ${better.ratio}).`)
      : proceed(first, `This is more food than ${first.name} needs (ratio ${first.ratio}), and no better fit is nearby.`);
  }
  if (first.band === 'short') return proceed(first, `The food is short for ${first.name} (ratio ${first.ratio}).`);

  // 3 or more, or 0.5 or less: the agent works out a plan, and the admin approves it before anything moves.
  const plans = rankPlans(food, spots);
  return { action: 'ask', noFit: !ranked.some((s) => ['fits', 'too-much', 'short'].includes(s.band)), options: plans, ranked, first };
}

/**
 * Every single hunger spot and every pair, best plan first: the nearest one that fits, then the pair that fits best, then whatever comes closest.
 * Each plan is { ids, names, people, ratio, band, km } (km null = not on record).
 */
export function rankPlans(food, spots) {
  const make = (list) => {
    const people = list.reduce((t, s) => t + s.people, 0);
    return { ids: list.map((s) => s.id), names: list.map((s) => s.name), each: list.map((s) => s.people), people, ratio: round(food / people), band: band(food / people), km: list.some((s) => s.km === null) ? null : Math.max(...list.map((s) => s.km)) };
  };
  const plans = spots.map((s) => make([s]));
  for (let i = 0; i < spots.length; i++) for (let j = i + 1; j < spots.length; j++) plans.push(make([spots[i], spots[j]].sort((a, b) => (a.km ?? 1e9) - (b.km ?? 1e9))));
  const group = (p) => (p.band !== 'fits' ? 2 : p.ids.length - 1);
  const off = (p) => Math.abs(Math.log(food / p.people)), far = (p) => p.km ?? 1e9;
  return plans.sort((a, b) => group(a) - group(b) || (group(a) ? off(a) - off(b) || far(a) - far(b) : far(a) - far(b) || off(a) - off(b)));
}

/** Largest gap between what the donor estimated and what the driver found, in percent. */
export function mismatchPercent(estimated, actual) {
  const key = (i) => normName(i.food_item);
  const amount = (i) => (isWeight(i.unit) ? i.quantity * KG[i.unit] : i.quantity);
  let worst = 0;
  for (const e of estimated) {
    const a = actual.find((x) => key(x) === key(e) && isWeight(x.unit) === isWeight(e.unit));
    worst = Math.max(worst, Math.abs((a ? amount(a) : 0) - amount(e)) / amount(e));
  }
  if (actual.some((a) => a.quantity > 0 && !estimated.some((e) => key(e) === key(a)))) worst = Math.max(worst, 1);
  return Math.round(worst * 1000) / 10;
}

/** Rule D: the same set of food items. */
export const sameItems = (a, b) => {
  const set = (x) => [...new Set(x.map((i) => normName(i.food_item)))].sort().join('|');
  return set(a) === set(b);
};

export const UNITS = ['KG', 'G', 'Pieces', 'Plates', 'Packets', 'Boxes', 'Trays', 'Litres'];

/** Clean a list of items from a form or the reader. Throws nothing: bad rows are dropped. */
export function cleanItems(items) {
  if (!Array.isArray(items)) return [];
  return items.slice(0, 40).map((i) => {
    const unit = UNITS.find((u) => u.toLowerCase() === String(i?.unit || '').toLowerCase()) || null;
    const out = { food_item: String(i?.food_item || '').trim().slice(0, 80), quantity: Number(i?.quantity), unit };
    const servings = Number(i?.servings);
    if (unit && !isWeight(unit) && servings > 0 && servings < 1e5) out.servings = servings;
    return out;
  }).filter((i) => i.food_item && Number.isFinite(i.quantity) && i.quantity >= 0 && i.quantity < 1e6);
}
