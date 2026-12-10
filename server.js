// Webhook receiver + live push to open pages (Server-Sent Events).
const http = require('http');
// Never let one bad request or chat hiccup stop the whole app
process.on('uncaughtException', (e) => console.error('uncaught', e));
process.on('unhandledRejection', (e) => console.error('unhandled', e));
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const ACTIONS = ['dance', 'wave', 'jump', 'spin', 'cheer', 'idle', 'feed', 'party'];
const clients = new Set();
const { YouTubeChat, videoIdFrom } = require('./youtube-chat');
const YT_VIDEO = videoIdFrom(process.env.YT_VIDEO || 'https://www.youtube.com/live/trZLSO-4M4g');
const COOLDOWN_MS = 3000; // per chatter
const lastBy = new Map();
let chatStatus = 'starting';
const history = [];
const perfRuns = new Map(); // performance-test sessions (in memory)

function send(res, code, obj) {
  res.writeHead(code, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(JSON.stringify(obj));
}

function trigger(cmd) {
  history.push(cmd); if (history.length > 50) history.shift();
  broadcast(cmd);
  console.log('command', cmd);
}

function broadcast(cmd) {
  const data = `event: command\ndata: ${JSON.stringify(cmd)}\n\n`;
  for (const c of clients) { try { c.write(data); } catch { clients.delete(c); } }
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');

  if (req.method === 'OPTIONS') return send(res, 204, {});

  // Live stream the page listens to
  if (url.pathname === '/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write(': connected\n\n');
    clients.add(res);
    const ping = setInterval(() => res.write(': ping\n\n'), 15000);
    req.on('close', () => { clearInterval(ping); clients.delete(res); });
    return;
  }

  if (url.pathname === '/status') {
    return send(res, 200, { video: YT_VIDEO, chat: chatStatus, listeners: clients.size, relay: require('./relay').stats(), recent: history.slice(-10) });
  }

  if (url.pathname === '/webhook') {
    if (req.method === 'GET') {
      return send(res, 200, { ok: true, usage: 'POST JSON {"action":"dance"}', actions: ACTIONS, listeners: clients.size, recent: history.slice(-10) });
    }
    if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Use POST' });
    let body = '';
    req.on('data', (d) => { body += d; if (body.length > 1e5) req.destroy(); });
    req.on('end', () => {
      let payload = {};
      try { payload = body ? JSON.parse(body) : {}; }
      catch { return send(res, 400, { ok: false, error: 'Body must be JSON, e.g. {"action":"dance"}' }); }
      const action = String(payload.action || url.searchParams.get('action') || '').toLowerCase().trim();
      if (!ACTIONS.includes(action)) {
        return send(res, 400, { ok: false, error: `Unknown action "${action}"`, actions: ACTIONS });
      }
      const cmd = {
        action,
        from: typeof payload.from === 'string' ? payload.from.slice(0, 40) : null,
        message: typeof payload.message === 'string' ? payload.message.slice(0, 120) : null,
        at: Date.now(),
      };
      trigger(cmd);
      send(res, 200, { ok: true, action, deliveredTo: clients.size });
    });
    return;
  }

  // Motion capture library (index + on-demand clips)
  if (url.pathname.startsWith('/mocap/') && require('./mocap').handle(req, res, url, send)) return;

  // Performance test: test pages POST samples here, the monitor page reads them back
  if (url.pathname === '/perf/report' && req.method === 'POST') {
    let body = '';
    req.on('data', (d) => { body += d; if (body.length > 2e5) req.destroy(); });
    req.on('end', () => {
      try {
        const r = JSON.parse(body); const id = String(r.id || '').slice(0, 40); if (!id) throw 0;
        const prev = perfRuns.get(id) || { id, first: Date.now(), samples: [] };
        prev.last = Date.now(); prev.ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
        if (r.info) prev.info = r.info; if (r.results) prev.results = r.results; if (r.now) prev.now = r.now;
        if (Array.isArray(r.samples)) { prev.samples.push(...r.samples.slice(0, 50)); if (prev.samples.length > 400) prev.samples.splice(0, prev.samples.length - 400); }
        perfRuns.delete(id); perfRuns.set(id, prev);
        while (perfRuns.size > 25) perfRuns.delete(perfRuns.keys().next().value);
        send(res, 200, { ok: true });
      } catch { send(res, 400, { ok: false }); }
    });
    return;
  }
  if (url.pathname === '/perf/data') {
    res.setHeader('Cache-Control', 'no-store');
    return send(res, 200, { now: Date.now(), runs: [...perfRuns.values()].reverse() });
  }
  if (url.pathname === '/perf/clear' && req.method === 'POST') { perfRuns.clear(); return send(res, 200, { ok: true }); }

  // Static files
  const file = url.pathname === '/' ? (process.env.ROOT_PAGE || 'index.html') : url.pathname.slice(1);
  const full = path.join(__dirname, 'public', path.normalize(file));
  if (!full.startsWith(path.join(__dirname, 'public'))) return send(res, 403, {});
  fs.readFile(full, (err, buf) => {
    if (err) return send(res, 404, { ok: false, error: 'Not found' });
    const types = { '.json': 'application/json', '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
    res.writeHead(200, { 'Content-Type': types[path.extname(full)] || 'application/octet-stream' });
    res.end(buf);
  });
});

// YouTube chat: supported !commands (or plain action names) trigger character/world events
if (YT_VIDEO) {
  new YouTubeChat({
    videoId: YT_VIDEO,
    onStatus: (s) => { chatStatus = s; console.log('youtube chat', s); },
    onMessage: ({ author, text }) => {
      const m = text.trim().toLowerCase().match(/^!?([a-z]+)\b/);
      if (!m || !ACTIONS.includes(m[1])) return;
      const now = Date.now();
      if (now - (lastBy.get(author) || 0) < COOLDOWN_MS) return;
      lastBy.set(author, now);
      if (lastBy.size > 5000) lastBy.clear();
      trigger({ action: m[1], from: author, message: null, at: now, source: 'youtube' });
    },
  }).run();
}

server.on('error', (e) => { console.error('server error', e); process.exit(1); });
require('./relay').attach(server);
server.listen(PORT, '0.0.0.0', () => console.log('listening on', PORT));
