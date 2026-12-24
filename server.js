import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openDb } from './src/db.js';
import { createReader, connectClaude } from './src/reader.js';
import { createAgent } from './src/agent.js';
import { createApp } from './src/app.js';

const config = JSON.parse(readFileSync(new URL('config.json', import.meta.url)));
const dataDir = process.env.DATA_DIR || fileURLToPath(new URL('data', import.meta.url));
mkdirSync(dataDir, { recursive: true });

const db = openDb(`${dataDir}/food-rescue.db`, { adminPassword: process.env.ADMIN_PASSWORD });
const reader = createReader({ config, client: await connectClaude() });
const agent = createAgent({ db, reader, rules: config.rules });
const app = createApp({ agent, secureCookies: process.env.SECURE_COOKIES === '1' });

const port = Number(process.env.PORT) || 8787;
const host = process.env.HOST || '127.0.0.1'; // this computer only, unless HOST says otherwise
app.listen(port, host, () => {
  console.log(`Food rescue agent: http://localhost:${port}`);
  console.log(`  Donor      http://localhost:${port}/donor`);
  console.log(`  NGO admin  http://localhost:${port}/admin`);
  console.log(`  Driver     http://localhost:${port}/driver`);
  console.log(reader.mode === 'claude' ? `Messages are read by Claude (${config.model}).` : 'Messages are read with text patterns. Costs are estimates. See README.md to connect Claude.');
});
setInterval(() => { try { agent.tick(); } catch (e) { console.error(e); } }, 30000).unref();
