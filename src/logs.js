// What the NGO admin sees on the Logs tab: errors, problems people report, recent activity and the app's health.
const DAY = 86400000;
const KEEP = 300; // newest entries kept for each level, so a flood of notices cannot push out the errors

/** Error text can quote what was being handled. Anything secret or personal is taken out before it is stored. */
export const redact = (text, max) => String(text ?? '')
  .replace(/data:[\w/+.-]+;base64,[A-Za-z0-9+/=]*/g, '[photo]')
  .replace(/sk-[\w-]{8,}/g, '[key]')
  .replace(/((?:password|passwd|secret|token|code|cookie|authorization|api[_-]?key)["']?\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;}]+)/gi, '$1[removed]')
  .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]')
  .replace(/\+?\d[\d\s-]{8,}\d/g, '[number]')
  .replace(/\b[A-Za-z0-9_-]{32,}\b/g, '[removed]')
  .trim().slice(0, max);

export function createLogs({ one, all, quietRun, bump, now, mode, ai, say, sayAdmin, need, str }) {
  const nameOf = (role, id) => {
    if (id === null || id === undefined) return null;
    if (role === 'driver') { const v = one('SELECT vehicle_number,driver FROM vehicles WHERE id=?', Number(id)); return v ? `${v.driver} (${v.vehicle_number})` : null; }
    if (role === 'donor') { const d = one('SELECT id,name FROM donors WHERE id=?', String(id)); return d ? `${d.name} (${d.id})` : null; }
    return role === 'admin' ? 'NGO admin' : null;
  };

  /** Never throws: a problem with the log must not cause another problem. Returns a reference such as E12. */
  function record({ level = 'Error', source = 'Server', role = null, user = null, action = '', message, detail = '' }) {
    try {
      const m = redact(message, 300) || 'Unknown error', d = redact(detail, 2000), a = str(action, 60), who = nameOf(role, user) || (role ? `${role}, not signed in` : 'The app');
      const same = one('SELECT id,checked FROM logs WHERE level=? AND source=? AND who=? AND action=? AND message=? AND last_at>?', level, source, who, a, m, now() - DAY);
      if (same) {
        quietRun('UPDATE logs SET n=n+1, last_at=?, checked=0 WHERE id=?', now(), same.id);
        if (same.checked) bump();
        return `E${same.id}`;
      }
      const r = quietRun('INSERT INTO logs (level,source,who,action,message,detail,first_at,last_at) VALUES (?,?,?,?,?,?,?,?)', level, source, who, a, m, d, now(), now());
      const id = Number(r.lastInsertRowid);
      quietRun('DELETE FROM logs WHERE level=? AND (last_at<? OR id NOT IN (SELECT id FROM logs WHERE level=? ORDER BY last_at DESC, id DESC LIMIT ?))', level, now() - 30 * DAY, level, KEEP);
      if (level === 'Error') bump();
      return `E${id}`;
    } catch (e) { console.error('The log could not be written:', e); return null; }
  }

  // ---------- problems reported by donors and drivers ----------
  function report(role, userId, { text, opportunity_id } = {}) {
    const what = str(text, 1000);
    need(what.length >= 5, 'Describe the problem in a few words.');
    need(one("SELECT count(*) n FROM issues WHERE role=? AND user_id=? AND status='Open'", role, String(userId)).n < 10, 'You already have 10 open problems. The NGO admin can see them.');
    const own = opportunity_id && one(`SELECT id FROM opportunities WHERE id=? AND ${role === 'donor' ? 'donor_id' : 'vehicle_id'}=?`, str(opportunity_id, 20), role === 'donor' ? userId : Number(userId));
    const opp = own?.id || null;
    const who = nameOf(role, userId);
    const id = Number(quietRun("INSERT INTO issues (role,user_id,who,opportunity_id,text,status,created_at) VALUES (?,?,?,?,?,'Open',?)", role, String(userId), who, opp, what, now()).lastInsertRowid);
    sayAdmin(`Problem P${id} reported by ${who}${opp ? ` about ${opp}` : ''}: ${what}`, { opp, actions: [{ type: 'tab', tab: 'logs', label: 'Open logs' }] });
    return { ref: `P${id}`, opp };
  }
  function resolve(id, note) {
    const i = one('SELECT * FROM issues WHERE id=?', Number(id));
    need(i, 'That problem is not on record.', 404);
    need(i.status === 'Open', 'That problem is already resolved.');
    const answer = str(note, 500);
    need(answer, 'Write a short answer for the person who reported it.');
    quietRun("UPDATE issues SET status='Resolved', note=?, resolved_at=? WHERE id=?", answer, now(), i.id);
    say(i.role, i.user_id, `The problem you reported (P${i.id}) is resolved. The NGO admin says: ${answer}`, { opp: i.opportunity_id });
  }

  // ---------- health ----------
  const counts = () => ({
    open_problems: one("SELECT count(*) n FROM issues WHERE status='Open'").n,
    new_errors: one("SELECT count(*) n FROM logs WHERE level='Error' AND checked=0").n,
  });
  function health() {
    const last = Number(one("SELECT v FROM meta WHERE k='last_tick'")?.v) || null;
    const day = now() - DAY;
    const c = counts();
    const failed = one("SELECT last_at FROM logs WHERE source=? AND last_at>? ORDER BY last_at DESC", ai, day);
    const seen = (level) => one('SELECT count(*) n FROM logs WHERE level=? AND last_at>?', level, day).n;
    const checks = [
      { name: 'App and database', ok: true, text: 'Working' },
      { name: 'Background checks', ok: Boolean(last && now() - last < 5 * 60000), text: last ? 'Last ran' : 'Not run yet', at: last },
      { name: 'Reading messages', ok: mode === 'patterns' || !failed, text: mode === 'patterns' ? 'Text patterns. No AI is connected' : failed ? `${ai} failed at times, so the app used its own rules instead` : `${ai} is connected` },
      { name: 'Errors in the last 24 hours', ok: !seen('Error'), text: String(seen('Error')) },
      { name: 'Open problems', ok: !c.open_problems, text: String(c.open_problems) },
    ];
    return { ok: checks.every((x) => x.ok), checks };
  }
  const view = () => ({
    now: now(), health: health(),
    issues: all("SELECT * FROM issues ORDER BY status='Resolved', id DESC LIMIT 200").map((i) => ({ ...i, ref: `P${i.id}` })),
    logs: all('SELECT * FROM logs ORDER BY last_at DESC, id DESC LIMIT 900').map((l) => ({ ...l, ref: `E${l.id}` })),
    activity: all('SELECT who,action,detail,created_at FROM audit ORDER BY id DESC LIMIT 200'),
  });
  function markChecked() { quietRun('UPDATE logs SET checked=1'); bump(); }
  /** For the admin's chat. */
  function summary() {
    const h = health(), errors = all("SELECT * FROM logs WHERE level='Error' AND checked=0 ORDER BY last_at DESC LIMIT 3"), open = all("SELECT * FROM issues WHERE status='Open' ORDER BY id DESC LIMIT 5");
    return [h.ok ? 'The app is working normally. No errors in the last 24 hours and no open problems.' : 'Some things need a look:', ...(h.ok ? [] : h.checks.filter((c) => !c.ok).map((c) => `${c.name}: ${c.text}`)),
      ...open.map((i) => `P${i.id}, ${i.who}: ${i.text.slice(0, 150)}`), ...errors.map((l) => `E${l.id}, ${l.who}: ${l.message}${l.n > 1 ? ` (${l.n} times)` : ''}`)].join('\n');
  }
  return { record, report, resolve, counts, view, markChecked, summary };
}
