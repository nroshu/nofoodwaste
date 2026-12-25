// Cloudflare entry point. Pages come from public/. Everything else goes to one Durable Object,
// which holds the database and runs the agent, so every request sees the same data.
import { DurableObject } from 'cloudflare:workers';
import Anthropic from '@anthropic-ai/sdk';
import config from '../config.json';
import sample from '../seed/sample.json';
import { initDb } from './db.js';
import { createClock } from './clock.js';
import { createReader } from './reader.js';
import { cloudflareAi, unitsToday } from './cloudflare-ai.js';
import { createAgent } from './agent.js';
import { createApp, HEADERS } from './app.js';
import { openPractice, practiceDoor, isPractice, PRACTICE_MS } from './practice.js';

const MIN_ADMIN_PASSWORD = 10;

function cloudflareDb(storage) {
  const plain = (v) => (ArrayBuffer.isView(v) ? v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength) : v);
  const rows = (sql, a) => storage.sql.exec(sql, ...a.map(plain)).toArray();
  return {
    prepare: (sql) => ({
      all: (...a) => rows(sql, a),
      get: (...a) => rows(sql, a)[0],
      run: (...a) => { rows(sql, a); return { lastInsertRowid: rows('SELECT last_insert_rowid() AS id', [])[0].id }; },
    }),
    exec: (sql) => { storage.sql.exec(sql); },
    tx: (fn) => storage.transactionSync(fn),
  };
}

export class FoodRescue extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    if (String(env.ADMIN_PASSWORD || '').length < MIN_ADMIN_PASSWORD) return; // not set up yet
    const db = cloudflareDb(ctx.storage);
    initDb(db, { records: sample, adminPassword: env.ADMIN_PASSWORD });
    const clock = createClock(config.time_zone);
    const client = env.ANTHROPIC_API_KEY ? new Anthropic({ apiKey: env.ANTHROPIC_API_KEY }) : null;
    const cloudflare = env.AI && config.cloudflare_ai?.model ? cloudflareAi(env.AI, config.cloudflare_ai, () => unitsToday(db, Date.now())) : null;
    this.agent = createAgent({ db, clock, reader: createReader({ config, client, cloudflare, clock }), rules: config.rules });
    this.app = createApp({ agent: this.agent });
    ctx.blockConcurrencyWhile(async () => { if ((await ctx.storage.getAlarm()) === null) await ctx.storage.setAlarm(Date.now() + 60000); });
  }

  async fetch(request) {
    if (!this.app) return Response.json({ error: `Setup is not finished: set the ADMIN_PASSWORD secret to at least ${MIN_ADMIN_PASSWORD} characters.` }, { status: 503, headers: HEADERS });
    return this.app(request, { ip: request.headers.get('CF-Connecting-IP') || 'unknown' });
  }

  allowPractice(ip) { return this.agent?.allowPractice(ip) ?? false; }

  /** Runs every minute: late food, silent drivers, incomplete requests and the weekly summary. */
  async alarm() {
    try { this.agent?.safeTick(); } finally { await this.ctx.storage.setAlarm(Date.now() + 60000); }
  }
}

/** One visitor's practice chat, with its own database. It deletes itself after an hour. */
export class PracticeChat extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => { if ((await ctx.storage.get('until')) > Date.now()) this.open(); });
  }

  open() { this.app = openPractice({ db: cloudflareDb(this.ctx.storage), records: sample, config, clock: createClock(config.time_zone) }); }

  async start() {
    const until = Date.now() + PRACTICE_MS;
    await this.ctx.storage.put('until', until);
    await this.ctx.storage.setAlarm(until);
    this.open();
  }

  async fetch(request) { return this.app ? this.app(request) : new Response(null, { status: 410 }); }

  async alarm() {
    this.app = null;
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }
}

export default {
  fetch(request, env) {
    const url = new URL(request.url);
    // Passwords must never travel unencrypted. Only a local test copy may use http.
    if (url.protocol === 'http:' && !['localhost', '127.0.0.1'].includes(url.hostname)) {
      url.protocol = 'https:';
      return Response.redirect(url.href, 308);
    }
    if (!/^\/(api|photo)\//.test(url.pathname)) return env.ASSETS.fetch(request);
    const stub = env.FOOD_RESCUE.get(env.FOOD_RESCUE.idFromName('main'), { locationHint: 'apac' });
    if (isPractice(request)) {
      const chat = (id) => env.PRACTICE.get(env.PRACTICE.idFromName(id), { locationHint: 'apac' });
      return practiceDoor(request, {
        allow: () => stub.allowPractice(request.headers.get('CF-Connecting-IP') || 'unknown'),
        start: (id) => chat(id).start(),
        send: async (id, r) => { const res = await chat(id).fetch(r); return res.status === 410 ? null : res; },
      });
    }
    return stub.fetch(request);
  },
};
