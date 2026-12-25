// Starts the app on this computer. On Cloudflare, src/worker.js is used instead.
import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { initDb } from './src/db.js';
import { nodeDb, loadSeed } from './src/node-db.js';
import { createClock } from './src/clock.js';
import { createReader, connectClaude } from './src/reader.js';
import { createAgent } from './src/agent.js';
import { createApp } from './src/app.js';
import { nodePractice } from './src/node-practice.js';
import { nodeServer } from './src/node-server.js';

const config = JSON.parse(readFileSync(new URL('config.json', import.meta.url)));
const dataDir = process.env.DATA_DIR || fileURLToPath(new URL('data', import.meta.url));
mkdirSync(dataDir, { recursive: true });

const db = nodeDb(`${dataDir}/food-rescue.db`);
initDb(db, { records: loadSeed(), adminPassword: process.env.ADMIN_PASSWORD });
const clock = createClock(config.time_zone);
const reader = createReader({ config, client: await connectClaude(), clock });
const agent = createAgent({ db, clock, reader, rules: config.rules });

const port = Number(process.env.PORT) || 8787;
nodeServer(nodePractice({ app: createApp({ agent }), agent, config, clock })).listen(port, '127.0.0.1', () => {
  console.log(`AnnSetu, the food rescue agent: http://localhost:${port}`);
  for (const [name, path] of [['Donor', 'donor'], ['NGO admin', 'admin'], ['Driver', 'driver'], ['Practice', 'try']]) console.log(`  ${name.padEnd(10)} http://localhost:${port}/${path}`);
  console.log(reader.mode === 'claude' ? `Messages are read by Claude (${config.model}).` : 'Messages are read with text patterns. Costs are estimates. See README.md to connect Claude.');
});
setInterval(() => agent.safeTick(), 30000).unref();
