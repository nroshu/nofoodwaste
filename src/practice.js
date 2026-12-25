// The practice chat at /try: no sign-up, made-up records, and its own throwaway database for each visitor.
// It never touches the real records, and it always reads messages with text patterns, so it can never spend money on Claude.
import { newToken } from './auth.js';
import { initDb } from './db.js';
import { createReader } from './reader.js';
import { createAgent } from './agent.js';
import { createApp, HEADERS } from './app.js';

export const PRACTICE_MS = 3600e3;
const MAX_MESSAGES = 30;
const DONOR = 'DN100';

/** One visitor's practice app. The database must be empty, or one this function filled before. */
export function openPractice({ db, records, config, clock, now, random, log }) {
  initDb(db, { records, adminPassword: newToken(24) }); // nobody can sign in here, so nobody needs to know it
  if (!db.prepare('SELECT 1 FROM donors WHERE id=?').get(DONOR)) {
    const at = now?.() ?? Date.now();
    db.prepare("INSERT INTO donors (id,name,address,pincode,phone,status,created_at) VALUES (?,'Practice Kitchen','Jubilee Hills, Hyderabad','500033','9800000000','Approved',?)").run(DONOR, at);
    db.prepare("INSERT INTO messages (role,user_id,sender,text,photos,actions,created_at) VALUES ('donor',?,'agent',?,'[]','[]',?)").run(DONOR,
      'Hello, I\'m AnnSetu, the food rescue agent. This is a practice chat, so nothing here is real and no driver will come. Tell me what surplus food you have, for example: "25 kg biryani and 10 kg dal".', at);
  }
  const agent = createAgent({ db, clock, reader: createReader({ config, client: null, clock }), rules: config.rules, ...(now && { now }), ...(random && { random }) });
  const full = () => db.prepare("SELECT COUNT(*) c FROM messages WHERE role='donor' AND sender='user'").get().c >= MAX_MESSAGES;
  return createApp({ agent, log, practice: { donor: DONOR, full } });
}

const reply = (status, data, extra = {}) => new Response(JSON.stringify(data), { status, headers: { ...HEADERS, 'Content-Type': 'application/json; charset=utf-8', ...extra } });

export const isPractice = (request) => new URL(request.url).pathname.startsWith('/api/try/');

/**
 * Finds the visitor's own practice chat, or starts one. The long random id in the cookie is the only way in.
 * allow() says whether one more may start. start(id) makes one. send(id, request) passes a request on, or returns null if that chat has ended.
 */
export async function practiceDoor(request, { allow, start, send }) {
  const url = new URL(request.url);
  if (url.pathname === '/api/try/start') {
    const origin = request.headers.get('origin');
    if (request.method !== 'POST') return reply(404, { error: 'Not found.' });
    if ((origin && (!URL.canParse(origin) || new URL(origin).host !== url.host)) || !/^application\/json\b/.test(request.headers.get('content-type') || '')) return reply(403, { error: 'Request blocked.' });
    if (!(await allow())) return reply(429, { error: 'Too many practice chats have been started. Please try again later.' });
    const id = newToken(24);
    await start(id);
    return reply(200, { ok: true }, { 'Set-Cookie': `fr_try=${id}; HttpOnly; SameSite=Strict; Path=/api/try; Max-Age=${PRACTICE_MS / 1000}${url.protocol === 'https:' ? '; Secure' : ''}` });
  }
  const id = /(?:^|;\s*)fr_try=([\w-]{32})(?:;|$)/.exec(request.headers.get('cookie') || '')?.[1];
  return (id && (await send(id, request))) || reply(401, { error: 'This practice chat has ended. Start a new one.' });
}
