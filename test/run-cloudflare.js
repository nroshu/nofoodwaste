// Runs the Cloudflare version in Cloudflare's local runtime, with a throwaway database, and checks it.
// A second copy has no ADMIN_PASSWORD, to check that the app stays closed until one is set.
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeClaude } from './fake-claude.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), 'nofoodwaste-'));
const port = 8798, closedPort = 8799;
const base = `http://127.0.0.1:${port}`;
const claude = await fakeClaude();
writeFileSync(join(tmp, 'test.env'), `ADMIN_PASSWORD=test-admin-1\nANTHROPIC_API_KEY=not-a-real-key\nANTHROPIC_BASE_URL=${claude.url}\n`);
writeFileSync(join(tmp, 'closed.env'), 'UNUSED=1\n');
let log = '';
const start = (onPort, name) => {
  const p = spawn(process.execPath, [join(root, 'node_modules/wrangler/bin/wrangler.js'), 'dev', '--port', String(onPort), '--ip', '127.0.0.1', '--inspector-port', '0', '--persist-to', join(tmp, name), '--env-file', join(tmp, `${name}.env`), '--show-interactive-dev-session=false'],
    { cwd: root, env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' } });
  p.stdout.on('data', (d) => { log += d; }); p.stderr.on('data', (d) => { log += d; });
  return p;
};
const dev = start(port, 'test'), closed = start(closedPort, 'closed');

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
  let r;
  for (let i = 0; i < 60 && !r; i++) r = await fetch(`http://127.0.0.1:${closedPort}/api/admin/state`, { signal: AbortSignal.timeout(3000) }).catch(() => new Promise((x) => setTimeout(x, 500)));
  const shut = r?.status === 503 && /ADMIN_PASSWORD/.test((await r.json()).error);
  console.log(shut ? 'ok - without ADMIN_PASSWORD the app stays closed' : `not ok - without ADMIN_PASSWORD the app answered ${r?.status}`);
  if (!shut) code = 1;
  if (code) console.log(log);
} catch (e) { console.log(e.message); } finally {
  for (const p of [dev, closed]) if (p.exitCode === null) { if (process.platform === 'win32') execFileSync('taskkill', ['/pid', String(p.pid), '/t', '/f'], { stdio: 'ignore' }); else p.kill(); }
  claude.close();
  await new Promise((r) => setTimeout(r, 1000));
  try { rmSync(tmp, { recursive: true, force: true }); } catch { /* the system clears its temp folder */ }
}
process.exit(code);
