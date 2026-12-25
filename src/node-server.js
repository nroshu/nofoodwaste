// Runs the app on this computer: serves public/ and passes everything else to the shared app.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import { HEADERS } from './app.js';

const PUBLIC = new URL('../public/', import.meta.url);
const FILES = {
  '/': ['index.html', 'text/html'], '/donor': ['donor.html', 'text/html'], '/admin': ['admin.html', 'text/html'], '/driver': ['driver.html', 'text/html'],
  '/try': ['try.html', 'text/html'], '/try.js': ['try.js', 'text/javascript'], '/reports.js': ['reports.js', 'text/javascript'], '/donor-view.js': ['donor-view.js', 'text/javascript'],
  '/style.css': ['style.css', 'text/css'], '/common.js': ['common.js', 'text/javascript'], '/speech.js': ['speech.js', 'text/javascript'], '/location.js': ['location.js', 'text/javascript'], '/donor.js': ['donor.js', 'text/javascript'],
  '/admin.js': ['admin.js', 'text/javascript'], '/driver.js': ['driver.js', 'text/javascript'],
};

export function nodeServer(app, { log = console } = {}) {
  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      if (req.method === 'GET' && Object.hasOwn(FILES, url.pathname)) {
        const [file, type] = FILES[url.pathname];
        res.writeHead(200, { ...HEADERS, 'Content-Type': `${type}; charset=utf-8` });
        return res.end(readFileSync(new URL(file, PUBLIC)));
      }
      const body = ['GET', 'HEAD'].includes(req.method) ? undefined : Readable.toWeb(req);
      const reply = await app(new Request(url, { method: req.method, headers: Object.entries(req.headers).map(([k, v]) => [k, String(v)]), body, duplex: 'half' }), { ip: req.socket.remoteAddress });
      res.writeHead(reply.status, Object.fromEntries(reply.headers));
      res.end(Buffer.from(await reply.arrayBuffer()));
    } catch (e) {
      log.error(e);
      if (!res.headersSent) res.writeHead(400, HEADERS);
      res.end();
    }
  });
}
