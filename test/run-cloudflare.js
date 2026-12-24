// Runs the Cloudflare version in Cloudflare's local runtime, with a throwaway database, and checks it.
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeClaude } from './fake-claude.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), 'nofoodwaste-'));
const port = 8798;
const base = `http://127.0.0.1:${port}`;
const claude = await fakeClaude();
writeFileSync(join(tmp, 'test.env'), `ADMIN_PASSWORD=test-admin-1\nANTHROPIC_API_KEY=not-a-real-key\nANTHROPIC_BASE_URL=${claude.url}\n`);
const dev = spawn(process.execPath, [join(root, 'node_modules/wrangler/bin/wrangler.js'), 'dev', '--port', String(port), '--ip', '127.0.0.1', '--inspector-port', '0', '--persist-to', join(tmp, 'state'), '--env-file', join(tmp, 'test.env'), '--show-interactive-dev-session=false'],
  { cwd: root, env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' } });
let log = ''; dev.stdout.on('data', (d) => { log += d; }); dev.stderr.on('data', (d) => { log += d; });

let code = 1;
try {
  const until = Date.now() + 45e3;
  for (;;) {
    if (dev.exitCode !== null || Date.now() > until || /Build failed/i.test(log)) throw new Error(`The local Cloudflare runtime did not start.\n${log}`);
    if (await fetch(`${base}/api/admin/state`, { signal: AbortSignal.timeout(3000) }).then((r) => r.status === 401, () => false)) break;
    await new Promise((r) => setTimeout(r, 300));
  }
  const check = spawn(process.execPath, ['--test', '--test-reporter=tap', '--test-timeout=100000', join(root, 'test/cloudflare.check.js')], { env: { ...process.env, BASE_URL: base }, stdio: 'inherit' });
  code = await new Promise((r) => check.on('exit', r));
  const sent = claude.seen[0];
  const ok = sent && sent.url.startsWith('/v1/messages') && /server-side-fallback/.test(sent.beta) && sent.body.output_config.format.type === 'json_schema';
  console.log(ok ? `ok - ${claude.seen.length} messages went through the real Anthropic SDK` : 'not ok - the Claude request was not as expected');
  if (!ok) code = 1;
  if (code) console.log(log);
} catch (e) { console.log(e.message); } finally {
  if (dev.exitCode === null) { if (process.platform === 'win32') execFileSync('taskkill', ['/pid', String(dev.pid), '/t', '/f'], { stdio: 'ignore' }); else dev.kill(); }
  claude.close();
  await new Promise((r) => setTimeout(r, 1000));
  try { rmSync(tmp, { recursive: true, force: true }); } catch { /* the system clears its temp folder */ }
}
process.exit(code);
