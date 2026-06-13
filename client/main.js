// clawquake client v0 — three.js render of the server arena, pointer-lock
// FPS input, server-authoritative movement (inputs up, snapshots down,
// remote players interpolated). Weapons render next iteration.

import * as THREE from 'three';
import { TICK_RATE, SNAPSHOT_INTERP_MS, PLAYER } from '/shared/protocol.js';

const hud = document.getElementById('hud');
const overlay = document.getElementById('click');

// ---- scene ----
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x15171c);
scene.fog = new THREE.Fog(0x15171c, 40, 110);
const camera = new THREE.PerspectiveCamera(95, innerWidth / innerHeight, 0.1, 300);
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
document.body.appendChild(renderer.domElement);
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});
scene.add(new THREE.HemisphereLight(0x8899bb, 0x223, 1.1));
const sun = new THREE.DirectionalLight(0xffeedd, 0.8);
sun.position.set(30, 60, 20);
scene.add(sun);

function buildArena(map) {
  const wallMat = new THREE.MeshStandardMaterial({ color: 0x4a5568, roughness: 0.9 });
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const mesh = new THREE.InstancedMesh(geo, wallMat, map.walls.length);
  const m = new THREE.Matrix4();
  map.walls.forEach((w, i) => {
    const sx = w.max[0] - w.min[0], sy = w.max[1] - w.min[1], sz = w.max[2] - w.min[2];
    m.compose(
      new THREE.Vector3(w.min[0] + sx / 2, w.min[1] + sy / 2, w.min[2] + sz / 2),
      new THREE.Quaternion(),
      new THREE.Vector3(sx, sy, sz),
    );
    mesh.setMatrixAt(i, m);
  });
  scene.add(mesh);
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(map.size, map.size),
    new THREE.MeshStandardMaterial({ color: 0x232936, roughness: 1 }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(map.size / 2, 0, map.size / 2);
  scene.add(floor);
}

// ---- remote players ----
const remotes = new Map(); // id → { mesh, buf: [{t, x,y,z,yaw}] }
const bodyGeo = new THREE.CapsuleGeometry(PLAYER.RADIUS, PLAYER.HEIGHT - PLAYER.RADIUS * 2, 4, 8);
const bodyMat = new THREE.MeshStandardMaterial({ color: 0xf6ad55 });
function remoteFor(id) {
  let r = remotes.get(id);
  if (!r) {
    const mesh = new THREE.Mesh(bodyGeo, bodyMat);
    scene.add(mesh);
    r = { mesh, buf: [] };
    remotes.set(id, r);
  }
  return r;
}

// ---- input ----
const keys = {};
addEventListener('keydown', e => keys[e.code] = true);
addEventListener('keyup', e => keys[e.code] = false);
let yaw = 0, pitch = 0;
overlay.addEventListener('click', () => renderer.domElement.requestPointerLock());
document.addEventListener('pointerlockchange', () => {
  overlay.style.display = document.pointerLockElement ? 'none' : 'flex';
});
addEventListener('mousemove', e => {
  if (!document.pointerLockElement) return;
  yaw -= e.movementX * 0.0022;
  pitch = Math.max(-1.5, Math.min(1.5, pitch - e.movementY * 0.0022));
});

// ---- net ----
const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
let myId = null;
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.t === 'welcome') {
    myId = m.id;
    buildArena(m.map);
    ws.send(JSON.stringify({ t: 'join', name: localStorage.getItem('cq_name') || `claw${myId}` }));
  } else if (m.t === 'snap') {
    const now = performance.now();
    for (const p of m.players) {
      if (p.id === myId) { me = p; continue; }
      const r = remoteFor(p.id);
      r.buf.push({ t: now, ...p });
      if (r.buf.length > 30) r.buf.shift();
    }
    const ids = new Set(m.players.map(p => p.id));
    for (const [id, r] of remotes) if (!ids.has(id)) { scene.remove(r.mesh); remotes.delete(id); }
  }
};

let me = null;
let seq = 0;
setInterval(() => {
  if (ws.readyState !== 1 || myId == null) return;
  ws.send(JSON.stringify({
    t: 'input', seq: seq++, dt: 1 / TICK_RATE,
    keys: { f: !!keys.KeyW, b: !!keys.KeyS, l: !!keys.KeyA, r: !!keys.KeyD, jump: !!keys.Space },
    yaw, pitch, fire: null,
  }));
}, 1000 / TICK_RATE);

// ---- render loop ----
function animate() {
  requestAnimationFrame(animate);
  const renderT = performance.now() - SNAPSHOT_INTERP_MS;
  for (const r of remotes.values()) {
    const b = r.buf;
    while (b.length > 2 && b[1].t < renderT) b.shift();
    if (b.length >= 2) {
      const a = b[0], c = b[1];
      const f = Math.max(0, Math.min(1, (renderT - a.t) / Math.max(1, c.t - a.t)));
      r.mesh.position.set(a.x + (c.x - a.x) * f, a.y + (c.y - a.y) * f + PLAYER.HEIGHT / 2, a.z + (c.z - a.z) * f);
      r.mesh.rotation.y = a.yaw;
    } else if (b.length === 1) {
      r.mesh.position.set(b[0].x, b[0].y + PLAYER.HEIGHT / 2, b[0].z);
    }
  }
  if (me) {
    camera.position.set(me.x, me.y + PLAYER.EYE, me.z);
    camera.rotation.set(0, 0, 0);
    camera.rotateY(yaw);
    camera.rotateX(pitch);
    hud.textContent = `clawquake v0 · hp ${me.hp} · frags ${me.frags} · ${remotes.size + 1} online`;
  }
  renderer.render(scene, camera);
}
animate();
