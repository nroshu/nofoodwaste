// The options the AI may choose from when it picks a hunger spot and a driver.
// The rules make this list, so every option on it is allowed: the AI cannot choose anything else.

const MAX_SPOTS = 5, MAX_DRIVERS = 8;

/**
 * The single hunger spots the brief allows for this food without asking the admin. `ranked` and `chosen` come from matchSpot.
 * More food than a place needs is only allowed where the rules allow it: when no better fit is nearby.
 */
export const shortlist = (ranked, chosen, nearbyKm) =>
  ranked.filter((s) => s.id === chosen || (['fits', 'short'].includes(s.band) && s.km !== null && s.km <= nearbyKm)).slice(0, MAX_SPOTS);

/** Every place with every free driver who can deliver there in time. In record order, so the order says nothing about which is best. */
export function pairUp(places, vehicles, planFor) {
  const near = (p) => p.km ?? Infinity;
  return places.flatMap((place) => vehicles.map((v) => ({ key: `${place.ids.join('+')} V${v.id}`, place, plan: planFor(place.ids, v) }))
    .filter((o) => o.plan.inTime).sort((a, b) => near(a.plan) - near(b.plan)).slice(0, MAX_DRIVERS))
    .sort((a, b) => a.key.localeCompare(b.key, 'en', { numeric: true }));
}

/** With one place and no driver whose whereabouts are known, there is nothing to weigh up. */
export const worthAsking = (options) => options.length > 1 && (new Set(options.map((o) => o.place.ids.join('+'))).size > 1 || options.some((o) => o.plan.km !== null));

export const CHOICE_PROMPT = `You choose where surplus food goes and who drives it, for AnnSetu, a food rescue agent run by an NGO.

You get the amount of food, the time it stays safe, and the options. Every option already meets the safety rules and can be delivered in time. Weigh up:
- the match: how close food_for_people is to the people at the hunger spot. Neither waste nor a shortage is good
- the time left after delivery (spare_minutes), and a short trip
- fairness between hunger spots: one that has had no food lately, or has none on its way, comes before one that was just served
- fairness between drivers: when little else differs, prefer the one with fewer recent jobs

null means not known. Do not guess what it is. The order of the options has no meaning.
Give one short sentence as the reason, under 200 characters, for the NGO admin. Use only facts from the options, and refer to places and drivers by the codes given, such as HSP5 and V3.`;

export const choiceSchema = (keys) => ({
  type: 'object', additionalProperties: false, required: ['reason', 'option'],
  properties: { reason: { type: 'string' }, option: { type: 'string', enum: keys } },
});
