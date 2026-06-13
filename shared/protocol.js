// Wire protocol + gameplay constants shared by server and client.
// JSON v1 — binary snapshots are an open optimization slice (see README).

export const TICK_RATE = 20;            // server sim+broadcast Hz
export const SNAPSHOT_INTERP_MS = 100;  // client renders this far in the past

export const PLAYER = {
  RADIUS: 0.45,
  HEIGHT: 1.8,
  EYE: 1.62,
  SPEED: 9.0,         // ground top speed u/s
  ACCEL: 60.0,        // ground acceleration
  AIR_ACCEL: 18.0,
  FRICTION: 8.0,
  JUMP_VEL: 8.5,
  GRAVITY: 24.0,
  MAX_HP: 100,
  RESPAWN_S: 3,
};

export const WEAPONS = {
  rocket: {
    cooldownS: 0.85,
    speed: 30,
    damage: 90,
    splashRadius: 6,
    splashMax: 70,      // max splash damage at zero distance
    selfKnockScale: 1.6, // rocket jumps live here
  },
  rail: {
    cooldownS: 1.4,
    damage: 80,
    range: 300,
  },
};

// client → server
//   { t:'join', name }
//   { t:'input', seq, dt, keys:{f,b,l,r,jump}, yaw, pitch, fire:null|'rocket'|'rail' }
// server → client
//   { t:'welcome', id, map, tick }
//   { t:'snap', tick, players:[{id,name,x,y,z,yaw,pitch,hp,frags,deaths,dead}], rockets:[{id,x,y,z}] }
//   { t:'event', kind:'kill'|'spawn'|'hit'|'explode', ... }
