// clawquake server — http static + websocket, authoritative 20Hz tick.
// v0 scaffold: join/welcome/snapshot loop with server-side movement
// integration from client inputs. Weapons/damage land next iteration
// (constants already in shared/protocol.js).

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { generateArena } from './mapgen.js';
import { TICK_RATE, PLAYER } from '../shared/protocol.js';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const ROOT = join(__dirname, '..');
const PORT = process.env.PORT || 8971;
const SEED = parseInt(process.env.MAP_SEED || '', 10) || ((Date.now() / 3.6e6) | 0); // hourly rotation default

const arena = generateArena(SEED);
console.log(`[clawquake] arena seed=${arena.seed} walls=${arena.walls.length} spawns=${arena.spawns.length}`);

// ---- static file serving (client/ + shared/) ----
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' };
const server = http.createServer(async (req, res) => {
  let path = req.url.split('?')[0];
  if (path === '/') path = '/client/index.html';
  const file = normalize(join(ROOT, path));
  if (!file.startsWith(ROOT + sep)) { res.writeHead(403); return res.end(); }
  try {
    const data = await readFile(file);
    res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream' });
    res.end(data);
  } catch {
    res.writeHead(404); res.end('not found');
  }
});

// ---- world state ----
const players = new Map(); // id → { ws, name, x,y,z, vx,vy,vz, yaw,pitch, hp, frags, deaths, dead, grounded, lastInput }
let nextId = 1;

function spawnPoint() {
  return arena.spawns[(Math.random() * arena.spawns.length) | 0];
}

// AABB collision: player cylinder approximated as AABB, resolved per-axis.
function collide(p, axis, next) {
  const r = PLAYER.RADIUS;
  const lo = [next.x - r, next.y, next.z - r];
  const hi = [next.x + r, next.y + PLAYER.HEIGHT, next.z + r];
  for (const w of arena.walls) {
    if (lo[0] < w.max[0] && hi[0] > w.min[0] &&
        lo[1] < w.max[1] && hi[1] > w.min[1] &&
        lo[2] < w.max[2] && hi[2] > w.min[2]) return true;
  }
  return false;
}

function simulate(p, input) {
  const dt = Math.min(0.05, Math.max(0.001, input.dt || 1 / TICK_RATE));
  const k = input.keys || {};
  // wish direction in world space from yaw
  const sin = Math.sin(input.yaw || 0), cos = Math.cos(input.yaw || 0);
  let wx = 0, wz = 0;
  if (k.f) { wx -= sin; wz -= cos; }
  if (k.b) { wx += sin; wz += cos; }
  if (k.l) { wx -= cos; wz += sin; }
  if (k.r) { wx += cos; wz -= sin; }
  const len = Math.hypot(wx, wz) || 1;
  wx /= len; wz /= len;

  // friction (ground only)
  if (p.grounded) {
    const sp = Math.hypot(p.vx, p.vz);
    if (sp > 0) {
      const drop = sp * PLAYER.FRICTION * dt;
      const scale = Math.max(0, sp - drop) / sp;
      p.vx *= scale; p.vz *= scale;
    }
  }
  // accelerate (quake-style: cap projection onto wish dir, not speed)
  const accel = p.grounded ? PLAYER.ACCEL : PLAYER.AIR_ACCEL;
  const proj = p.vx * wx + p.vz * wz;
  const add = Math.min(accel * dt, Math.max(0, PLAYER.SPEED - proj));
  p.vx += wx * add; p.vz += wz * add;

  if (k.jump && p.grounded) { p.vy = PLAYER.JUMP_VEL; p.grounded = false; }
  p.vy -= PLAYER.GRAVITY * dt;

  // integrate per-axis with wall AABBs
  const next = { x: p.x, y: p.y, z: p.z };
  next.x = p.x + p.vx * dt;
  if (collide(p, 'x', next)) { next.x = p.x; p.vx = 0; }
  next.z = p.z + p.vz * dt;
  if (collide(p, 'z', next)) { next.z = p.z; p.vz = 0; }
  next.y = p.y + p.vy * dt;
  if (next.y <= 0) { next.y = 0; p.vy = 0; p.grounded = true; }
  else if (collide(p, 'y', next)) { next.y = p.y; p.vy = 0; }
  else p.grounded = false;

  p.x = next.x; p.y = next.y; p.z = next.z;
  p.yaw = input.yaw || 0; p.pitch = input.pitch || 0;
}

// ---- websocket ----
const wss = new WebSocketServer({ server, path: '/ws' });
wss.on('connection', (ws) => {
  const id = nextId++;
  const [sx, sy, sz] = spawnPoint();
  const p = {
    ws, id, name: `player${id}`, x: sx, y: sy, z: sz, vx: 0, vy: 0, vz: 0,
    yaw: 0, pitch: 0, hp: PLAYER.MAX_HP, frags: 0, deaths: 0, dead: false,
    grounded: true, lastInput: null,
  };
  players.set(id, p);
  ws.send(JSON.stringify({ t: 'welcome', id, map: arena, tickRate: TICK_RATE }));
  console.log(`[clawquake] join id=${id} (${players.size} online)`);

  ws.on('message', (buf) => {
    let m;
    try { m = JSON.parse(buf); } catch { return; }
    if (m.t === 'join' && typeof m.name === 'string') {
      p.name = m.name.slice(0, 24) || p.name;
    } else if (m.t === 'input') {
      p.lastInput = m;
    }
  });
  ws.on('close', () => {
    players.delete(id);
    console.log(`[clawquake] leave id=${id} (${players.size} online)`);
  });
});

// ---- tick loop ----
let tick = 0;
setInterval(() => {
  tick++;
  for (const p of players.values()) {
    if (p.lastInput && !p.dead) simulate(p, p.lastInput);
  }
  const snap = JSON.stringify({
    t: 'snap', tick,
    players: [...players.values()].map(p => ({
      id: p.id, name: p.name, x: +p.x.toFixed(3), y: +p.y.toFixed(3), z: +p.z.toFixed(3),
      yaw: +p.yaw.toFixed(3), pitch: +p.pitch.toFixed(3),
      hp: p.hp, frags: p.frags, deaths: p.deaths, dead: p.dead,
    })),
  });
  for (const p of players.values()) {
    if (p.ws.readyState === 1) p.ws.send(snap);
  }
}, 1000 / TICK_RATE);

server.listen(PORT, () => console.log(`[clawquake] http+ws on :${PORT}`));
