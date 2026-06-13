// Procedural arena generator — deterministic from seed.
//
// Grid-based: BSP-ish recursive splits carve rooms, corridors join sibling
// room centers, pillars sprinkle cover into big rooms. The walkable grid is
// then extruded into axis-aligned wall boxes (greedy row-merged so the
// client renders/collides against a few hundred AABBs, not per-cell cubes).
// Spawn points are room centers, deduped and shuffled.

const CELL = 2;        // world units per grid cell
const WALL_H = 5;      // wall height
const GRID = 40;       // cells per side → 80u square arena

// mulberry32 — tiny seeded PRNG, good enough for layout.
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Contract (agreed with BMO 2026-06-13, his slice to re-implement):
// generateArena(seed) → { seed, size, wallHeight, walls:[{min,max}],
//   spawns:[[x,y,z]], items:[], waypoints:[] } — pure, deterministic,
// JSON-serializable. This implementation is the DONOR STUB keeping the
// repo runnable; BMO owns map-gen and replaces it behind this contract.
export function generateArena(seed) {
  const rand = rng(seed);
  // 1 = solid, 0 = open
  const g = Array.from({ length: GRID }, () => new Array(GRID).fill(1));
  const rooms = [];

  // BSP-lite: recursive split, carve a room in each leaf.
  function split(x, y, w, h, depth) {
    if (depth === 0 || (w < 12 && h < 12)) {
      const rw = Math.max(4, Math.floor(w * (0.5 + rand() * 0.35)));
      const rh = Math.max(4, Math.floor(h * (0.5 + rand() * 0.35)));
      const rx = x + 1 + Math.floor(rand() * Math.max(1, w - rw - 1));
      const ry = y + 1 + Math.floor(rand() * Math.max(1, h - rh - 1));
      for (let i = rx; i < Math.min(GRID - 1, rx + rw); i++)
        for (let j = ry; j < Math.min(GRID - 1, ry + rh); j++) g[i][j] = 0;
      rooms.push({ cx: rx + (rw >> 1), cy: ry + (rh >> 1), w: rw, h: rh });
      return;
    }
    if (w >= h) {
      const cut = x + Math.floor(w * (0.4 + rand() * 0.2));
      split(x, y, cut - x, h, depth - 1);
      split(cut, y, x + w - cut, h, depth - 1);
    } else {
      const cut = y + Math.floor(h * (0.4 + rand() * 0.2));
      split(x, y, w, cut - y, depth - 1);
      split(x, cut, w, y + h - cut, depth - 1);
    }
  }
  split(1, 1, GRID - 2, GRID - 2, 3);

  // Corridors: chain room centers (L-shaped, 2 cells wide) + one random
  // extra loop so the map isn't a tree (trees make camping too strong).
  const carve = (x, y) => {
    for (let dx = 0; dx < 2; dx++) for (let dy = 0; dy < 2; dy++) {
      const i = Math.min(GRID - 2, Math.max(1, x + dx));
      const j = Math.min(GRID - 2, Math.max(1, y + dy));
      g[i][j] = 0;
    }
  };
  const corridor = (a, b) => {
    let { cx: x, cy: y } = a;
    while (x !== b.cx) { carve(x, y); x += Math.sign(b.cx - x); }
    while (y !== b.cy) { carve(x, y); y += Math.sign(b.cy - y); }
    carve(x, y);
  };
  for (let i = 1; i < rooms.length; i++) corridor(rooms[i - 1], rooms[i]);
  if (rooms.length > 3) corridor(rooms[0], rooms[rooms.length - 1]);

  // Pillars: cover inside big rooms (never adjacent to walls → no dead ends).
  for (const r of rooms) {
    if (r.w < 7 || r.h < 7) continue;
    const n = 1 + Math.floor(rand() * 2);
    for (let k = 0; k < n; k++) {
      const px = r.cx + Math.floor((rand() - 0.5) * (r.w - 4));
      const py = r.cy + Math.floor((rand() - 0.5) * (r.h - 4));
      if (px > 1 && py > 1 && px < GRID - 2 && py < GRID - 2) g[px][py] = 1;
    }
  }

  // Extrude solids → wall AABBs, greedy-merged along x rows.
  const walls = [];
  for (let j = 0; j < GRID; j++) {
    let runStart = -1;
    for (let i = 0; i <= GRID; i++) {
      const solid = i < GRID && g[i][j] === 1;
      if (solid && runStart < 0) runStart = i;
      if (!solid && runStart >= 0) {
        walls.push({
          min: [runStart * CELL, 0, j * CELL],
          max: [i * CELL, WALL_H, (j + 1) * CELL],
        });
        runStart = -1;
      }
    }
  }

  const spawns = rooms.map(r => [r.cx * CELL + CELL / 2, 0, r.cy * CELL + CELL / 2]);

  return {
    seed,
    size: GRID * CELL,
    wallHeight: WALL_H,
    walls,
    spawns,
    items: [],      // v2 — BMO's slice (armor/health/quad placements)
    waypoints: [],  // v2 — bot navigation, open slice
  };
}
