// Dates in the NGO's own time zone. Cloudflare's computers run on UTC, so nothing may rely on the machine's zone.
export function createClock(timeZone = 'Asia/Kolkata') {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
  const shown = new Intl.DateTimeFormat('en-IN', { timeZone, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
  const offset = (ms) => {
    const p = Object.fromEntries(parts.formatToParts(ms).map((x) => [x.type, Number(x.value)]));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
  };
  const fromLocal = (asUtc) => asUtc - offset(asUtc - offset(asUtc));
  const iso = (ms) => new Date(ms + offset(ms)).toISOString();
  return {
    timeZone,
    fmt: (ms) => (ms ? shown.format(ms) : 'not set'),
    /** 2026-12-24T14:30 */
    isoLocal: (ms) => iso(ms).slice(0, 16),
    date: (ms) => iso(ms).slice(0, 10),
    parse(text) {
      const m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)/.exec(text || '');
      return m ? fromLocal(Date.UTC(m[1], m[2] - 1, m[3], m[4], m[5])) : null;
    },
    /** The given time on the local day of `ms`, plus whole days. */
    at(ms, hour, minute, days = 0) {
      const d = new Date(ms + offset(ms));
      return fromLocal(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + days, hour, minute));
    },
  };
}
