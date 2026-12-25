// Positions and rough road distances. Nothing here calls an outside map service.

// Approximate area centres. They give the pincode distance table its starter values, and stand in for a place without an exact position.
// The admin can correct any distance on the Distances tab.
export const CENTRES = {
  500008: [17.42, 78.37], 500034: [17.415, 78.44], 500033: [17.43, 78.41], 500032: [17.44, 78.35], 500081: [17.45, 78.39],
  500084: [17.47, 78.36], 500072: [17.49, 78.4], 500016: [17.437, 78.448], 500003: [17.44, 78.5],
};

/** 1.4: roads are longer than a straight line. */
const road = ([la1, lo1], [la2, lo2]) => Math.hypot((la1 - la2) * 111, (lo1 - lo2) * 111 * Math.cos((la1 * Math.PI) / 180)) * 1.4;
export const roughKm = (a, b) => Math.max(1, Math.round(road(a, b)));
export const roadKm = (a, b) => (a && b ? Math.round(road(a, b) * 10) / 10 : null);

export const validPosition = (lat, lng) => Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;

/** The exact position in a Google Maps link, if the link has one. Links that only hold a name or are shortened do not. */
export function linkPosition(link) {
  const s = String(link || '').replace(/%2C/gi, ',');
  const n = '(-?\\d{1,3}\\.\\d+)';
  for (const re of [`!3d${n}!4d${n}`, `[?&](?:q|query|ll|destination)=(?:loc:)?${n},[+\\s]*${n}`, `@${n},${n}`]) {
    const m = new RegExp(re).exec(s);
    if (m && validPosition(Number(m[1]), Number(m[2]))) return [Number(m[1]), Number(m[2])];
  }
  return null;
}
export const placePosition = ({ map_link, pincode }) => linkPosition(map_link) || CENTRES[pincode] || null;
export const mapUrl = (lat, lng) => `https://maps.google.com/?q=${lat},${lng}`;
