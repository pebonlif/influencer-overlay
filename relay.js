// Tiny dependency-free WebSocket relay: the control page (role=control) sends compact
// movement/camera/action messages; every overlay (role=overlay) receives them.
// Optional env CONTROL_KEY: if set, the control page must connect with ?key=<value>.
const crypto = require('crypto');
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const controls = new Set(), overlays = new Set();
let lastState = null, lastCfg = null, lastMoves = null;

function frame(str) {
  const p = Buffer.from(str); const n = p.length;
  const h = n < 126 ? Buffer.from([0x81, n]) : n < 65536 ? Buffer.from([0x81, 126, n >> 8, n & 255]) : null;
  if (!h) { const b = Buffer.alloc(10); b[0] = 0x81; b[1] = 127; b.writeBigUInt64BE(BigInt(n), 2); return Buffer.concat([b, p]); }
  return Buffer.concat([h, p]);
}
function sendTo(set, str) { const f = frame(str); for (const s of set) { try { s.write(f); } catch { set.delete(s); } } }
function peers() { sendTo(controls, JSON.stringify({ t: 'peers', overlays: overlays.size, controls: controls.size })); }

function attach(server) {
  server.on('upgrade', (req, socket) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname !== '/relay' || !req.headers['sec-websocket-key']) return socket.destroy();
    const role = url.searchParams.get('role') === 'control' ? 'control' : 'overlay';
    if (role === 'control' && process.env.CONTROL_KEY && url.searchParams.get('key') !== process.env.CONTROL_KEY) {
      socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'); return;
    }
    const accept = crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + GUID).digest('base64');
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
    socket.setNoDelay(true); socket.setKeepAlive(true, 20000);
    const set = role === 'control' ? controls : overlays; set.add(socket);
    if (role === 'overlay') { if (lastCfg) socket.write(frame(lastCfg)); if (lastMoves) socket.write(frame(lastMoves)); if (lastState) socket.write(frame(lastState)); }
    peers();
    let buf = Buffer.alloc(0);
    socket.on('data', chunk => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 2) {
        const op = buf[0] & 15, masked = buf[1] & 128; let len = buf[1] & 127, off = 2;
        if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
        else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
        if (len > 1 << 20) return socket.destroy();
        const need = off + (masked ? 4 : 0) + len; if (buf.length < need) return;
        let payload = buf.subarray(off + (masked ? 4 : 0), need);
        if (masked) { const m = buf.subarray(off, off + 4); payload = Buffer.from(payload.map((b, i) => b ^ m[i & 3])); }
        buf = buf.subarray(need);
        if (op === 8) { socket.end(); return; }
        if (op === 9) { socket.write(Buffer.concat([Buffer.from([0x8a, payload.length]), payload])); continue; }
        if (op !== 1 || role !== 'control') continue;
        const str = payload.toString();
        if (str.startsWith('{"t":"s"')) lastState = str; else if (str.startsWith('{"t":"cfg"')) lastCfg = str; else if (str.startsWith('{"t":"mv"')) lastMoves = str;
        sendTo(overlays, str);
      }
    });
    const bye = () => { set.delete(socket); peers(); };
    socket.on('close', bye); socket.on('error', bye);
  });
}
module.exports = { attach, stats: () => ({ controls: controls.size, overlays: overlays.size }) };
