"use strict";
/*
 * Dawncatch Ledger
 * ----------------
 * An original one-day fishing game. Cast at first light, watch the bobber,
 * strike on the bite, mind the line tension while you reel, and fill the
 * catch ledger before the sun crosses the lake. Every fish is weighed,
 * priced and written into the ledger; coins buy a better rod, richer bait
 * and stronger line between casts.
 *
 * Controls
 *   Mouse ........ aim the cast        Hold mouse / SPACE ... charge power
 *   Release ...... cast                SPACE / click ........ strike & reel
 *   1 / 2 / 3 .... buy upgrades        B .................... shop & ledger
 *   H ............ help                P / Esc .............. pause
 *   M ............ mute                R .................... new day
 *
 * No network, no assets: every pixel and sound is generated here.
 * The day is seeded (?seed=1234) so a run can be replayed exactly.
 */

const W = 1280;
const H = 720;
const SCENE_W = 928;          // lake scene; the ledger panel owns the rest
const WATER_Y = 438;          // surface line of the lake
const DAY_SECONDS = 240;      // one fishing day, dawn to dusk

const canvas = document.getElementById("lake");
const ctx = canvas.getContext("2d");
document.body.classList.add("ready");

/* ------------------------------------------------------------------ RNG */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const params = new URLSearchParams(location.search);
const SEED = (parseInt(params.get("seed") || window.__DAWNCATCH_SEED__ || "20261214", 10) || 20261214) >>> 0;
const SHOT = params.get("shot") || window.__DAWNCATCH_SHOT__ || "";   // staged screenshot scenes
let rng = mulberry32(SEED);
const rand = (lo, hi) => lo + rng() * (hi - lo);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;

/* --------------------------------------------------------------- species */
/* name, rarity label, colour pair, weight range (kg), coins per kg,
   base bite weight, fight strength 0..1 */
const SPECIES = [
  { name: "Sunperch",       rarity: "Common",    c1: "#f6b352", c2: "#d97b2f", kg: [0.2, 1.1],  price: 14,  bite: 34, fight: 0.25 },
  { name: "Mist Carp",      rarity: "Common",    c1: "#b9c4c9", c2: "#71828c", kg: [0.6, 2.6],  price: 11,  bite: 30, fight: 0.35 },
  { name: "Reed Dace",      rarity: "Common",    c1: "#a8c686", c2: "#5f8f52", kg: [0.1, 0.6],  price: 18,  bite: 22, fight: 0.18 },
  { name: "Ember Trout",    rarity: "Uncommon",  c1: "#f08a5d", c2: "#b83a48", kg: [0.5, 2.2],  price: 34,  bite: 16, fight: 0.5 },
  { name: "Glass Pike",     rarity: "Uncommon",  c1: "#9fd8d2", c2: "#3d7f8c", kg: [0.8, 3.4],  price: 38,  bite: 12, fight: 0.62 },
  { name: "Copper Bream",   rarity: "Rare",      c1: "#e8c07d", c2: "#9c6b30", kg: [1.2, 4.5],  price: 55,  bite: 7,  fight: 0.58 },
  { name: "Moon Koi",       rarity: "Rare",      c1: "#f7ead9", c2: "#e07a5f", kg: [1.0, 3.8],  price: 90,  bite: 4,  fight: 0.66 },
  { name: "Lantern Eel",    rarity: "Legendary", c1: "#ffe08a", c2: "#8a5cf6", kg: [2.0, 6.5],  price: 160, bite: 1.6, fight: 0.9 },
];
const RARITY_COLOUR = { Common: "#cfe3d8", Uncommon: "#8fd0c5", Rare: "#f2c879", Legendary: "#d9b8ff" };

const UPGRADES = [
  { key: "rod",  name: "Rod",  blurb: "reels faster, calmer tension", base: 60 },
  { key: "bait", name: "Bait", blurb: "rarer fish come looking",      base: 50 },
  { key: "line", name: "Line", blurb: "survives a harder surge",      base: 45 },
];

/* ----------------------------------------------------------------- state */
const S = {
  mode: "title",        // title | aim | flying | waiting | bite | reel | catch | shop | dayend
  paused: false,
  help: false,
  muted: false,
  t: 0,                 // scene clock (seconds)
  dayLeft: DAY_SECONDS,
  casts: 0,
  caught: 0,
  escaped: 0,
  coins: 0,             // spendable
  earned: 0,            // lifetime value of the ledger
  best: null,           // heaviest catch record
  log: [],              // {name, rarity, kg, value, c1, c2}
  gear: { rod: 0, bait: 0, line: 0 },
  aim: { x: 640, y: 300 },
  power: 0,
  charging: false,
  powerDir: 1,
  bobber: { x: 0, y: 0, vx: 0, vy: 0, dip: 0 },
  waitTimer: 0,
  nibbleAt: 0,
  biteWindow: 0,
  hooked: null,         // {species, kg, value, dist, tension, surge, surgeT}
  lastCatch: null,
  message: "",
  messageT: 0,
  shadows: [],          // decorative fish under the surface
  ripples: [],
  splashes: [],
  held: false,          // mouse / space currently held
};

function resetDay() {
  rng = mulberry32(SEED);
  S.mode = "aim";
  S.paused = false; S.help = false;
  S.dayLeft = DAY_SECONDS;
  S.casts = 0; S.caught = 0; S.escaped = 0;
  S.coins = 0; S.earned = 0; S.best = null;
  S.log = [];
  S.gear = { rod: 0, bait: 0, line: 0 };
  S.hooked = null; S.lastCatch = null;
  S.message = "Aim with the mouse. Hold to charge, release to cast.";
  S.messageT = 6;
  seedShadows();
}

function seedShadows() {
  S.shadows = [];
  for (let i = 0; i < 7; i++) {
    S.shadows.push({
      x: rand(360, SCENE_W - 60),
      y: rand(WATER_Y + 46, H - 70),
      dir: rng() < 0.5 ? -1 : 1,
      speed: rand(9, 26),
      size: rand(26, 58),
      phase: rand(0, Math.PI * 2),
      curious: false,
    });
  }
}
seedShadows();

function say(text, seconds) {
  S.message = text;
  S.messageT = seconds || 3.5;
}

/* ----------------------------------------------------------------- audio */
let audioCtx = null;
function tone(freq, dur, type, gain, slideTo) {
  if (S.muted) return;
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === "suspended") audioCtx.resume();
    const t0 = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    osc.type = type || "sine";
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    g.gain.setValueAtTime(gain || 0.08, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g).connect(audioCtx.destination);
    osc.start(t0); osc.stop(t0 + dur + 0.02);
  } catch (e) { /* sound is a garnish, never a blocker */ }
}
const sfx = {
  cast:  () => tone(520, 0.28, "sine", 0.05, 180),
  plip:  () => tone(340, 0.16, "sine", 0.09, 90),
  nibble:() => tone(760, 0.07, "triangle", 0.05),
  bite:  () => { tone(980, 0.12, "triangle", 0.1); setTimeout(() => tone(1240, 0.14, "triangle", 0.1), 90); },
  reel:  () => tone(1500 + rng() * 500, 0.03, "square", 0.015),
  snap:  () => tone(900, 0.3, "sawtooth", 0.07, 120),
  coin:  () => { tone(1320, 0.09, "triangle", 0.07); setTimeout(() => tone(1760, 0.16, "triangle", 0.07), 80); },
  buy:   () => { tone(880, 0.1, "triangle", 0.08); setTimeout(() => tone(1174, 0.18, "triangle", 0.08), 90); },
  catchJingle: () => [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => tone(f, 0.22, "triangle", 0.09), i * 110)),
};

/* ------------------------------------------------------------- fish roll */
function rollFish() {
  const baitBoost = 1 + S.gear.bait * 0.55;
  let total = 0;
  const weights = SPECIES.map((sp) => {
    const w = sp.bite * (sp.rarity === "Common" ? 1 : baitBoost);
    total += w;
    return w;
  });
  let pick = rng() * total;
  let species = SPECIES[0];
  for (let i = 0; i < SPECIES.length; i++) {
    pick -= weights[i];
    if (pick <= 0) { species = SPECIES[i]; break; }
  }
  // Weight skews small; a true lunker is a story, not a routine.
  const skew = Math.pow(rng(), 1.6);
  const kg = lerp(species.kg[0], species.kg[1], skew);
  const value = Math.max(2, Math.round(kg * species.price));
  return { species, kg, value };
}

function upgradeCost(up) {
  return Math.round(up.base * Math.pow(1.9, S.gear[up.key]));
}

function buyUpgrade(index) {
  const up = UPGRADES[index];
  if (!up || S.gear[up.key] >= 5) return;
  const cost = upgradeCost(up);
  if (S.coins < cost) { say("Not enough coins for " + up.name + " yet — the ledger needs more fish."); return; }
  S.coins -= cost;
  S.gear[up.key] += 1;
  sfx.buy();
  say(up.name + " improved to level " + S.gear[up.key] + ". " + up.blurb + ".");
}

/* -------------------------------------------------------------- casting */
const ROD_BASE = { x: 238, y: 452 };
function rodTip() {
  // The rod leans toward the aim point while aiming, rests otherwise.
  const lean = S.mode === "aim" ? clamp((S.aim.x - ROD_BASE.x) / 900, 0.1, 0.75) : 0.42;
  const lift = S.mode === "reel" ? -26 : S.charging ? S.power * 0.22 : 0;
  return { x: ROD_BASE.x + 118 + lean * 60, y: ROD_BASE.y - 118 + lift };
}

function startCharge() {
  if (S.mode !== "aim" || S.paused) return;
  S.charging = true;
  S.power = 0;
  S.powerDir = 1;
}

function releaseCast() {
  if (!S.charging) return;
  S.charging = false;
  const tip = rodTip();
  const dx = S.aim.x - tip.x;
  const dy = S.aim.y - tip.y;
  const dist = Math.max(60, Math.hypot(dx, dy));
  const speed = 260 + S.power * 6.4;
  S.bobber.x = tip.x; S.bobber.y = tip.y;
  S.bobber.vx = (dx / dist) * speed;
  S.bobber.vy = (dy / dist) * speed - 150;
  S.bobber.dip = 0;
  S.casts += 1;
  S.mode = "flying";
  sfx.cast();
}

function landBobber() {
  S.bobber.y = WATER_Y + 4;
  S.mode = "waiting";
  // A shy fish takes a while; good bait shortens the wait.
  S.waitTimer = rand(2.2, 6.5) / (1 + S.gear.bait * 0.22);
  S.nibbleAt = S.waitTimer * rand(0.35, 0.6);
  addRipple(S.bobber.x, WATER_Y + 6, 46);
  addSplash(S.bobber.x, WATER_Y + 2, 10);
  sfx.plip();
  // The nearest shadow turns curious and drifts toward the bobber.
  let best = null, bestD = 1e9;
  for (const f of S.shadows) {
    const d = Math.abs(f.x - S.bobber.x);
    if (d < bestD) { bestD = d; best = f; }
  }
  if (best) best.curious = true;
  say("The bobber settles. Watch it — strike the moment it dives.");
}

function strike() {
  if (S.mode === "bite") {
    const rolled = rollFish();
    S.hooked = {
      species: rolled.species, kg: rolled.kg, value: rolled.value,
      dist: 100, tension: 34, surge: 0, surgeT: rand(1.2, 2.4),
      x: S.bobber.x, y: WATER_Y + 30,
    };
    S.mode = "reel";
    addSplash(S.bobber.x, WATER_Y, 26);
    say("Hooked! Hold to reel, ease off when the line sings red.");
  } else if (S.mode === "waiting") {
    // Struck at a shadow: the water goes quiet.
    S.mode = "aim";
    S.escaped += 1;
    for (const f of S.shadows) f.curious = false;
    say("Too eager — you struck at a shadow. Cast again.");
  }
}

function landCatch() {
  const h = S.hooked;
  const record = {
    name: h.species.name, rarity: h.species.rarity,
    kg: h.kg, value: h.value, c1: h.species.c1, c2: h.species.c2,
  };
  S.log.unshift(record);
  S.caught += 1;
  S.coins += h.value;
  S.earned += h.value;
  if (!S.best || h.kg > S.best.kg) S.best = record;
  S.lastCatch = record;
  S.hooked = null;
  S.mode = "catch";
  addSplash(430, WATER_Y - 6, 34);
  sfx.catchJingle();
  setTimeout(() => sfx.coin(), 420);
}

function loseFish(reason) {
  S.hooked = null;
  S.escaped += 1;
  S.mode = "aim";
  for (const f of S.shadows) f.curious = false;
  say(reason);
}

/* -------------------------------------------------------------- particles */
function addRipple(x, y, maxR) {
  S.ripples.push({ x, y, r: 6, maxR, a: 0.55 });
}
function addSplash(x, y, n) {
  for (let i = 0; i < n; i++) {
    S.splashes.push({
      x: x + rand(-14, 14), y,
      vx: rand(-70, 70), vy: rand(-230, -70),
      life: rand(0.35, 0.8),
    });
  }
}

/* ---------------------------------------------------------------- update */
function update(dt) {
  S.t += dt;
  if (S.messageT > 0) S.messageT -= dt;

  // Ambient life keeps moving even on the title screen.
  for (const f of S.shadows) {
    f.phase += dt * 3;
    if (f.curious && (S.mode === "waiting" || S.mode === "bite")) {
      const tx = S.bobber.x + Math.sin(S.t * 1.4) * 26;
      f.x += clamp(tx - f.x, -1, 1) * 34 * dt;
      f.y += clamp(WATER_Y + 52 - f.y, -1, 1) * 18 * dt;
      f.dir = tx >= f.x ? 1 : -1;
    } else {
      f.x += f.dir * f.speed * dt;
      if (f.x < 330) f.dir = 1;
      if (f.x > SCENE_W - 50) f.dir = -1;
      f.y += Math.sin(f.phase) * 4 * dt;
    }
  }
  for (const r of S.ripples) { r.r += 42 * dt; r.a = 0.55 * (1 - r.r / r.maxR); }
  S.ripples = S.ripples.filter((r) => r.r < r.maxR);
  for (const p of S.splashes) {
    p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 640 * dt; p.life -= dt;
  }
  S.splashes = S.splashes.filter((p) => p.life > 0);

  if (S.paused || S.mode === "title" || S.mode === "dayend" || SHOT) return;

  if (S.mode !== "shop") {
    S.dayLeft -= dt;
    if (S.dayLeft <= 0) {
      S.dayLeft = 0;
      S.mode = "dayend";
      S.hooked = null;
      return;
    }
  }

  if (S.charging) {
    S.power += S.powerDir * 115 * dt;
    if (S.power >= 100) { S.power = 100; S.powerDir = -1; }
    if (S.power <= 0) { S.power = 0; S.powerDir = 1; }
  }

  if (S.mode === "flying") {
    const b = S.bobber;
    b.vy += 560 * dt;
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    if (b.y >= WATER_Y + 4 && b.vy > 0) {
      b.x = clamp(b.x, 350, SCENE_W - 36);
      landBobber();
    }
  } else if (S.mode === "waiting") {
    S.bobber.dip = Math.max(0, S.bobber.dip - dt * 2);
    S.waitTimer -= dt;
    if (S.nibbleAt > 0 && S.waitTimer <= S.nibbleAt) {
      S.nibbleAt = 0;
      S.bobber.dip = 1;
      addRipple(S.bobber.x, WATER_Y + 6, 30);
      sfx.nibble();
      say("A nibble… not yet. Wait for the dive.", 2.2);
    }
    if (S.waitTimer <= 0) {
      S.mode = "bite";
      S.biteWindow = 0.95;
      S.bobber.dip = 2.2;
      addRipple(S.bobber.x, WATER_Y + 6, 58);
      addSplash(S.bobber.x, WATER_Y, 8);
      sfx.bite();
    }
  } else if (S.mode === "bite") {
    S.biteWindow -= dt;
    if (S.biteWindow <= 0) {
      S.mode = "aim";
      S.escaped += 1;
      for (const f of S.shadows) f.curious = false;
      say("It tasted the bait and left. Cast again, quicker on the strike.");
    }
  } else if (S.mode === "reel" && S.hooked) {
    const h = S.hooked;
    const fight = h.species.fight;
    h.surgeT -= dt;
    if (h.surgeT <= 0) {
      h.surge = rand(0.7, 1.4) * (0.5 + fight);
      h.surgeT = rand(1.4, 2.8);
      addSplash(h.x, WATER_Y, 12);
    }
    h.surge = Math.max(0, h.surge - dt * 0.9);
    const snapAt = 100 + S.gear.line * 14;
    if (S.held) {
      const reelRate = (9 + S.gear.rod * 2.4) * (1 - fight * 0.35);
      h.dist -= reelRate * dt;
      h.tension += (26 + fight * 30 + h.surge * 46 - S.gear.rod * 3) * dt;
      if (rng() < dt * 9) sfx.reel();
    } else {
      h.dist += (2.2 + fight * 3.4) * dt;      // it takes line back
      h.tension -= 46 * dt;
    }
    h.tension = clamp(h.tension, 0, snapAt + 30);
    h.dist = clamp(h.dist, 0, 118);
    // The fish is drawn between bobber point and dock as dist shrinks.
    h.x = lerp(430, S.bobber.x, h.dist / 100);
    h.y = WATER_Y + 26 + Math.sin(S.t * 6) * 8 - (1 - h.dist / 100) * 20;
    if (h.tension >= snapAt) {
      sfx.snap();
      loseFish("Snap! The line gave out under the surge. Stronger line would hold.");
    } else if (h.dist >= 118) {
      loseFish("It ran for the reeds and shook the hook. Keep some pressure on.");
    } else if (h.dist <= 0) {
      landCatch();
    }
  }
}

/* ----------------------------------------------------------------- input */
function canvasPos(evt) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (evt.clientX - rect.left) * (W / rect.width),
    y: (evt.clientY - rect.top) * (H / rect.height),
  };
}

const shopButtons = [];   // rebuilt every frame by the panel renderer

canvas.addEventListener("pointermove", (evt) => {
  const p = canvasPos(evt);
  S.aim.x = clamp(p.x, 360, SCENE_W - 30);
  S.aim.y = clamp(p.y, 120, WATER_Y - 30);
});

canvas.addEventListener("pointerdown", (evt) => {
  const p = canvasPos(evt);
  S.held = true;
  if (SHOT) return;
  if (S.mode === "title") { resetDay(); return; }
  if (S.mode === "dayend") { resetDay(); return; }
  for (const b of shopButtons) {
    if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h) {
      buyUpgrade(b.index);
      return;
    }
  }
  if (S.mode === "catch") { S.mode = "aim"; say("Written in the ledger. Cast again — or press B for the shop."); return; }
  if (S.mode === "shop") { S.mode = "aim"; return; }
  if (S.mode === "bite" || S.mode === "waiting") { strike(); return; }
  startCharge();
});

window.addEventListener("pointerup", () => {
  S.held = false;
  if (S.charging) releaseCast();
});

window.addEventListener("keydown", (evt) => {
  const k = evt.key.toLowerCase();
  if (k === " ") {
    evt.preventDefault();
    if (evt.repeat) return;
    S.held = true;
    if (SHOT) return;
    if (S.mode === "title" || S.mode === "dayend") { resetDay(); return; }
    if (S.mode === "catch") { S.mode = "aim"; return; }
    if (S.mode === "bite" || S.mode === "waiting") { strike(); return; }
    startCharge();
  } else if (k === "enter") {
    if (S.mode === "title" || S.mode === "dayend") resetDay();
    else if (S.mode === "catch") S.mode = "aim";
  } else if (k === "b") {
    if (S.mode === "aim") S.mode = "shop";
    else if (S.mode === "shop") S.mode = "aim";
  } else if (k === "1" || k === "2" || k === "3") {
    if (S.mode === "aim" || S.mode === "shop") buyUpgrade(Number(k) - 1);
  } else if (k === "h") {
    S.help = !S.help;
  } else if (k === "p" || k === "escape") {
    if (S.mode !== "title") S.paused = !S.paused;
  } else if (k === "m") {
    S.muted = !S.muted;
    say(S.muted ? "Sound off." : "Sound on.");
  } else if (k === "r") {
    resetDay();
  } else if (k.startsWith("arrow")) {
    evt.preventDefault();
    const step = 26;
    if (k === "arrowleft") S.aim.x = clamp(S.aim.x - step, 360, SCENE_W - 30);
    if (k === "arrowright") S.aim.x = clamp(S.aim.x + step, 360, SCENE_W - 30);
    if (k === "arrowup") S.aim.y = clamp(S.aim.y - step, 120, WATER_Y - 30);
    if (k === "arrowdown") S.aim.y = clamp(S.aim.y + step, 120, WATER_Y - 30);
  }
});

window.addEventListener("keyup", (evt) => {
  if (evt.key === " ") {
    S.held = false;
    if (S.charging) releaseCast();
  }
});

/* --------------------------------------------------------- drawing utils */
function rr(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function text(str, x, y, size, colour, align, weight, font) {
  ctx.fillStyle = colour;
  ctx.font = (weight || "400") + " " + size + "px " + (font || "Georgia, 'Times New Roman', serif");
  ctx.textAlign = align || "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillText(str, x, y);
}
function shadowText(str, x, y, size, colour, align, weight) {
  ctx.save();
  ctx.shadowColor = "rgba(10,16,34,0.55)";
  ctx.shadowBlur = 6;
  ctx.shadowOffsetY = 2;
  text(str, x, y, size, colour, align, weight);
  ctx.restore();
}

/* A fish, drawn from paths: body, tail, fins, gill, scales, eye.
   `flip` mirrors it; `ghost` renders the underwater shadow version. */
function drawFish(x, y, len, c1, c2, flip, ghost, wiggle) {
  const hgt = len * 0.42;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(flip ? -1 : 1, 1);
  ctx.rotate(Math.sin(wiggle || 0) * 0.06);
  if (ghost) ctx.globalAlpha = 0.34;

  // Tail
  const tailSwing = Math.sin((wiggle || 0) * 2.2) * len * 0.06;
  ctx.beginPath();
  ctx.moveTo(-len * 0.42, 0);
  ctx.quadraticCurveTo(-len * 0.72, -hgt * 0.62 + tailSwing, -len * 0.78, -hgt * 0.55 + tailSwing);
  ctx.quadraticCurveTo(-len * 0.62, 0, -len * 0.78, hgt * 0.55 + tailSwing);
  ctx.quadraticCurveTo(-len * 0.72, hgt * 0.62 + tailSwing, -len * 0.42, 0);
  ctx.fillStyle = ghost ? "#0d2b3a" : c2;
  ctx.fill();

  // Body
  const grad = ctx.createLinearGradient(0, -hgt / 2, 0, hgt / 2);
  if (ghost) { grad.addColorStop(0, "#123a4d"); grad.addColorStop(1, "#0a2434"); }
  else { grad.addColorStop(0, c1); grad.addColorStop(0.55, c1); grad.addColorStop(1, c2); }
  ctx.beginPath();
  ctx.moveTo(-len * 0.46, 0);
  ctx.bezierCurveTo(-len * 0.2, -hgt * 0.62, len * 0.22, -hgt * 0.58, len * 0.5, 0);
  ctx.bezierCurveTo(len * 0.22, hgt * 0.58, -len * 0.2, hgt * 0.62, -len * 0.46, 0);
  ctx.fillStyle = grad;
  ctx.fill();

  if (!ghost) {
    // Belly light
    ctx.beginPath();
    ctx.ellipse(len * 0.02, hgt * 0.2, len * 0.34, hgt * 0.2, 0, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(255,248,230,0.35)";
    ctx.fill();
    // Scales
    ctx.strokeStyle = "rgba(60,40,20,0.18)";
    ctx.lineWidth = 1.4;
    for (let row = -1; row <= 1; row++) {
      for (let i = 0; i < 5; i++) {
        ctx.beginPath();
        ctx.arc(-len * 0.28 + i * len * 0.13 + (row % 2) * 6, row * hgt * 0.24, len * 0.07, -0.4, Math.PI * 0.75);
        ctx.stroke();
      }
    }
    // Dorsal + pectoral fins
    ctx.beginPath();
    ctx.moveTo(-len * 0.12, -hgt * 0.44);
    ctx.quadraticCurveTo(len * 0.02, -hgt * 0.86, len * 0.2, -hgt * 0.42);
    ctx.quadraticCurveTo(len * 0.02, -hgt * 0.3, -len * 0.12, -hgt * 0.44);
    ctx.fillStyle = c2;
    ctx.globalAlpha = 0.85;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.moveTo(len * 0.08, hgt * 0.16);
    ctx.quadraticCurveTo(len * 0.2, hgt * 0.52, len * 0.02, hgt * 0.5);
    ctx.quadraticCurveTo(-len * 0.02, hgt * 0.3, len * 0.08, hgt * 0.16);
    ctx.fillStyle = c2;
    ctx.fill();
    // Gill curve + eye + mouth
    ctx.beginPath();
    ctx.arc(len * 0.3, 0, hgt * 0.34, -1.1, 1.1);
    ctx.strokeStyle = "rgba(60,40,20,0.35)";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(len * 0.36, -hgt * 0.14, Math.max(2.4, len * 0.035), 0, Math.PI * 2);
    ctx.fillStyle = "#1c2430";
    ctx.fill();
    ctx.beginPath();
    ctx.arc(len * 0.375, -hgt * 0.19, Math.max(1, len * 0.013), 0, Math.PI * 2);
    ctx.fillStyle = "#fff8ea";
    ctx.fill();
    ctx.beginPath();
    ctx.arc(len * 0.47, hgt * 0.06, len * 0.045, 0.4, 2.2);
    ctx.strokeStyle = "rgba(60,40,20,0.5)";
    ctx.lineWidth = 1.8;
    ctx.stroke();
  }
  ctx.restore();
}

/* ------------------------------------------------------------- the scene */
function mixColour(a, b, t) {
  const pa = [1, 3, 5].map((i) => parseInt(a.substr(i, 2), 16));
  const pb = [1, 3, 5].map((i) => parseInt(b.substr(i, 2), 16));
  return "rgb(" + pa.map((v, i) => Math.round(lerp(v, pb[i], t))).join(",") + ")";
}

function drawSky() {
  const dayT = 1 - S.dayLeft / DAY_SECONDS;      // 0 dawn … 1 dusk
  const warm = 1 - Math.sin(dayT * Math.PI);     // warmest at both ends
  const sky = ctx.createLinearGradient(0, 0, 0, WATER_Y);
  sky.addColorStop(0, mixColour("#7fb2d9", "#3d4a7a", warm * 0.75));
  sky.addColorStop(0.45, mixColour("#cfe3ee", "#e8907c", warm * 0.8));
  sky.addColorStop(0.8, mixColour("#f7e3b8", "#f6a86b", warm * 0.85));
  sky.addColorStop(1, "#f9c784");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, SCENE_W, WATER_Y);

  // Sun travelling its arc
  const sunX = lerp(150, SCENE_W - 150, dayT);
  const sunY = WATER_Y - 60 - Math.sin(dayT * Math.PI) * 250;
  const glow = ctx.createRadialGradient(sunX, sunY, 8, sunX, sunY, 190);
  glow.addColorStop(0, "rgba(255,236,190,0.95)");
  glow.addColorStop(0.25, "rgba(255,205,140,0.45)");
  glow.addColorStop(1, "rgba(255,190,120,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(sunX - 200, sunY - 200, 400, 400);
  ctx.beginPath();
  ctx.arc(sunX, sunY, 34, 0, Math.PI * 2);
  ctx.fillStyle = "#fff3d6";
  ctx.fill();
  ctx.beginPath();
  ctx.arc(sunX, sunY, 27, 0, Math.PI * 2);
  ctx.fillStyle = "#ffe3a3";
  ctx.fill();

  // Slow clouds
  ctx.fillStyle = "rgba(255,244,226,0.75)";
  const clouds = [[180, 92, 1], [520, 64, 0.75], [760, 118, 1.15], [380, 150, 0.6]];
  for (const [cx, cy, s] of clouds) {
    const drift = ((S.t * 4 * s + cx) % (SCENE_W + 260)) - 130;
    for (const [ox, oy, r] of [[0, 0, 34], [36, 6, 26], [-38, 8, 24], [12, -14, 24]]) {
      ctx.beginPath();
      ctx.ellipse(drift + ox * s, cy + oy * s, r * 1.7 * s, r * 0.62 * s, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // Distant birds
  ctx.strokeStyle = "rgba(50,58,86,0.65)";
  ctx.lineWidth = 2;
  for (let i = 0; i < 4; i++) {
    const bx = ((S.t * 14 + i * 190) % (SCENE_W + 80)) - 40;
    const by = 96 + i * 26 + Math.sin(S.t * 2 + i) * 5;
    const flap = Math.sin(S.t * 7 + i * 1.7) * 5;
    ctx.beginPath();
    ctx.moveTo(bx - 11, by + flap);
    ctx.quadraticCurveTo(bx - 4, by - 4, bx, by);
    ctx.quadraticCurveTo(bx + 4, by - 4, bx + 11, by + flap);
    ctx.stroke();
  }

  // Mountain ridges, far then near
  const ridge = (base, amp, colour, seedOff) => {
    ctx.beginPath();
    ctx.moveTo(0, WATER_Y);
    for (let x = 0; x <= SCENE_W; x += 16) {
      const y = base - Math.abs(Math.sin(x * 0.004 + seedOff)) * amp
                     - Math.sin(x * 0.013 + seedOff * 2) * amp * 0.28;
      ctx.lineTo(x, y);
    }
    ctx.lineTo(SCENE_W, WATER_Y);
    ctx.closePath();
    ctx.fillStyle = colour;
    ctx.fill();
  };
  ridge(WATER_Y - 66, 150, "rgba(110,124,168,0.55)", 1.3);
  ridge(WATER_Y - 30, 104, "rgba(74,92,124,0.8)", 4.1);

  // Pine shoreline
  ctx.fillStyle = "#2e4a4a";
  ctx.fillRect(0, WATER_Y - 26, SCENE_W, 26);
  const pineRng = mulberry32(777);
  for (let x = 6; x < SCENE_W; x += 13 + pineRng() * 16) {
    const ph = 34 + pineRng() * 52;
    const pw = ph * 0.34;
    ctx.fillStyle = pineRng() < 0.5 ? "#23403e" : "#2c4f47";
    for (let tier = 0; tier < 3; tier++) {
      const ty = WATER_Y - 20 - (ph / 3) * tier;
      const tw = pw * (1 - tier * 0.24);
      ctx.beginPath();
      ctx.moveTo(x - tw / 2, ty);
      ctx.lineTo(x, ty - ph / 2.4);
      ctx.lineTo(x + tw / 2, ty);
      ctx.closePath();
      ctx.fill();
    }
  }
}

function drawLake() {
  const dayT = 1 - S.dayLeft / DAY_SECONDS;
  const water = ctx.createLinearGradient(0, WATER_Y, 0, H);
  water.addColorStop(0, "#e8a56f");
  water.addColorStop(0.12, "#7fa8b8");
  water.addColorStop(0.45, "#3d7186");
  water.addColorStop(1, "#1d4258");
  ctx.fillStyle = water;
  ctx.fillRect(0, WATER_Y, SCENE_W, H - WATER_Y);

  // Sun glitter path
  const sunX = lerp(150, SCENE_W - 150, dayT);
  const glitter = mulberry32(4242);
  for (let i = 0; i < 90; i++) {
    const gy = WATER_Y + 8 + glitter() * (H - WATER_Y - 30);
    const spread = 26 + (gy - WATER_Y) * 0.55;
    const gx = sunX + (glitter() - 0.5) * 2 * spread;
    const len = 8 + glitter() * 30 * ((gy - WATER_Y) / (H - WATER_Y) + 0.3);
    const twinkle = 0.25 + 0.55 * Math.abs(Math.sin(S.t * 1.8 + i * 1.31));
    ctx.fillStyle = "rgba(255,224,170," + (twinkle * 0.7).toFixed(3) + ")";
    ctx.fillRect(gx - len / 2, gy, len, 2.2);
  }
  // Gentle wave strokes
  ctx.strokeStyle = "rgba(230,244,248,0.28)";
  ctx.lineWidth = 1.6;
  const waveRng = mulberry32(99);
  for (let i = 0; i < 34; i++) {
    const wx = waveRng() * SCENE_W;
    const wy = WATER_Y + 16 + waveRng() * (H - WATER_Y - 40);
    const wl = 18 + waveRng() * 44;
    const off = Math.sin(S.t * 1.3 + i * 2.1) * 5;
    ctx.beginPath();
    ctx.moveTo(wx + off, wy);
    ctx.quadraticCurveTo(wx + off + wl / 2, wy - 3, wx + off + wl, wy);
    ctx.stroke();
  }
  // Reeds at the edges
  for (const baseX of [18, 44, SCENE_W - 30, SCENE_W - 58]) {
    for (let i = 0; i < 6; i++) {
      const rx = baseX + i * 7 - 16;
      const rh = 58 + ((i * 37) % 44);
      const sway = Math.sin(S.t * 1.2 + i + baseX) * 4;
      ctx.strokeStyle = i % 2 ? "#3d6b52" : "#2f5a44";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(rx, H - 6);
      ctx.quadraticCurveTo(rx + sway * 0.4, H - rh * 0.6, rx + sway, H - rh);
      ctx.stroke();
      ctx.fillStyle = "#6b4a2f";
      ctx.fillRect(rx + sway - 2.5, H - rh - 16, 5, 18);
    }
  }
  // Fish shadows under the surface
  for (const f of S.shadows) {
    drawFish(f.x, f.y, f.size, "#000", "#000", f.dir < 0, true, f.phase);
  }
  // Ripples + splash droplets
  for (const r of S.ripples) {
    ctx.beginPath();
    ctx.ellipse(r.x, r.y, r.r, r.r * 0.26, 0, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(240,250,252," + Math.max(0, r.a).toFixed(3) + ")";
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  ctx.fillStyle = "rgba(235,248,252,0.9)";
  for (const p of S.splashes) {
    ctx.beginPath();
    ctx.arc(p.x, p.y, 2.4, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawDockAndFisher() {
  // Dock planks
  ctx.fillStyle = "#6e4a2f";
  ctx.fillRect(0, 496, 318, 16);
  ctx.fillStyle = "#7d5636";
  for (let x = 4; x < 314; x += 42) ctx.fillRect(x, 496, 38, 5);
  ctx.fillStyle = "#553a24";
  ctx.fillRect(36, 512, 14, 92);
  ctx.fillRect(268, 512, 14, 92);
  ctx.fillRect(150, 512, 12, 70);
  // Bucket + spare rod rest
  ctx.fillStyle = "#8c4a3a";
  ctx.beginPath();
  ctx.moveTo(150, 462); ctx.lineTo(186, 462); ctx.lineTo(180, 496); ctx.lineTo(156, 496);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = "#5e3125";
  ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(168, 462, 17, Math.PI, 0); ctx.stroke();
  drawFish(168, 458, 34, "#f6b352", "#d97b2f", false, false, S.t * 2);

  // Fisher: seated silhouette with a warm coat and a wide hat
  const fx = 238, fy = 496;
  const bob = Math.sin(S.t * 1.6) * 1.6;
  ctx.strokeStyle = "#2c3550";
  ctx.lineWidth = 13;
  ctx.lineCap = "round";
  ctx.beginPath(); ctx.moveTo(fx - 6, fy - 34); ctx.lineTo(fx + 26, fy - 16); ctx.lineTo(fx + 30, fy + 18); ctx.stroke(); // leg
  ctx.beginPath(); ctx.moveTo(fx - 14, fy - 32); ctx.lineTo(fx + 8, fy - 8); ctx.lineTo(fx + 6, fy + 20); ctx.stroke();
  // Coat
  ctx.beginPath();
  ctx.moveTo(fx - 30, fy - 30);
  ctx.quadraticCurveTo(fx - 34, fy - 92 + bob, fx - 6, fy - 104 + bob);
  ctx.quadraticCurveTo(fx + 22, fy - 100 + bob, fx + 20, fy - 58);
  ctx.quadraticCurveTo(fx + 18, fy - 34, fx + 8, fy - 28);
  ctx.closePath();
  ctx.fillStyle = "#b8573f";
  ctx.fill();
  ctx.fillStyle = "#a04a34";
  ctx.fillRect(fx - 28, fy - 44, 48, 7);
  // Arm to the rod grip
  ctx.strokeStyle = "#b8573f";
  ctx.lineWidth = 11;
  ctx.beginPath();
  ctx.moveTo(fx + 12, fy - 88 + bob);
  ctx.quadraticCurveTo(fx + 34, fy - 70, ROD_BASE.x + 8, ROD_BASE.y - 2);
  ctx.stroke();
  ctx.fillStyle = "#e8b48c";
  ctx.beginPath(); ctx.arc(ROD_BASE.x + 10, ROD_BASE.y - 2, 6.5, 0, Math.PI * 2); ctx.fill();
  // Head + hat
  ctx.beginPath(); ctx.arc(fx - 2, fy - 118 + bob, 15, 0, Math.PI * 2);
  ctx.fillStyle = "#e8b48c"; ctx.fill();
  ctx.beginPath(); ctx.ellipse(fx - 2, fy - 128 + bob, 30, 7, -0.06, 0, Math.PI * 2);
  ctx.fillStyle = "#d9a441"; ctx.fill();
  ctx.beginPath(); ctx.ellipse(fx - 4, fy - 136 + bob, 16, 10, 0, Math.PI, 0);
  ctx.fillStyle = "#c79334"; ctx.fill();
  ctx.fillStyle = "#8c4a3a";
  ctx.fillRect(fx - 20, fy - 136 + bob, 32, 5);

  // Rod: a tapered curve from grip to tip, bending under load
  const tip = rodTip();
  const bend = S.mode === "reel" && S.hooked ? S.hooked.tension * 0.35 : S.charging ? S.power * 0.3 : 6;
  ctx.beginPath();
  ctx.moveTo(ROD_BASE.x - 16, ROD_BASE.y + 14);
  ctx.quadraticCurveTo(
    (ROD_BASE.x + tip.x) / 2, (ROD_BASE.y + tip.y) / 2 - bend,
    tip.x, tip.y + bend * 0.4
  );
  ctx.strokeStyle = "#4a3421";
  ctx.lineWidth = 4.5;
  ctx.stroke();
  ctx.strokeStyle = "#6e4a2f";
  ctx.lineWidth = 2;
  ctx.stroke();
  // Reel spool
  ctx.beginPath(); ctx.arc(ROD_BASE.x + 4, ROD_BASE.y + 12, 8, 0, Math.PI * 2);
  ctx.fillStyle = "#c9a227"; ctx.fill();
  ctx.beginPath(); ctx.arc(ROD_BASE.x + 4, ROD_BASE.y + 12, 3.4, 0, Math.PI * 2);
  ctx.fillStyle = "#5e4a12"; ctx.fill();
  return { x: tip.x, y: tip.y + bend * 0.4 };
}

function drawLineAndBobber(tip) {
  const b = S.bobber;
  if (S.mode === "aim" || S.mode === "title" || S.mode === "shop" || S.mode === "dayend") {
    // Line hangs from the tip with the bobber dangling, ready.
    const hx = tip.x + 14 + Math.sin(S.t * 1.8) * 4;
    const hy = tip.y + 74;
    ctx.beginPath();
    ctx.moveTo(tip.x, tip.y);
    ctx.quadraticCurveTo(tip.x + 20, tip.y + 44, hx, hy);
    ctx.strokeStyle = "rgba(245,248,250,0.85)";
    ctx.lineWidth = 1.6;
    ctx.stroke();
    drawBobber(hx, hy, 0);
    if (S.mode === "aim") {
      // Aim marker on the water
      const ax = S.aim.x;
      ctx.beginPath();
      ctx.ellipse(ax, WATER_Y + 8, 26 + Math.sin(S.t * 3) * 3, 7, 0, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(255,240,200,0.85)";
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 5]);
      ctx.stroke();
      ctx.setLineDash([]);
      if (S.charging) {
        // Power arc preview
        ctx.beginPath();
        ctx.moveTo(tip.x, tip.y);
        const reach = 160 + S.power * 5.4;
        ctx.quadraticCurveTo(tip.x + reach * 0.55, tip.y - 90 - S.power, tip.x + reach, WATER_Y + 6);
        ctx.strokeStyle = "rgba(255,214,140,0.55)";
        ctx.lineWidth = 2.4;
        ctx.setLineDash([3, 8]);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
    return;
  }
  if (S.mode === "catch") return;   // fish is in hand; line rests

  // Line from tip to bobber / hooked fish, sagging with slack
  const target = S.mode === "reel" && S.hooked
    ? { x: S.hooked.x, y: S.hooked.y - 8 }
    : { x: b.x, y: b.y - 6 + b.dip * 5 };
  const taut = S.mode === "reel" ? clamp(S.hooked.tension / 100, 0, 1) : 0.15;
  const sag = lerp(64, 6, taut);
  ctx.beginPath();
  ctx.moveTo(tip.x, tip.y);
  ctx.quadraticCurveTo((tip.x + target.x) / 2, Math.max(tip.y, target.y) + sag - 40, target.x, target.y);
  ctx.strokeStyle = S.mode === "reel" && S.hooked.tension > 78
    ? "rgba(255,120,110,0.95)" : "rgba(245,248,250,0.9)";
  ctx.lineWidth = 1.7;
  ctx.stroke();

  if (S.mode === "flying") {
    drawBobber(b.x, b.y, 0);
  } else if (S.mode === "waiting" || S.mode === "bite") {
    const bobY = WATER_Y + 3 + Math.sin(S.t * 2.6) * 2.2 + b.dip * 6;
    drawBobber(b.x, bobY, b.dip);
    if (S.mode === "bite") {
      // The unmistakable moment
      const pop = 1 + Math.sin(S.t * 14) * 0.12;
      ctx.save();
      ctx.translate(b.x, WATER_Y - 64);
      ctx.scale(pop, pop);
      ctx.beginPath(); ctx.arc(0, 0, 24, 0, Math.PI * 2);
      ctx.fillStyle = "#e4572e"; ctx.fill();
      ctx.lineWidth = 3; ctx.strokeStyle = "#fff3d6"; ctx.stroke();
      text("!", 0, 13, 36, "#fff8ea", "center", "700");
      ctx.restore();
      shadowText("STRIKE!", b.x, WATER_Y - 102, 25, "#ffe9b8", "center", "700");
    }
  } else if (S.mode === "reel" && S.hooked) {
    const h = S.hooked;
    const len = 54 + h.kg * 13;
    drawFish(h.x, h.y, len, h.species.c1, h.species.c2, true, false, S.t * 9);
    if (h.surge > 0.55) shadowText("SURGE!", h.x, h.y - 52, 21, "#ffb3a3", "center", "700");
  }
}

function drawBobber(x, y, dip) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(Math.sin(S.t * 2.6) * 0.14 + dip * 0.2);
  ctx.beginPath(); ctx.arc(0, 0, 9, Math.PI, 0); ctx.fillStyle = "#e4572e"; ctx.fill();
  ctx.beginPath(); ctx.arc(0, 0, 9, 0, Math.PI); ctx.fillStyle = "#f7ead9"; ctx.fill();
  ctx.fillRect(-1.6, -20, 3.2, 12);
  ctx.beginPath(); ctx.arc(0, -21, 3.6, 0, Math.PI * 2);
  ctx.fillStyle = "#f2c879"; ctx.fill();
  ctx.restore();
}

/* ------------------------------------------------------------ HUD/panel */
function clockLabel() {
  const dayT = 1 - S.dayLeft / DAY_SECONDS;
  const mins = Math.round(lerp(5 * 60 + 40, 19 * 60 + 10, dayT));
  const hh = String(Math.floor(mins / 60)).padStart(2, "0");
  const mm = String(mins % 60).padStart(2, "0");
  return hh + ":" + mm;
}

function drawHud() {
  // Top strip over the scene
  ctx.fillStyle = "rgba(16,24,43,0.55)";
  rr(14, 12, SCENE_W - 28, 52, 12); ctx.fill();
  const items = [
    ["DAY", clockLabel()],
    ["CASTS", String(S.casts)],
    ["CAUGHT", String(S.caught)],
    ["ESCAPED", String(S.escaped)],
    ["COINS", String(S.coins)],
    ["LEDGER VALUE", S.earned + " c"],
  ];
  items.forEach(([label, value], i) => {
    const x = 38 + i * 148;
    text(label, x, 33, 11.5, "#b9c8dc", "left", "700", "Verdana, sans-serif");
    text(value, x, 58, 23, "#fff3d6", "left", "700");
  });
  // Day progress bar
  ctx.fillStyle = "rgba(255,243,214,0.25)";
  rr(14, 70, SCENE_W - 28, 5, 3); ctx.fill();
  ctx.fillStyle = "#f2c879";
  rr(14, 70, (SCENE_W - 28) * (1 - S.dayLeft / DAY_SECONDS), 5, 3); ctx.fill();

  if (S.messageT > 0 && S.message && S.mode !== "title") {
    ctx.fillStyle = "rgba(16,24,43,0.62)";
    const w = Math.min(SCENE_W - 120, 30 + S.message.length * 8.6);
    rr((SCENE_W - w) / 2, H - 52, w, 38, 19); ctx.fill();
    text(S.message, SCENE_W / 2, H - 27, 17.5, "#fdf3da", "center", "400");
  }

  if (S.charging) {
    const bx = SCENE_W / 2 - 170, by = H - 108;
    ctx.fillStyle = "rgba(16,24,43,0.65)";
    rr(bx - 12, by - 30, 364, 58, 12); ctx.fill();
    text("CAST POWER", SCENE_W / 2, by - 8, 13, "#b9c8dc", "center", "700", "Verdana, sans-serif");
    ctx.fillStyle = "rgba(255,243,214,0.22)";
    rr(bx, by, 340, 16, 8); ctx.fill();
    const grad = ctx.createLinearGradient(bx, 0, bx + 340, 0);
    grad.addColorStop(0, "#8fd0c5"); grad.addColorStop(0.65, "#f2c879"); grad.addColorStop(1, "#e4572e");
    ctx.fillStyle = grad;
    rr(bx, by, 340 * S.power / 100, 16, 8); ctx.fill();
  }

  if (S.mode === "reel" && S.hooked) {
    const h = S.hooked;
    const bx = SCENE_W / 2 - 200, by = H - 122;
    ctx.fillStyle = "rgba(16,24,43,0.68)";
    rr(bx - 14, by - 34, 428, 86, 12); ctx.fill();
    text("LINE TENSION", bx, by - 12, 13, "#b9c8dc", "left", "700", "Verdana, sans-serif");
    text(S.held ? "REELING…" : "EASED OFF", bx + 400, by - 12, 13, S.held ? "#f2c879" : "#8fd0c5", "right", "700", "Verdana, sans-serif");
    ctx.fillStyle = "rgba(255,243,214,0.22)";
    rr(bx, by, 400, 17, 8); ctx.fill();
    // Sweet zone + danger zone
    ctx.fillStyle = "rgba(143,208,197,0.5)";
    ctx.fillRect(bx + 400 * 0.35, by, 400 * 0.4, 17);
    ctx.fillStyle = "rgba(228,87,46,0.55)";
    ctx.fillRect(bx + 400 * 0.82, by, 400 * 0.18, 17);
    const snapAt = 100 + S.gear.line * 14;
    const frac = clamp(h.tension / snapAt, 0, 1);
    ctx.fillStyle = frac > 0.82 ? "#e4572e" : frac > 0.62 ? "#f2c879" : "#8fd0c5";
    rr(bx, by, 400 * frac, 17, 8); ctx.fill();
    text("FISH TO DOCK", bx, by + 40, 13, "#b9c8dc", "left", "700", "Verdana, sans-serif");
    ctx.fillStyle = "rgba(255,243,214,0.22)";
    rr(bx + 128, by + 27, 272, 13, 7); ctx.fill();
    ctx.fillStyle = "#f6b352";
    rr(bx + 128, by + 27, 272 * (1 - clamp(h.dist, 0, 100) / 100), 13, 7); ctx.fill();
  }
}

function drawPanel() {
  const px = SCENE_W;
  const grad = ctx.createLinearGradient(px, 0, W, 0);
  grad.addColorStop(0, "#f3e5c3");
  grad.addColorStop(1, "#e9d5ab");
  ctx.fillStyle = grad;
  ctx.fillRect(px, 0, W - px, H);
  ctx.fillStyle = "#8a6b3f";
  ctx.fillRect(px, 0, 4, H);
  // Ruled ledger lines
  ctx.strokeStyle = "rgba(138,107,63,0.22)";
  ctx.lineWidth = 1;
  for (let y = 148; y < H - 16; y += 30) {
    ctx.beginPath(); ctx.moveTo(px + 18, y); ctx.lineTo(W - 18, y); ctx.stroke();
  }

  text("CATCH LEDGER", px + 26, 48, 27, "#4a3421", "left", "700");
  text("what the day was worth", px + 26, 72, 15.5, "#8a6b3f", "left", "400");
  ctx.fillStyle = "#8a6b3f";
  ctx.fillRect(px + 26, 84, W - px - 52, 2.5);

  // Totals that a judge can read at a glance
  text("Caught", px + 26, 116, 16, "#6b4f2a", "left", "700");
  text(String(S.caught) + " fish", W - 26, 116, 19, "#4a3421", "right", "700");
  text("Ledger total", px + 26, 142, 16, "#6b4f2a", "left", "700");
  text(S.earned + " coins", W - 26, 142, 19, "#4a3421", "right", "700");

  // Entries, newest first
  let y = 178;
  if (S.log.length === 0) {
    text("No fish yet.", px + 26, y, 16.5, "#8a6b3f", "left", "400");
    text("The first cast writes", px + 26, y + 26, 16.5, "#8a6b3f", "left", "400");
    text("the first line.", px + 26, y + 52, 16.5, "#8a6b3f", "left", "400");
    y += 92;
  } else {
    for (const entry of S.log.slice(0, 7)) {
      drawFish(px + 52, y - 8, 46, entry.c1, entry.c2, false, false, 0);
      text(entry.name, px + 86, y - 12, 16.5, "#4a3421", "left", "700");
      text(entry.rarity + " · " + entry.kg.toFixed(2) + " kg", px + 86, y + 8, 13.5, "#8a6b3f", "left", "400");
      text("+" + entry.value + " c", W - 26, y - 4, 17, "#7a4a1e", "right", "700");
      y += 46;
    }
    if (S.log.length > 7) {
      text("…and " + (S.log.length - 7) + " earlier entries", px + 26, y + 4, 14, "#8a6b3f", "left", "400");
      y += 26;
    }
  }
  if (S.best) {
    y += 6;
    text("Best of the day: " + S.best.name + " — " + S.best.kg.toFixed(2) + " kg",
      px + 26, y, 14.5, "#6b4f2a", "left", "700");
    y += 24;
  }

  // Shop: three upgrades, clickable, keys 1/2/3
  const shopY = H - 218;
  ctx.fillStyle = "#8a6b3f";
  ctx.fillRect(px + 26, shopY - 16, W - px - 52, 2.5);
  text("TACKLE SHOP", px + 26, shopY + 12, 19, "#4a3421", "left", "700");
  text(S.coins + " coins to spend", W - 26, shopY + 12, 15, "#7a4a1e", "right", "700");
  shopButtons.length = 0;
  UPGRADES.forEach((up, i) => {
    const by = shopY + 26 + i * 56;
    const lvl = S.gear[up.key];
    const cost = upgradeCost(up);
    const maxed = lvl >= 5;
    const afford = S.coins >= cost;
    ctx.fillStyle = maxed ? "rgba(138,107,63,0.25)" : afford ? "#fff8ea" : "rgba(255,248,234,0.55)";
    rr(px + 22, by, W - px - 44, 48, 10); ctx.fill();
    ctx.strokeStyle = afford && !maxed ? "#b8573f" : "rgba(138,107,63,0.5)";
    ctx.lineWidth = 1.8;
    rr(px + 22, by, W - px - 44, 48, 10); ctx.stroke();
    text((i + 1) + "  " + up.name + "  Lv " + lvl, px + 36, by + 21, 16.5, "#4a3421", "left", "700");
    text(up.blurb, px + 36, by + 39, 12.5, "#8a6b3f", "left", "400");
    text(maxed ? "MAX" : cost + " c", W - 36, by + 30, 17, maxed ? "#8a6b3f" : afford ? "#b8573f" : "#a08b6d", "right", "700");
    // Level pips
    for (let p = 0; p < 5; p++) {
      ctx.beginPath();
      ctx.arc(px + 196 + p * 15, by + 15, 4.6, 0, Math.PI * 2);
      ctx.fillStyle = p < lvl ? "#b8573f" : "rgba(138,107,63,0.3)";
      ctx.fill();
    }
    shopButtons.push({ x: px + 22, y: by, w: W - px - 44, h: 48, index: i });
  });
  text("B shop · H help · P pause · M mute · R new day", px + 26, H - 14, 12.5, "#8a6b3f", "left", "400", "Verdana, sans-serif");
}

/* -------------------------------------------------------------- overlays */
function dimScene(alpha) {
  ctx.fillStyle = "rgba(13,20,38," + alpha + ")";
  ctx.fillRect(0, 0, SCENE_W, H);
}

function drawTitle() {
  dimScene(0.28);
  shadowText("DAWNCATCH", SCENE_W / 2, 196, 84, "#fff3d6", "center", "700");
  shadowText("L E D G E R", SCENE_W / 2, 258, 44, "#f2c879", "center", "700");
  shadowText("One lake. One day. Every fish written down and priced.",
    SCENE_W / 2, 306, 21, "#fdf3da", "center", "400");
  const lines = [
    "Aim with the mouse — hold to charge the cast, release to throw.",
    "Wait for the bobber to dive, then strike fast.",
    "Hold to reel; ease off when the tension runs red, or the line snaps.",
    "Sell each catch into the ledger and upgrade rod, bait and line.",
  ];
  ctx.fillStyle = "rgba(16,24,43,0.62)";
  rr(SCENE_W / 2 - 330, 336, 660, 158, 16); ctx.fill();
  lines.forEach((line, i) => text(line, SCENE_W / 2, 372 + i * 34, 18.5, "#f3e5c3", "center", "400"));
  const pulse = 0.75 + Math.sin(S.t * 3.2) * 0.25;
  ctx.save();
  ctx.globalAlpha = pulse;
  shadowText("Click or press SPACE to start the day", SCENE_W / 2, 556, 25, "#ffe9b8", "center", "700");
  ctx.restore();
  shadowText("Keyboard + mouse · H for help · the day lasts four minutes",
    SCENE_W / 2, 592, 15.5, "#d8e2ee", "center", "400");
}

function drawCatchCard() {
  const c = S.lastCatch;
  if (!c) return;
  // The fish, held up over the water on the line
  const fx = 560, fy = 296 + Math.sin(S.t * 2.4) * 6;
  const fishLen = 168 + c.kg * 17;
  const tip = rodTip();
  ctx.beginPath();
  ctx.moveTo(tip.x, tip.y);
  ctx.quadraticCurveTo((tip.x + fx) / 2, tip.y + 70, fx + fishLen * 0.44, fy - 4);
  ctx.strokeStyle = "rgba(245,248,250,0.9)";
  ctx.lineWidth = 1.7;
  ctx.stroke();
  drawFish(fx, fy, fishLen, c.c1, c.c2, false, false, S.t * 7);
  shadowText("CAUGHT!", fx, fy - 108, 40, "#ffe9b8", "center", "700");

  ctx.fillStyle = "rgba(16,24,43,0.82)";
  rr(SCENE_W / 2 - 250, 448, 500, 168, 18); ctx.fill();
  ctx.strokeStyle = RARITY_COLOUR[c.rarity] || "#f2c879";
  ctx.lineWidth = 2.5;
  rr(SCENE_W / 2 - 250, 448, 500, 168, 18); ctx.stroke();
  text(c.name, SCENE_W / 2, 496, 36, "#fff3d6", "center", "700");
  text(c.rarity + "  ·  " + c.kg.toFixed(2) + " kg  ·  sold for " + c.value + " coins",
    SCENE_W / 2, 532, 19, RARITY_COLOUR[c.rarity] || "#f2c879", "center", "700");
  text("Catch #" + S.caught + " written in the ledger · day total " + S.earned + " coins",
    SCENE_W / 2, 564, 17, "#d8e2ee", "center", "400");
  text("Click or press SPACE to cast again", SCENE_W / 2, 596, 16, "#b9c8dc", "center", "400");
}

function drawShopOverlay() {
  dimScene(0.45);
  ctx.fillStyle = "#f7ead9";
  rr(120, 92, SCENE_W - 240, 520, 20); ctx.fill();
  ctx.strokeStyle = "#8a6b3f"; ctx.lineWidth = 3;
  rr(120, 92, SCENE_W - 240, 520, 20); ctx.stroke();
  text("The day's ledger & tackle shop", SCENE_W / 2, 148, 32, "#4a3421", "center", "700");
  text(S.caught + " fish caught · " + S.earned + " coins earned · " + S.coins + " coins in hand",
    SCENE_W / 2, 182, 18, "#7a4a1e", "center", "700");
  let y = 228;
  if (S.log.length === 0) {
    text("The page is blank — go and catch something first.", SCENE_W / 2, y + 30, 18, "#8a6b3f", "center", "400");
  }
  for (const entry of S.log.slice(0, 6)) {
    drawFish(196, y - 8, 52, entry.c1, entry.c2, false, false, 0);
    text(entry.name, 238, y - 12, 19, "#4a3421", "left", "700");
    text(entry.rarity + " · " + entry.kg.toFixed(2) + " kg", 238, y + 10, 15, "#8a6b3f", "left", "400");
    text(entry.value + " coins", SCENE_W - 170, y - 2, 19, "#7a4a1e", "right", "700");
    y += 52;
  }
  const sy = 566;
  text("Press 1 / 2 / 3 or click the shop panel to upgrade rod, bait, line.",
    SCENE_W / 2, sy, 16.5, "#6b4f2a", "center", "400");
  text("B or click to go back to the water — the clock is paused in the shop.",
    SCENE_W / 2, sy + 28, 16.5, "#6b4f2a", "center", "400");
}

function drawDayEnd() {
  dimScene(0.5);
  ctx.fillStyle = "#f7ead9";
  rr(140, 108, SCENE_W - 280, 470, 20); ctx.fill();
  ctx.strokeStyle = "#8a6b3f"; ctx.lineWidth = 3;
  rr(140, 108, SCENE_W - 280, 470, 20); ctx.stroke();
  text("Dusk. The ledger closes.", SCENE_W / 2, 176, 36, "#4a3421", "center", "700");
  const rows = [
    ["Fish caught", String(S.caught)],
    ["Casts made", String(S.casts)],
    ["Fish that escaped", String(S.escaped)],
    ["Day's earnings", S.earned + " coins"],
    ["Best catch", S.best ? S.best.name + " · " + S.best.kg.toFixed(2) + " kg" : "—"],
    ["Gear reached", "Rod " + S.gear.rod + " · Bait " + S.gear.bait + " · Line " + S.gear.line],
  ];
  rows.forEach(([label, value], i) => {
    const y = 236 + i * 46;
    text(label, 220, y, 20, "#6b4f2a", "left", "400");
    text(value, SCENE_W - 220, y, 21, "#4a3421", "right", "700");
  });
  const verdict = S.earned >= 900 ? "A legendary day — the lake owes you a story."
    : S.earned >= 450 ? "A fine day's fishing. The ledger smiles."
    : S.earned >= 180 ? "A modest day, honestly earned."
    : "The fish kept their secrets today.";
  text(verdict, SCENE_W / 2, 536, 19, "#7a4a1e", "center", "700");
  text("Click or press SPACE for a new dawn", SCENE_W / 2, 566, 16.5, "#8a6b3f", "center", "400");
}

function drawHelp() {
  dimScene(0.55);
  ctx.fillStyle = "rgba(16,24,43,0.92)";
  rr(150, 110, SCENE_W - 300, 470, 18); ctx.fill();
  text("How to fish", SCENE_W / 2, 168, 32, "#fff3d6", "center", "700");
  const rows = [
    ["Mouse / arrows", "aim the cast"],
    ["Hold mouse or SPACE", "charge cast power, release to throw"],
    ["SPACE / click on the dive", "strike and hook the fish"],
    ["Hold / release while reeling", "work the tension — red means snap"],
    ["1 · 2 · 3 or click shop", "upgrade rod, bait, line"],
    ["B", "ledger & shop (clock pauses)"],
    ["P / Esc · M · R", "pause · mute · restart the day"],
  ];
  rows.forEach(([a, b], i) => {
    const y = 220 + i * 44;
    text(a, 210, y, 18.5, "#f2c879", "left", "700");
    text(b, SCENE_W - 210, y, 18.5, "#f3e5c3", "right", "400");
  });
  text("Rarer fish fight harder and pay better. Better bait calls them in.",
    SCENE_W / 2, 552, 16.5, "#b9c8dc", "center", "400");
}

/* ------------------------------------------------------------------ draw */
function draw() {
  ctx.clearRect(0, 0, W, H);
  drawSky();
  drawLake();
  const tip = drawDockAndFisher();
  drawLineAndBobber(tip);
  if (S.mode === "catch") drawCatchCard();
  drawHud();
  drawPanel();
  if (S.mode === "title") drawTitle();
  if (S.mode === "shop") drawShopOverlay();
  if (S.mode === "dayend") drawDayEnd();
  if (S.help) drawHelp();
  if (S.paused && S.mode !== "title") {
    dimScene(0.45);
    shadowText("PAUSED", SCENE_W / 2, 360, 52, "#fff3d6", "center", "700");
    shadowText("P or Esc to keep fishing", SCENE_W / 2, 402, 19, "#f3e5c3", "center", "400");
  }
}

/* ------------------------------------------------- staged screenshot set */
/* ?shot=title|waiting|reel|catch|ledger freezes a representative scene,
   rendered by exactly the same drawing code as live play, so the entry's
   screenshots show the real game. The clock is pinned for repeatability. */
function stageShot(kind) {
  S.t = 12.4;
  const sample = [
    { name: "Ember Trout", rarity: "Uncommon", kg: 1.84, value: 63, c1: "#f08a5d", c2: "#b83a48" },
    { name: "Sunperch", rarity: "Common", kg: 0.72, value: 10, c1: "#f6b352", c2: "#d97b2f" },
    { name: "Mist Carp", rarity: "Common", kg: 2.31, value: 25, c1: "#b9c4c9", c2: "#71828c" },
  ];
  if (kind === "title") {
    S.mode = "title";
    S.dayLeft = DAY_SECONDS;
    return;
  }
  // A day already in progress for the remaining scenes.
  S.casts = 6;
  S.dayLeft = DAY_SECONDS * 0.68;
  S.gear = { rod: 1, bait: 1, line: 0 };
  S.log = sample.slice(0, 2);
  S.caught = 2;
  S.earned = 73;
  S.coins = 73;
  S.best = sample[0];
  S.escaped = 1;

  if (kind === "waiting") {
    S.mode = "waiting";
    S.bobber.x = 688; S.bobber.y = WATER_Y + 4; S.bobber.dip = 0.7;
    addRipple(688, WATER_Y + 6, 52);
    addRipple(688, WATER_Y + 6, 30);
    S.shadows[0].x = 646; S.shadows[0].y = WATER_Y + 58; S.shadows[0].dir = 1; S.shadows[0].size = 64;
    S.shadows[1].x = 760; S.shadows[1].y = WATER_Y + 104; S.shadows[1].dir = -1; S.shadows[1].size = 52;
    S.shadows[2].x = 520; S.shadows[2].y = WATER_Y + 150; S.shadows[2].dir = 1; S.shadows[2].size = 44;
    say("A nibble… not yet. Wait for the dive.", 99);
  } else if (kind === "reel") {
    S.mode = "reel";
    S.bobber.x = 700; S.bobber.y = WATER_Y + 4;
    S.hooked = {
      species: SPECIES[5], kg: 3.12, value: 172,
      dist: 46, tension: 66, surge: 0.4, surgeT: 2,
      x: 566, y: WATER_Y + 22,
    };
    S.held = true;
    addSplash(566, WATER_Y, 16);
    addRipple(566, WATER_Y + 6, 60);
    say("Hooked! Hold to reel, ease off when the line sings red.", 99);
  } else if (kind === "catch") {
    S.log = [sample[2], sample[0], sample[1]];   // newest first, as in play
    S.caught = 3;
    S.earned = 98;
    S.coins = 98;
    S.lastCatch = sample[2];
    S.mode = "catch";
    addSplash(560, WATER_Y - 4, 22);
    S.messageT = 0;
  } else if (kind === "ledger") {
    S.log = [
      { name: "Moon Koi", rarity: "Rare", kg: 2.64, value: 238, c1: "#f7ead9", c2: "#e07a5f" },
      sample[0], sample[2], sample[1],
      { name: "Glass Pike", rarity: "Uncommon", kg: 1.47, value: 56, c1: "#9fd8d2", c2: "#3d7f8c" },
      { name: "Reed Dace", rarity: "Common", kg: 0.41, value: 7, c1: "#a8c686", c2: "#5f8f52" },
    ];
    S.caught = 6;
    S.casts = 9;
    S.earned = 399;
    S.coins = 214;
    S.best = S.log[0];
    S.gear = { rod: 2, bait: 1, line: 1 };
    S.mode = "shop";
    S.dayLeft = DAY_SECONDS * 0.42;
    S.messageT = 0;
  }
}

/* ------------------------------------------------------------------ loop */
let lastStamp = performance.now();
function frame(now) {
  const dt = clamp((now - lastStamp) / 1000, 0, 0.05);
  lastStamp = now;
  if (!SHOT) update(dt);
  draw();
  requestAnimationFrame(frame);
}

if (SHOT) stageShot(SHOT);
draw();
requestAnimationFrame(frame);
