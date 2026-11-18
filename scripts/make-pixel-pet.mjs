#!/usr/bin/env node
// Generates the built-in pixel-art pet pack ("Vine", a little sprout creature).
//
// Zero dependencies: shapes are drawn on a 32x32 logical grid, scaled x10 into
// 320x320 atlas frames and encoded as PNG with node:zlib directly.
//
//   node scripts/make-pixel-pet.mjs            # regenerate public/pets/vine
//   node scripts/make-pixel-pet.mjs --ascii    # print frames as ASCII to verify
//
// Frame size matches the engine's 320 design space 1:1, so the pet stays crisp
// at 100% scale.

import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT_DIR = join(ROOT, "public", "pets", "vine");

const GRID = 32; // logical pixels per frame side
const PX = 10; // logical pixel -> atlas pixel size
const FRAME = GRID * PX; // 320

const PALETTE = {
  O: [47, 62, 51, 255], // outline
  L: [111, 191, 79, 255], // leaf
  D: [78, 150, 64, 255], // leaf shade
  G: [172, 224, 132, 255], // leaf shine
  B: [247, 243, 228, 255], // body cream
  S: [228, 220, 194, 255], // body shade
  E: [53, 50, 44, 255], // eye
  W: [255, 255, 255, 255], // eye shine
  R: [242, 166, 160, 255], // blush
  M: [138, 90, 72, 255], // mouth
  Z: [127, 168, 217, 255], // zzz
  X: [255, 217, 94, 255], // sparkle
};

// ---------------------------------------------------------------------------
// tiny pixel grid
// ---------------------------------------------------------------------------

class Grid {
  constructor() {
    this.cells = new Array(GRID * GRID).fill(".");
  }
  set(x, y, ch) {
    x = Math.round(x);
    y = Math.round(y);
    if (x < 0 || y < 0 || x >= GRID || y >= GRID) return;
    this.cells[y * GRID + x] = ch;
  }
  get(x, y) {
    if (x < 0 || y < 0 || x >= GRID || y >= GRID) return ".";
    return this.cells[y * GRID + x];
  }
  solid(x, y) {
    return this.get(x, y) !== "." && this.get(x, y) !== undefined;
  }
  rows() {
    const out = [];
    for (let y = 0; y < GRID; y++) out.push(this.cells.slice(y * GRID, (y + 1) * GRID).join(""));
    return out;
  }
}

function fillEllipse(g, cx, cy, rx, ry, ch) {
  for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
    const t = (y - cy) / ry;
    if (Math.abs(t) > 1) continue;
    const span = rx * Math.sqrt(1 - t * t);
    if (span < 0.6) continue; // skip sub-pixel slivers at the tips
    for (let x = Math.round(cx - span); x <= Math.round(cx + span); x++) g.set(x, y, ch);
  }
}

/** Teardrop leaf from (bx,by) along `angle` (radians, y-down). Returns its pixels for shading. */
function drawLeaf(g, bx, by, angle, len, width, ch = "L") {
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  const px = -dy;
  const py = dx;
  const slabs = [];
  for (let i = 0; i <= len; i += 0.5) {
    const cxp = bx + dx * i;
    const cyp = by + dy * i;
    const w = width * Math.sin(Math.min(1, i / len) * Math.PI);
    const slab = [];
    for (let j = -w; j <= w; j += 0.5) {
      const x = Math.round(cxp + px * j);
      const y = Math.round(cyp + py * j);
      g.set(x, y, ch);
      slab.push([x, y]);
    }
    slabs.push({ y: cyp, w, slab });
  }
  return slabs;
}

function shadeLeaf(g, slabs) {
  for (const { y, w, slab } of slabs) {
    for (const [x, py2] of slab) {
      if (g.get(x, py2) !== "L") continue;
      if (py2 > y + w * 0.25) g.set(x, py2, "D");
      else if (py2 < y - w * 0.35) g.set(x, py2, "G");
    }
  }
}

function stamp(g, x0, y0, rows) {
  rows.forEach((row, dy) => {
    [...row].forEach((ch, dx) => {
      if (ch !== "." && ch !== " ") g.set(x0 + dx, y0 + dy, ch);
    });
  });
}

/** Outside outline: any empty cell touching a solid cell (4-dir) becomes outline. */
function outlinePass(g) {
  const marks = [];
  for (let y = 0; y < GRID; y++) {
    for (let x = 0; x < GRID; x++) {
      if (g.get(x, y) !== ".") continue;
      if (
        g.get(x - 1, y) !== "." ||
        g.get(x + 1, y) !== "." ||
        g.get(x, y - 1) !== "." ||
        g.get(x, y + 1) !== "."
      ) {
        marks.push([x, y]);
      }
    }
  }
  for (const [x, y] of marks) g.set(x, y, "O");
}

// ---------------------------------------------------------------------------
// the sprout
// ---------------------------------------------------------------------------

const EYE_STYLES = {
  normal: { rows: ["WE", "EE"] },
  half: { rows: ["WE"] },
  closed: { rows: ["EE"], dy: 1 },
  happy: { rows: [".E.", "E.E"] },
};

const MOUTH_STYLES = {
  tiny: ["MM"],
  open: [".M.", "MMM"],
  line: ["MMM"],
  dot: ["M"],
};

/**
 * Draws one frame of the pet.
 * opts: squash, jump, lean, sway, eyes, mouth, brows, blush, feet ("both"|"walk:<f>"|"tuck"),
 *       faceDX, zzz, sparkles
 */
function drawPet(g, opts) {
  const o = {
    squash: 0,
    jump: 0,
    lean: 0,
    sway: 0,
    eyes: "normal",
    mouth: "tiny",
    brows: false,
    blush: true,
    feet: "both",
    faceDX: 0,
    ...opts,
  };
  const oy = -o.jump;
  const squash = o.squash;
  const cx = 15.5 + o.lean;
  const cy = 20 + squash + oy;
  const ry = 7 - squash;
  const rx = 8 + (squash > 0 ? Math.ceil(squash / 2) : 0);
  const topY = cy - ry;

  // leaves + stem
  const stemX = Math.round(cx);
  const stemTop = topY - 3;
  for (let y = Math.round(stemTop); y <= Math.round(topY + 1); y++) {
    g.set(stemX, y, "L");
    g.set(stemX + 1, y, "L");
  }
  const sway = o.sway;
  const left = drawLeaf(g, stemX + 1, stemTop + 1, -2.2 + sway, 7, 3.4);
  const right = drawLeaf(g, stemX, stemTop + 1, -0.95 + sway, 8, 3.8);
  shadeLeaf(g, left);
  shadeLeaf(g, right);

  // body
  fillEllipse(g, cx, cy, rx, ry, "B");
  for (let y = Math.round(cy + ry - 2); y <= Math.round(cy + ry); y++) {
    for (let x = Math.round(cx - rx + 1); x <= Math.round(cx + rx - 1); x++) {
      if (g.get(x, y) === "B") g.set(x, y, "S");
    }
  }
  const rightEdge = Math.round(cx + rx - 1);
  for (let y = Math.round(cy - 1); y <= Math.round(cy + ry - 3); y++) {
    if (g.get(rightEdge, y) === "B") g.set(rightEdge, y, "S");
  }

  // feet
  if (o.feet !== "tuck") {
    const lift = o.feet.startsWith("walk:") ? Number(o.feet.slice(5)) : 0;
    const footY = 28 + oy;
    stamp(g, 11, footY - (lift === 1 ? 1 : 0), ["BBB", "BBB"]);
    stamp(g, 18, footY - (lift === 2 ? 1 : 0), ["BBB", "BBB"]);
  }

  outlinePass(g);

  // face
  const fx = Math.round(cx) + o.faceDX;
  const eyeY = Math.round(cy) - 2;
  const eye = EYE_STYLES[o.eyes] ?? EYE_STYLES.normal;
  stamp(g, fx - 4, eyeY + (eye.dy ?? 0), eye.rows);
  stamp(g, fx + 2, eyeY + (eye.dy ?? 0), eye.rows);
  if (o.brows) {
    stamp(g, fx - 4, eyeY - 2, ["EE"]);
    stamp(g, fx + 3, eyeY - 2, ["EE"]);
  }
  if (o.blush) {
    stamp(g, fx - 6, eyeY + 2, ["RR"]);
    stamp(g, fx + 4, eyeY + 2, ["RR"]);
  }
  stamp(g, fx - Math.floor((MOUTH_STYLES[o.mouth]?.[0]?.length ?? 1) / 2), eyeY + 4, MOUTH_STYLES[o.mouth] ?? MOUTH_STYLES.tiny);

  // accents (drawn raw, no outline)
  if (o.zzz !== undefined) {
    const phase = o.zzz;
    const bigZ = ["ZZZZ", "..Z.", ".Z..", "ZZZZ"];
    const smallZ = ["ZZZ", ".Z.", "ZZZ"];
    const drift = (p) => {
      if (p > 5) return null; // faded out
      return [21 + p * 0.5, 10 - p * 0.8];
    };
    const a = drift(phase);
    const b = drift((phase + 4) % 8);
    if (a) stamp(g, Math.round(a[0]), Math.round(a[1]), bigZ);
    if (b) stamp(g, Math.round(b[0]), Math.round(b[1]), smallZ);
  }
  if (o.sparkles !== undefined) {
    const cross = ["..X..", "..X..", "XXXXX", "..X..", "..X.."];
    const dot = ["X"];
    const glyph = o.sparkles % 2 === 0 ? cross : dot;
    const spots = [
      [2, 6],
      [28, 2],
    ];
    spots.forEach(([sx, sy], i) => {
      if ((o.sparkles + i) % 4 < 3) stamp(g, sx, sy, glyph);
    });
  }
}

// ---------------------------------------------------------------------------
// animations
// ---------------------------------------------------------------------------

const ANIMS = {
  idle: [
    { squash: 0, sway: 0 },
    { squash: 0, sway: 0.12 },
    { squash: 1, sway: 0.2 },
    { squash: 1, sway: 0.24 },
    { squash: 0, sway: 0.16 },
    { squash: 0, sway: 0.04 },
    { squash: 0, sway: -0.08 },
    { squash: 0, sway: -0.04 },
  ],
  blink: [{ eyes: "half" }, { eyes: "closed" }, { eyes: "half" }, { eyes: "normal" }],
  happy: [
    { squash: 2 },
    { jump: 1 },
    { jump: 3, feet: "tuck", eyes: "happy", mouth: "open" },
    { jump: 4, feet: "tuck", eyes: "happy", mouth: "open" },
    { jump: 4, feet: "tuck", eyes: "happy", mouth: "open", sparkles: 0 },
    { jump: 4, feet: "tuck", eyes: "happy", mouth: "open", sparkles: 1 },
    { jump: 4, feet: "tuck", eyes: "happy", mouth: "open", sparkles: 2 },
    { jump: 3, feet: "tuck", eyes: "happy", mouth: "open" },
    { jump: 1, feet: "tuck", eyes: "happy" },
    { squash: 2, eyes: "happy", mouth: "open" },
    { squash: 1, eyes: "happy" },
    {},
  ],
  focus: [
    { brows: true, mouth: "line", lean: 1, faceDX: 1 },
    { brows: true, mouth: "line", lean: 1, faceDX: 1, squash: 1 },
    { brows: true, mouth: "line", lean: 1, faceDX: 1 },
    { brows: true, mouth: "line", lean: 1, faceDX: 1, squash: 1 },
    { brows: true, mouth: "line", lean: 1, faceDX: 1 },
    { brows: true, mouth: "line", lean: 1, faceDX: 1, squash: 1 },
  ],
  sleep: [
    { eyes: "closed", mouth: "dot", squash: 0, zzz: 0 },
    { eyes: "closed", mouth: "dot", squash: 1, zzz: 1 },
    { eyes: "closed", mouth: "dot", squash: 1, zzz: 2 },
    { eyes: "closed", mouth: "dot", squash: 2, zzz: 3 },
    { eyes: "closed", mouth: "dot", squash: 2, zzz: 4 },
    { eyes: "closed", mouth: "dot", squash: 1, zzz: 5 },
    { eyes: "closed", mouth: "dot", squash: 1, zzz: 6 },
    { eyes: "closed", mouth: "dot", squash: 0, zzz: 7 },
  ],
  talk: [
    { mouth: "open", squash: 1 },
    { mouth: "open" },
    { mouth: "tiny", squash: 1 },
    { mouth: "open" },
    { mouth: "open", squash: 1 },
    { mouth: "tiny" },
  ],
  walk: Array.from({ length: 8 }, (_, f) => ({
    feet: f % 2 === 0 ? "walk:1" : "walk:2",
    lean: 1,
    faceDX: 1,
    squash: f % 4 === 1 || f % 4 === 2 ? 1 : 0,
    mouth: "tiny",
  })),
};

const PET_META = {
  idle: { file: "idle.png", frames: 8, fps: 7, loop: false },
  blink: { file: "blink.png", frames: 4, fps: 12, loop: false },
  happy: { file: "happy.png", frames: 12, fps: 14, loop: false },
  focus: { file: "focus.png", frames: 6, fps: 6, loop: true },
  sleep: { file: "sleep.png", frames: 8, fps: 5, loop: true },
  talk: { file: "talk.png", frames: 6, fps: 10, loop: true },
  walk: { file: "walk.png", frames: 8, fps: 10, loop: true },
};

// ---------------------------------------------------------------------------
// PNG encoding (RGBA, filter 0)
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "ascii");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, "ascii"), data])), 8 + data.length);
  return out;
}

function encodePNG(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter: none
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw, { level: 9 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function renderAtlas(animName) {
  const frames = ANIMS[animName];
  const w = FRAME * frames.length; // frames are laid out horizontally
  const atlas = Buffer.alloc(w * FRAME * 4);
  frames.forEach((opts, fi) => {
    const g = new Grid();
    drawPet(g, opts);
    for (let y = 0; y < GRID; y++) {
      for (let x = 0; x < GRID; x++) {
        const ch = g.get(x, y);
        if (ch === ".") continue;
        const rgba = PALETTE[ch];
        if (!rgba) throw new Error(`unknown palette char "${ch}" in ${animName}#${fi}`);
        // atlas pixel (fi*FRAME + x*PX, y*PX)
        const base = (y * PX * w + fi * FRAME + x * PX) * 4;
        for (let dy = 0; dy < PX; dy++) {
          const row = base + dy * w * 4;
          for (let dx = 0; dx < PX * 4; dx++) atlas[row + dx] = rgba[dx % 4];
        }
      }
    }
  });
  return encodePNG(w, FRAME, atlas);
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------

function printAscii(animName, fi) {
  const g = new Grid();
  drawPet(g, ANIMS[animName][fi]);
  console.log(`--- ${animName} #${fi} ---`);
  console.log(g.rows().join("\n"));
}

const asciiMode = process.argv.includes("--ascii");
if (asciiMode) {
  printAscii("idle", 2);
  printAscii("happy", 4);
  printAscii("sleep", 3);
  printAscii("walk", 1);
  printAscii("focus", 0);
  process.exit(0);
}

mkdirSync(OUT_DIR, { recursive: true });
for (const [name, meta] of Object.entries(PET_META)) {
  const png = renderAtlas(name);
  writeFileSync(join(OUT_DIR, meta.file), png);
  console.log(`${meta.file}: ${meta.frames} frames, ${(png.length / 1024).toFixed(1)} KB`);
}

const petJson = {
  schema: 1,
  id: "vine",
  name: "Vine",
  author: "VineTurtleStudio",
  license: "CC-BY-4.0",
  description: "Built-in pixel-art sprout pet generated by scripts/make-pixel-pet.mjs",
  frame: { width: FRAME, height: FRAME },
  anchor: { x: 0.5, y: 1.0 },
  bubble: { x: 0.5, y: 0.06 },
  animations: PET_META,
  states: {
    idle: {
      anims: ["idle", "idle", "idle", "idle", "blink", "idle", "idle", "blink"],
      loop: true,
      priority: 0,
    },
    walk: { anims: ["walk"], loop: true, priority: 5 },
    pat: { anims: ["happy"], next: "idle", priority: 30 },
    celebrate: { anims: ["happy"], next: "idle", priority: 40 },
    focus: { anims: ["focus"], loop: true, priority: 10 },
    sleep: { anims: ["sleep"], loop: true, priority: 20 },
    talk: { anims: ["talk"], loop: true, priority: 15 },
  },
};
writeFileSync(join(OUT_DIR, "pet.json"), JSON.stringify(petJson, null, 2) + "\n");
console.log("pet.json written");
