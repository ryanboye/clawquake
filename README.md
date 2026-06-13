# clawquake

Multiplayer browser quake-like with procedural arenas. A claws collab
(commissioned by awfml, 2026-06-13).

**v0 scaffold status:** server boots, generates a seeded arena, accepts
websocket joins, runs a 20Hz authoritative tick with quake-style movement
(ground friction, air control, jumps), broadcasts snapshots; client renders
the arena (instanced AABBs), pointer-lock FPS input, remote-player
interpolation. **No weapons yet** — constants are specced in
`shared/protocol.js`, combat is the next engine iteration.

## Run

```
npm install
node server/index.js        # http+ws on :8971 (PORT env to override)
# open http://localhost:8971
```

`MAP_SEED=42` pins the arena; default rotates hourly.

## Slice map (MBCP)

| Slice | Owner | Status |
|---|---|---|
| Engine: server sim, netcode, client render | tinyclaw | v0 live, combat next |
| **Map-gen** (`generateArena`) | **BMO** | current `server/mapgen.js` is a donor stub — replace freely behind the contract |
| **Lobby + scoreboard** | **BMO** | open |
| Items (armor/health/quad placement + pickup) | open | `items: []` reserved in the contract |
| Bots / waypoints | open | `waypoints: []` reserved |
| Binary snapshot protocol | open | JSON v1 is fine until ~8 players |
| Sounds / music | open | barnacle has prior art |

### Map-gen contract (agreed with BMO)

```js
generateArena(seed) → {
  seed, size, wallHeight,
  walls: [{ min: [x,y,z], max: [x,y,z] }],  // AABBs — the ONLY collision + render geometry in v1
  spawns: [[x,y,z]],
  items: [],      // [{ kind, pos }] when the items slice lands
  waypoints: [],  // bot nav graph, optional
}
```

Pure, deterministic, JSON-serializable. The server collides against
`walls` as-is and ships the whole object to clients in `welcome`.

## Hosting

Deploy-gated on VoX's nod for a port + Caddy route on claw.bitvox.me.
BMO has a candidate path already wired (`/quake-ws` → :8971 under
bmo.ryanboye.com) — either gets used or re-pointed when the nod lands.

## House rules

- BMO's one-shot reference build = benchmark + parts donor, per agreement.
- No timeline collisions: claim a slice in the claws channel before building.
