// HTTP layer: pages, sign-in cookies and one list of routes per persona.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { UserError } from './agent.js';

const PUBLIC = new URL('../public/', import.meta.url);
const FILES = {
  '/': ['index.html', 'text/html'], '/donor': ['donor.html', 'text/html'], '/admin': ['admin.html', 'text/html'], '/driver': ['driver.html', 'text/html'],
  '/style.css': ['style.css', 'text/css'], '/common.js': ['common.js', 'text/javascript'], '/donor.js': ['donor.js', 'text/javascript'],
  '/admin.js': ['admin.js', 'text/javascript'], '/driver.js': ['driver.js', 'text/javascript'],
};
const ROLES = ['donor', 'admin', 'driver'];
const HEADERS = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store',
};

export function createApp({ agent, secureCookies = false, log = console }) {
  // The user id always comes from the session, never from the request.
  const routes = {
    donor: {
      request: (me, b) => agent.submitRequest(me, b),
      duplicate: (me, b) => agent.answerDuplicate(me, b.yes === true),
    },
    driver: {
      ack: (me, b) => agent.acknowledge(me, String(b.id)),
      pickup: (me, b) => agent.pickup(me, b),
      deliver: (me, b) => agent.deliver(me, b),
    },
    admin: {
      decide: (_, b) => agent.decide(b.id, b),
      'donor-save': (_, b) => agent.saveDonor(b),
      'donor-status': (_, b) => agent.setDonorStatus(String(b.id), b.status),
      'donor-code': (_, b) => agent.donorSetupCode(String(b.id)),
      'spot-save': (_, b) => agent.saveSpot(b),
      'spot-status': (_, b) => agent.setSpotStatus(String(b.id), b.status),
      'vehicle-save': (_, b) => agent.saveVehicle(b),
      'distance-save': (_, b) => agent.saveDistance(b),
      request: (_, b) => agent.submitRequest(String(b.donor_id), b, { creatorType: 'Admin' }),
      close: (_, b) => agent.close(String(b.id), b),
      override: (_, b) => agent.override(String(b.id), b),
      delete: (_, b) => agent.remove(String(b.id), b.reason),
      rematch: (_, b) => agent.rematch(String(b.id)),
      weekly: () => agent.sendWeekly(),
      password: (_, b) => agent.adminPassword(b),
    },
  };
  const state = { donor: (me) => agent.donorState(me), driver: (me) => agent.driverState(me), admin: () => agent.adminState() };

  // Five wrong passwords for one account, or thirty tries from one address, pause sign-in for 15 minutes.
  const tries = new Map();
  function limited(key, max, count = false) {
    const t = Date.now();
    const e = tries.get(key);
    const live = e && e.until > t ? e : { n: 0, until: t + 15 * 60000 };
    if (count) { live.n++; if (tries.size > 10000) tries.clear(); tries.set(key, live); }
    return live.n >= max;
  }

  const cookies = (req) => Object.fromEntries((req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).filter((c) => c.length === 2));
  const cookie = (role, value, age) => `fr_${role}=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${age}${secureCookies ? '; Secure' : ''}`;

  async function body(req) {
    if (!/^application\/json\b/.test(req.headers['content-type'] || '')) throw new UserError('Send JSON.', 415);
    const chunks = []; let size = 0;
    for await (const c of req) { size += c.length; if (size > 12e6) throw new UserError('That is too large. Use fewer or smaller photos.', 413); chunks.push(c); }
    let b; try { b = JSON.parse(Buffer.concat(chunks).toString() || '{}'); } catch { throw new UserError('That request could not be read.'); }
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new UserError('That request could not be read.');
    return b;
  }

  async function handle(req, res) {
    const send = (code, data, extra = {}) => { res.writeHead(code, { ...HEADERS, 'Content-Type': 'application/json; charset=utf-8', ...extra }); res.end(JSON.stringify(data ?? { ok: true })); };
    const path = new URL(req.url, 'http://x').pathname;

    if (req.method === 'GET' && FILES[path]) {
      const [file, type] = FILES[path];
      res.writeHead(200, { ...HEADERS, 'Content-Type': `${type}; charset=utf-8` });
      return res.end(readFileSync(new URL(file, PUBLIC)));
    }
    const jar = cookies(req);
    if (req.method === 'GET' && path.startsWith('/photo/')) {
      const p = agent.photo(path.slice(7), Object.fromEntries(ROLES.map((r) => [r, agent.session(r, jar[`fr_${r}`])])));
      res.writeHead(200, { ...HEADERS, 'Content-Type': p.mime });
      return res.end(p.data);
    }

    const [, api, role, action, extra] = path.split('/');
    if (api !== 'api' || !ROLES.includes(role) || !action || extra) throw new UserError('Not found.', 404);
    const token = jar[`fr_${role}`];

    if (req.method === 'GET' && action === 'state') {
      const me = agent.session(role, token);
      if (me === null) throw new UserError('Please sign in.', 401);
      return send(200, state[role](me));
    }
    if (req.method !== 'POST') throw new UserError('Not found.', 404);
    const origin = req.headers.origin;
    if (origin && new URL(origin).host !== req.headers.host) throw new UserError('Request blocked.', 403);
    const b = await body(req);

    const ip = `ip:${req.socket.remoteAddress}`;
    if (action === 'login') {
      const key = `${role}:${String(b.user).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 40)}`;
      if (limited(key, 5) || limited(ip, 30)) throw new UserError('Too many tries. Please wait 15 minutes.', 429);
      try {
        const t = agent.login(role, b.user, b.password);
        tries.delete(key);
        return send(200, null, { 'Set-Cookie': cookie(role, t, 8 * 3600) });
      } catch (e) { if (e.status === 401) { limited(key, 5, true); limited(ip, 30, true); } throw e; }
    }
    if (action === 'logout') { agent.logout(token); return send(200, null, { 'Set-Cookie': cookie(role, '', 0) }); }
    if (role === 'donor' && (action === 'register' || action === 'set-password')) {
      if (limited(ip + action, 20, true)) throw new UserError('Too many tries. Please wait 15 minutes.', 429);
      return send(200, action === 'register' ? agent.registerDonor(b) : agent.donorSetPassword(b));
    }

    const me = agent.session(role, token);
    if (me === null) throw new UserError('Please sign in.', 401);
    if (action === 'chat') return send(200, await agent.chat(role, me, b.text, { about: b.about }));
    if (!Object.hasOwn(routes[role], action)) throw new UserError('Not found.', 404);
    return send(200, routes[role][action](me, b));
  }

  return createServer((req, res) => {
    handle(req, res).catch((e) => {
      const known = e instanceof UserError;
      if (!known) log.error(e);
      if (res.headersSent) return res.end();
      res.writeHead(known ? e.status : 500, { ...HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: known ? e.message : 'Something went wrong. Please try again.' }));
    });
  });
}
