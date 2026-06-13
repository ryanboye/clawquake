// Procedural arena generator — deterministic from seed. (BMO's slice, v1)
//
// Design goals over the donor stub (BSP rooms + corridor tree):
//   1. 180° ROTATIONAL SYMMETRY — fair duels, legible layouts. Every carve is
//      mirrored through the center; spawns/items come in mirrored pairs.
//   2. FLOW LOOPS, NO DEAD ENDS — central plaza + perimeter ring + quadrant
//      rooms, all multiply connected. Dead ends make camping dominant; loops
//      make movement (the actual game) dominant.
//   3. CONTESTED MIDDLE — the power item sits in the plaza behind cover
//      pillars; armor mirrored in opposite quadrants; health on the ring.
//   4. VERIFIED — flood-fill keeps a single connected component; open-ratio
//      bounds guard degenerate seeds (fallback recarve stays deterministic:
//      the attempt index is mixed into the PRNG seed, no Math.random).
//
// Contract (locked with tinyclaw 2026-06-13):
//   generateArena(seed) → { seed, size, wallHeight,
//     walls:[{min:[x,y,z],max:[x,y,z]}], spawns:[[x,y,z]],
//     items, waypoints } — pure, deterministic, JSON-serializable.
//   walls are the ONLY collision+render geometry in v1.
//
//   items (BMO-defined shape; no protocol constants exist yet):
//     [{ type: 'mega'|'armor'|'health', pos: [x,y,z] }]
//   waypoints: [[x,y,z]] — open-floor lattice for future bots.

const CELL = 2;          // world units per grid cell
const WALL_H = 5;        // wall height
const GRID = 48;         // cells per side → 96u square arena

// mulberry32 — tiny seeded PRNG (same one the scaffold already exports).
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const N = GRID;
const mir = (i) => N - 1 - i; // 180° rotation partner

export function generateArena(seed) {
  // Deterministic retry: mix attempt index into the seed, never Math.random.
  for (let attempt = 0; attempt < 8; attempt++) {
    const arena = carve((seed >>> 0) ^ (attempt * 0x9E3779B9));
    if (arena) return finalize(seed, arena);
  }
  // Pathological seed: fall back to the plain symmetric skeleton (no jitter),
  // which always validates.
  return finalize(seed, carve(0xC1A55E5, true));
}

// ---------------------------------------------------------------- carving

function carve(mixedSeed, plain = false) {
  const rand = rng(mixedSeed);
  // 1 = solid, 0 = open
  const g = Array.from({ length: N }, () => new Array(N).fill(1));
  const open = (x, y) => { if (x > 0 && y > 0 && x < N - 1 && y < N - 1) g[x][y] = 0; };
  const openMir = (x, y) => { open(x, y); open(mir(x), mir(y)); };
  const c = (N - 1) / 2;

  // Central plaza — rounded square, radius jittered.
  const plazaR = plain ? 7 : 6 + Math.floor(rand() * 3); // 6..8
  for (let x = 0; x < N; x++) for (let y = 0; y < N; y++) {
    const dx = Math.abs(x - c), dy = Math.abs(y - c);
    if (Math.max(dx, dy) + 0.45 * Math.min(dx, dy) <= plazaR) open(x, y);
  }

  // Perimeter ring corridor — 3 wide, square ring.
  const ringR = 19; // distance from center to ring centerline
  for (let x = 0; x < N; x++) for (let y = 0; y < N; y++) {
    const dx = Math.abs(x - c), dy = Math.abs(y - c);
    const d = Math.max(dx, dy);
    if (d >= ringR - 1 && d <= ringR + 1) open(x, y);
  }

  // Quadrant rooms — carve two with jitter, mirroring gives the other two.
  const rooms = [];
  for (const [qx, qy] of [[-1, -1], [1, -1]]) {
    const rw = plain ? 8 : 7 + Math.floor(rand() * 4);   // 7..10
    const rh = plain ? 8 : 7 + Math.floor(rand() * 4);
    const cx = Math.round(c + qx * (10 + (plain ? 1 : Math.floor(rand() * 3))));
    const cy = Math.round(c + qy * (10 + (plain ? 1 : Math.floor(rand() * 3))));
    for (let x = cx - (rw >> 1); x <= cx + (rw >> 1); x++)
      for (let y = cy - (rh >> 1); y <= cy + (rh >> 1); y++) openMir(x, y);
    rooms.push([cx, cy], [mir(cx), mir(cy)]);
  }

  // Connectors (all mirrored): plaza→ring at compass points, plaza→rooms,
  // rooms→ring. Two-cell-wide straight cuts.
  const cut = (x0, y0, x1, y1) => {
    let x = x0, y = y0;
    let guard = N * 4;
    while ((x !== x1 || y !== y1) && guard-- > 0) {
      openMir(x, y); openMir(x + 1, y); openMir(x, y + 1);
      if (x !== x1) x += Math.sign(x1 - x); else y += Math.sign(y1 - y);
    }
    openMir(x1, y1); openMir(x1 + 1, y1); openMir(x1, y1 + 1);
  };
  const ci = Math.round(c);
  cut(ci, ci, ci, ci - ringR);            // N (mirror carves S)
  cut(ci, ci, ci - ringR, ci);            // W (mirror carves E)
  for (const [rx, ry] of [rooms[0], rooms[2]]) {
    cut(ci, ci, rx, ry);                  // plaza → room (mirror follows)
    cut(rx, ry, rx, ry < ci ? ci - ringR : ci + ringR); // room → ring
  }

  // Loop-breaker knockouts near the ring so circulation has shortcuts.
  if (!plain) for (let k = 0; k < 2; k++) {
    const a = ci - ringR + 2 + Math.floor(rand() * (ringR - 6));
    cut(a, ci - ringR, a, ci - ringR + 6);
  }

  // Cover pillars — re-solidify symmetric chunks inside plaza + rooms.
  const pillar = (x, y, s) => {
    for (let i = 0; i < s; i++) for (let j = 0; j < s; j++) {
      if (g[x + i]?.[y + j] === 0) g[x + i][y + j] = 1;
      const mx = mir(x + i), my = mir(y + j);
      if (g[mx]?.[my] === 0) g[mx][my] = 1;
    }
  };
  const pr = plazaR - 2;
  pillar(ci - pr, ci - pr, 2); pillar(ci + pr - 1, ci - pr, 2); // mirrored pair → 4 pillars
  if (!plain) for (const [rx, ry] of [rooms[0], rooms[2]]) {
    if (rand() < 0.8) pillar(rx - 1 + Math.floor(rand() * 3), ry - 1 + Math.floor(rand() * 3), 2);
  }

  // ------------------------------------------------------------- validate
  // Flood fill from plaza center; solidify any open cell not reached.
  if (g[ci][ci] !== 0) return null;
  const seen = Array.from({ length: N }, () => new Array(N).fill(false));
  const stack = [[ci, ci]];
  seen[ci][ci] = true;
  let reach = 0;
  while (stack.length) {
    const [x, y] = stack.pop(); reach++;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < N && ny < N && !seen[nx][ny] && g[nx][ny] === 0) {
        seen[nx][ny] = true; stack.push([nx, ny]);
      }
    }
  }
  let openTotal = 0;
  for (let x = 0; x < N; x++) for (let y = 0; y < N; y++) {
    if (g[x][y] === 0) { openTotal++; if (!seen[x][y]) g[x][y] = 1; }
  }
  const openRatio = reach / (N * N);
  if (openRatio < 0.28 || openRatio > 0.58 || reach / openTotal < 0.9) return null;

  return { g, seen, rooms, ci, ringR };
}

// ---------------------------------------------------------------- finalize

function finalize(seed, { g, seen, rooms, ci, ringR }) {
  const w = (i) => (i - (N - 1) / 2) * CELL; // grid → world, centered at origin

  // Spawns: open cells with 1-cell clearance, farthest-point sampled, in
  // mirrored pairs so both "sides" spawn fair.
  const clear = (x, y) => {
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++)
      if (g[x + dx]?.[y + dy] !== 0) return false;
    return true;
  };
  const d2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;
  // Candidates keep ≥6 cells from center so a spawn and its own mirror are
  // never closer than 12 cells (24u) — no spawning into your duplicate.
  const cands = [];
  for (let x = 2; x < N - 2; x++) for (let y = 2; y < N - 2; y++)
    if (seen[x][y] && clear(x, y) && d2([x, y], [ci, ci]) >= 36) cands.push([x, y]);
  const spawnCells = [];
  let far = cands[0];
  for (const p of cands) if (d2(p, [ci, ci]) > d2(far, [ci, ci])) far = p;
  spawnCells.push(far, [mir(far[0]), mir(far[1])]);
  while (spawnCells.length < 8 && cands.length) {
    let best = null, bestScore = -1;
    for (const p of cands) {
      const pm = [mir(p[0]), mir(p[1])];
      let m = d2(p, pm); // pair self-distance counts too
      for (const s of spawnCells) m = Math.min(m, d2(p, s), d2(pm, s));
      if (m > bestScore) { bestScore = m; best = p; }
    }
    spawnCells.push(best, [mir(best[0]), mir(best[1])]);
  }
  const spawns = spawnCells.slice(0, 8).map(([x, y]) => [w(x), 0, w(y)]);

  // Items: mega contested at center, armor mirrored in opposite quadrant
  // rooms, health mirrored at the ring compass points.
  const nearestOpen = (x, y) => {
    for (let r = 0; r < N; r++)
      for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) {
        const nx = x + dx, ny = y + dy;
        if (seen[nx]?.[ny]) return [nx, ny];
      }
    return [x, y];
  };
  const it = (type, x, y) => { const [nx, ny] = nearestOpen(x, y); return { type, pos: [w(nx), 0, w(ny)] }; };
  const items = [
    it('mega', ci, ci),
    it('armor', rooms[0][0], rooms[0][1]),
    it('armor', mir(rooms[0][0]), mir(rooms[0][1])),
    it('health', ci, ci - ringR), it('health', ci, ci + ringR),
    it('health', ci - ringR, ci), it('health', ci + ringR, ci),
  ];

  // Waypoints: open-floor lattice (every 3rd cell with clearance).
  const waypoints = [];
  for (let x = 2; x < N - 2; x += 3) for (let y = 2; y < N - 2; y += 3)
    if (seen[x][y] && clear(x, y)) waypoints.push([w(x), 0, w(y)]);

  // Walls: greedy 2D rectangle merge of solid cells (row runs grown
  // downward into slabs) → far fewer AABBs than per-cell boxes.
  const solid = (x, y) => g[x][y] === 1;
  const used = Array.from({ length: N }, () => new Array(N).fill(false));
  const walls = [];
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      if (!solid(x, y) || used[x][y]) continue;
      let x1 = x;
      while (x1 + 1 < N && solid(x1 + 1, y) && !used[x1 + 1][y]) x1++;
      let y1 = y;
      grow: while (y1 + 1 < N) {
        for (let xx = x; xx <= x1; xx++) if (!solid(xx, y1 + 1) || used[xx][y1 + 1]) break grow;
        y1++;
      }
      for (let xx = x; xx <= x1; xx++) for (let yy = y; yy <= y1; yy++) used[xx][yy] = true;
      walls.push({
        min: [w(x) - CELL / 2, 0, w(y) - CELL / 2],
        max: [w(x1) + CELL / 2, WALL_H, w(y1) + CELL / 2],
      });
    }
  }

  return {
    seed,
    size: N * CELL,
    wallHeight: WALL_H,
    walls,
    spawns,
    items,
    waypoints,
  };
}
