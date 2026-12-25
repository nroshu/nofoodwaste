// The app's web interface: takes a Request, returns a Response. The same code runs on this computer and on Cloudflare.
import { UserError } from './agent.js';

const ROLES = ['donor', 'admin', 'driver'];
export const HEADERS = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store',
};
const MAX_BODY = 12e6;

/** practice: { donor, full } makes the app of one practice chat. It has a single donor, no sign-in and only the actions below. */
export function createApp({ agent, log = console, practice = null }) {
  // An error in the page itself. It comes from the person's browser, so it is limited and treated only as text.
  const pageError = (role) => (me, b) => {
    const key = `page-error ${role}:${me}`;
    if (agent.tries(key) >= 20) return;
    agent.addTry(key);
    agent.record({ source: 'Page', role, user: me, action: `${role} page`, message: b.message, detail: b.detail });
  };
  const PRACTICE = ['state', 'chat', 'request', 'duplicate'];
  // The user id always comes from the session, never from the request.
  const routes = {
    donor: {
      report: (me, b) => agent.report('donor', me, b),
      'page-error': pageError('donor'),
      request: (me, b) => agent.submitRequest(me, b),
      duplicate: (me, b) => agent.answerDuplicate(me, b.yes === true),
    },
    driver: {
      report: (me, b) => agent.report('driver', me, b),
      location: (me, b) => agent.shareLocation(me, b),
      'location-stop': (me) => agent.stopLocation(me),
      'page-error': pageError('driver'),
      ack: (me, b) => agent.acknowledge(me, String(b.id)),
      pickup: (me, b) => agent.pickup(me, b),
      deliver: (me, b) => agent.deliver(me, b),
    },
    admin: {
      logs: () => agent.logsView(),
      'logs-checked': () => agent.markChecked(),
      'issue-resolve': (_, b) => agent.resolveIssue(b.id, b.note),
      'page-error': pageError('admin'),
      decide: (_, b) => agent.decide(b.id, b),
      'donor-save': (_, b) => agent.saveDonor(b),
      'donor-status': (_, b) => agent.setDonorStatus(String(b.id), b.status),
      'donor-code': (_, b) => agent.donorSetupCode(String(b.id)),
      'spot-save': (_, b) => agent.saveSpot(b),
      'spot-status': (_, b) => agent.setSpotStatus(String(b.id), b.status),
      'vehicle-save': (_, b) => agent.saveVehicle(b),
      'driver-code': (_, b) => agent.driverSetupCode(Number(b.id)),
      'distance-save': (_, b) => agent.saveDistance(b),
      request: (_, b) => agent.submitRequest(String(b.donor_id), b, { creatorType: 'Admin' }),
      close: (_, b) => agent.close(String(b.id), b),
      override: (_, b) => agent.override(String(b.id), b),
      delete: (_, b) => agent.remove(String(b.id), b.reason),
      rematch: (_, b) => agent.rematch(String(b.id)),
      weekly: () => agent.sendWeekly(),
      report: (_, b) => agent.reportFor(b),
      password: (_, b) => agent.adminPassword(b),
    },
  };
  const state = { donor: (me) => agent.donorState(me), driver: (me) => agent.driverState(me), admin: () => agent.adminState() };

  const cookies = (request) => Object.fromEntries((request.headers.get('cookie') || '').split(';').map((c) => c.trim().split('=')).filter((c) => c.length === 2));
  const send = (status, data, extra = {}) => new Response(JSON.stringify(data ?? { ok: true }), { status, headers: { ...HEADERS, 'Content-Type': 'application/json; charset=utf-8', ...extra } });

  async function readBody(request) {
    if (!/^application\/json\b/.test(request.headers.get('content-type') || '')) throw new UserError('Send JSON.', 415);
    const tooBig = () => new UserError('That is too large. Use fewer or smaller photos.', 413);
    if (Number(request.headers.get('content-length')) > MAX_BODY) throw tooBig();
    const decoder = new TextDecoder(); let text = '', size = 0;
    if (request.body) for await (const c of request.body) { size += c.byteLength; if (size > MAX_BODY) throw tooBig(); text += decoder.decode(c, { stream: true }); }
    let b; try { b = JSON.parse(text + decoder.decode() || '{}'); } catch { throw new UserError('That request could not be read.'); }
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new UserError('That request could not be read.');
    return b;
  }

  async function handle(request, ip, at) {
    const url = new URL(request.url);
    const path = url.pathname;
    const cookie = (role, value, age) => `fr_${role}=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${age}${url.protocol === 'https:' ? '; Secure' : ''}`;
    const jar = cookies(request);

    if (!practice && request.method === 'GET' && path.startsWith('/photo/')) {
      at.action = 'open a photo';
      const p = agent.photo(path.slice(7), Object.fromEntries(ROLES.map((r) => [r, agent.session(r, jar[`fr_${r}`])])));
      return new Response(p.data, { headers: { ...HEADERS, 'Content-Type': p.mime } });
    }

    const [, api, page, action, extra] = path.split('/');
    const role = practice ? 'donor' : page;
    if (api !== 'api' || !(practice ? page === 'try' && PRACTICE.includes(action) : ROLES.includes(role)) || !action || extra) throw new UserError('Not found.', 404);
    Object.assign(at, { role, action });
    const token = jar[`fr_${role}`];
    const whoIsIt = () => (practice ? practice.donor : agent.session(role, token));

    if (request.method === 'GET' && action === 'state') {
      const me = whoIsIt();
      if (me === null) throw new UserError('Please sign in.', 401);
      Object.assign(at, { me, action: 'load the page' });
      const v = agent.version();
      return send(200, url.searchParams.get('v') === v ? { same: true } : { ...state[role](me), v });
    }
    if (request.method !== 'POST') throw new UserError('Not found.', 404);
    const origin = request.headers.get('origin');
    if (origin && (!URL.canParse(origin) || new URL(origin).host !== url.host)) throw new UserError('Request blocked.', 403);
    const b = await readBody(request);

    // Five wrong passwords for one account, or thirty from one address, pause sign-in for 15 minutes.
    const tooMany = 'Too many tries. Please wait 15 minutes.';
    if (action === 'login') {
      const account = `${role}:${String(b.user).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 40)}`;
      if (agent.tries(account) >= 5 || agent.tries(`ip:${ip}`) >= 30) { agent.signInProblem(role, b.user, 'Sign-in is paused for 15 minutes after too many wrong passwords.'); throw new UserError(tooMany, 429); }
      try {
        const t = agent.login(role, b.user, b.password);
        agent.clearTries(account);
        return send(200, null, { 'Set-Cookie': cookie(role, t, 8 * 3600) });
      } catch (e) { if (e.status === 401) { agent.addTry(account); agent.addTry(`ip:${ip}`); } if (e instanceof UserError) agent.signInProblem(role, b.user, e.message); throw e; }
    }
    if (action === 'logout') {
      const out = role === 'driver' && agent.session(role, token);
      if (out) agent.stopLocation(out);
      agent.logout(token);
      return send(200, null, { 'Set-Cookie': cookie(role, '', 0) });
    }
    const open = { donor: { register: agent.registerDonor, 'set-password': agent.donorSetPassword }, driver: { 'set-password': agent.driverSetPassword } }[role];
    if (open && Object.hasOwn(open, action)) {
      const key = `${role} ${action}:${ip}`;
      if (agent.tries(key) >= 20) throw new UserError(tooMany, 429);
      agent.addTry(key);
      try { return send(200, open[action](b)); } catch (e) { if (e instanceof UserError && action === 'set-password') agent.signInProblem(role, b.donor_id ?? b.vehicle_number, e.message, 'use a setup code'); throw e; }
    }

    const me = whoIsIt();
    if (me === null) throw new UserError('Please sign in.', 401);
    if (practice?.full()) throw new UserError('This practice chat is full. Choose Start again to open a new one.', 429);
    at.me = me;
    if (action === 'chat') {
      const r = await agent.chat(role, me, b.text, { about: b.about, photos: b.photos });
      await agent.settle();
      return send(200, r);
    }
    if (!Object.hasOwn(routes[role], action)) throw new UserError('Not found.', 404);
    const done = routes[role][action](me, b);
    await agent.settle();
    return send(200, done);
  }

  return async (request, { ip = 'unknown' } = {}) => {
    const at = {}; // who was doing what, for the log
    try { return await handle(request, ip, at); } catch (e) {
      const who = { role: at.role, user: at.me, action: at.action };
      if (e instanceof UserError) {
        // What the app refused, so that the admin can answer "it won't let me".
        if (['donor', 'driver'].includes(at.role) && at.me !== undefined && ![401, 404].includes(e.status)) agent.record({ level: 'Notice', ...who, message: e.message });
        return send(e.status, { error: e.message });
      }
      log.error(e);
      const ref = agent.record({ ...who, message: e?.message || String(e), detail: e?.stack });
      return send(500, { error: `Something went wrong. Please try again.${ref ? ` If it keeps happening, tell the NGO admin the reference ${ref}.` : ''}` });
    }
  };
}
