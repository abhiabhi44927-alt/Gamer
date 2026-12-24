/* Stormfang relay: serves the game and passes each pilot's state to the others in the same room. */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const PAGE = fs.readFileSync(path.join(__dirname, 'index.html'));
const rooms = new Map(); // room name -> Map(id -> { ws, state })

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/' || url.pathname === '/index.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(PAGE);
    return;
  }
  if (url.pathname === '/health') { res.writeHead(200); res.end('ok'); return; }
  res.writeHead(404);
  res.end('not found');
});

const wss = new WebSocketServer({ noServer: true, maxPayload: 32 * 1024 });

server.on('upgrade', (req, socket, head) => {
  if (!req.url.startsWith('/ws')) { socket.destroy(); return; }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
});

wss.on('connection', (ws, req) => {
  const raw = new URL(req.url, 'http://x').searchParams.get('room') || 'lobby';
  const key = raw.replace(/[^\w-]/g, '').slice(0, 24) || 'lobby';
  if (!rooms.has(key)) rooms.set(key, new Map());
  const room = rooms.get(key);
  if (room.size >= 16) { ws.close(1013, 'room full'); return; }
  const id = crypto.randomBytes(6).toString('hex');
  const me = { ws, state: null };
  room.set(id, me);
  ws.on('message', (buf) => {
    let m = null;
    try { m = JSON.parse(buf.toString()); } catch (_) { return; }
    if (m && m.t === 's' && m.d && typeof m.d === 'object') me.state = m.d;
  });
  ws.on('close', () => {
    room.delete(id);
    if (!room.size) rooms.delete(key);
  });
});

/* every 100 ms, send each pilot the states of the others in their room */
setInterval(() => {
  for (const room of rooms.values()) {
    for (const [id, me] of room) {
      if (me.ws.readyState !== 1) continue;
      const list = [];
      for (const [oid, o] of room) if (oid !== id && o.state) list.push([oid, o.state]);
      me.ws.send(JSON.stringify({ t: 'peers', list }));
    }
  }
}, 100);

server.listen(PORT, () => console.log('Stormfang listening on port ' + PORT));
