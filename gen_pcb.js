// Generates speedbox_layout.kicad_pcb (KiCad 10 format) from speedbox.kicad_sch + official KiCad 10 footprints.
// Run: node gen_pcb.js
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { randomUUID } = require('crypto');

const ROOT_DIR = __dirname;
const KICAD_CLI = 'C:\\Program Files\\KiCad\\10.0\\bin\\kicad-cli.exe';
const KICAD_FP = 'C:\\Program Files\\KiCad\\10.0\\share\\kicad\\footprints';
const OUT_PCB = path.join(ROOT_DIR, 'speedbox_layout.kicad_pcb');
const NET_FILE = path.join(ROOT_DIR, '_tmp_speedbox.net');

// Board dimensions (mm) and origin on A4 sheet
const BW = 140;
const BH = 100;
const OX = 50;
const OY = 50;

const fmt = (n) => Number(n.toFixed(4));

// ---------- 1. Export & parse schematic netlist via kicad-cli ----------
execFileSync(KICAD_CLI, ['sch', 'export', 'netlist', path.join(ROOT_DIR, 'speedbox.kicad_sch'), '--format', 'kicadsexpr', '-o', NET_FILE], { stdio: 'pipe' });
const netSrc = fs.readFileSync(NET_FILE, 'utf8');
fs.unlinkSync(NET_FILE);

// Minimal S-expression parser
function parseSexp(src) {
  let i = 0;
  const len = src.length;
  function skip() { while (i < len && /\s/.test(src[i])) i++; }
  function readAtom() {
    skip();
    if (src[i] === '"') {
      i++;
      let s = '';
      while (i < len) {
        if (src[i] === '\\' && i + 1 < len) { s += src[i + 1]; i += 2; }
        else if (src[i] === '"') { i++; break; }
        else { s += src[i++]; }
      }
      return s;
    }
    let start = i;
    while (i < len && !/[\s()]/.test(src[i])) i++;
    return src.slice(start, i);
  }
  function readExpr() {
    skip();
    if (i >= len) return null;
    if (src[i] === '(') {
      i++;
      const arr = [];
      while (true) {
        skip();
        if (i >= len || src[i] === ')') { i++; break; }
        arr.push(readExpr());
      }
      return arr;
    }
    return readAtom();
  }
  return readExpr();
}

const findChild = (node, tag) => Array.isArray(node) ? node.find((c) => Array.isArray(c) && c[0] === tag) : null;
const findChildren = (node, tag) => Array.isArray(node) ? node.filter((c) => Array.isArray(c) && c[0] === tag) : [];

const netAst = parseSexp(netSrc);
const compsNode = findChild(netAst, 'components');
const netsNode = findChild(netAst, 'nets');

const comps = {}; // ref -> { ref, value, fp, tstamp }
for (const c of findChildren(compsNode, 'comp')) {
  const ref = findChild(c, 'ref')[1];
  const value = findChild(c, 'value')[1];
  const fp = findChild(c, 'footprint')[1];
  const ts = findChild(c, 'tstamps')[1];
  comps[ref] = { ref, value, fp, tstamp: ts };
}

const padNetMap = {}; // "ref:pin" -> netName
const nets = {};      // netName -> [{ ref, pin }]
for (const n of findChildren(netsNode, 'net')) {
  const name = findChild(n, 'name')[1];
  const nodes = findChildren(n, 'node').map((nd) => ({
    ref: findChild(nd, 'ref')[1],
    pin: findChild(nd, 'pin')[1],
  }));
  for (const nd of nodes) padNetMap[`${nd.ref}:${nd.pin}`] = name;
  if (!name.startsWith('unconnected-(') && nodes.length >= 2) {
    nets[name] = nodes;
  }
}

console.log(`Loaded ${Object.keys(comps).length} components and ${Object.keys(nets).length} multi-pin nets from speedbox.kicad_sch`);

// ---------- 2. Placement table (board-local coords: x in [0,140], y in [0,100]) ----------
// Rotations follow KiCad PCBnew CCW convention:
//   x_world = cx + x_local*cos(a) + y_local*sin(a)
//   y_world = cy - x_local*sin(a) + y_local*cos(a)
// Note: Phoenix TB2/TB3 wire entry is on local +Y, so rot=180 points UP (rear edge), rot=0 points DOWN (front edge).
// Note: AAVID HS flat mounting face is at local y=+0.785; U1 sits at (hx-2.54, hy+4.0), U4/U5 sit at (hx-3.81, hy+9.15).
const PLACE = {
  // ---- 4x M3 Mounting Holes (corners) ----
  H1: { x: 5, y: 5, rot: 0, fp: 'MountingHole:MountingHole_3.2mm_M3', val: 'M3', extra: true },
  H2: { x: 135, y: 5, rot: 0, fp: 'MountingHole:MountingHole_3.2mm_M3', val: 'M3', extra: true },
  H3: { x: 5, y: 95, rot: 0, fp: 'MountingHole:MountingHole_3.2mm_M3', val: 'M3', extra: true },
  H4: { x: 135, y: 95, rot: 0, fp: 'MountingHole:MountingHole_3.2mm_M3', val: 'M3', extra: true },

  // ---- SECTION 1: DC INPUT (Top-Left, rear edge) ----
  J1:  { x: 22.0, y: 8.0,  rot: 180 }, // 28V DC in (wire entry rear)
  SW1: { x: 38.0, y: 8.0,  rot: 180 }, // Power switch (wire entry rear)
  F1:  { x: 12.0, y: 19.0, rot: 0   }, // 5x20 T500mA fuse holder
  D1:  { x: 51.0, y: 18.5, rot: 180 }, // SB160 reverse protection (pin2 VSW left, pin1 +VS right)
  C1:  { x: 52.0, y: 8.5,  rot: 0   }, // 470u/50V ★ STAR GND hub
  C2:  { x: 63.5, y: 4.5,  rot: 0   }, // 100n +VS
  C3:  { x: 64.5, y: 11.5, rot: 0   }, // 10u/50V +VS

  // ---- SECTION 2: MID-RAIL REF VMID (Top-Center) ----
  R1:  { x: 73.0, y: 4.2,  rot: 0   }, // 10k 0.1% (+VS -> VMID)
  R2:  { x: 73.0, y: 8.8,  rot: 0   }, // 10k 0.1% (VMID -> GND)
  C4:  { x: 74.0, y: 17.5, rot: 0   }, // 470u/35V VMID
  C5:  { x: 84.5, y: 17.5, rot: 0   }, // 100n VMID

  // ---- SECTION 3: LOGIC SUPPLY +5V (Mid-Left) ----
  HS1: { x: 25.0,  y: 31.0,  rot: 0 }, // AAVID 11 K/W heatsink for U1
  U1:  { x: 22.46, y: 35.35, rot: 0 }, // L78M05CV flush against HS1 (+0.785 web + 0.35mm insulator)
  C6:  { x: 18.0,  y: 44.0,  rot: 0 }, // 10u/50V +5V
  C7:  { x: 27.0,  y: 44.0,  rot: 0 }, // 100n +5V

  // ---- SECTION 4: CONTROL (Bottom-Left, front edge) ----
  U2:   { x: 46.5, y: 55.5, rot: 270 }, // Arduino Nano V3 (USB facing LEFT edge!)
  C8:   { x: 18.0, y: 50.0, rot: 0   }, // 100n Nano +5V bypass
  SW2:  { x: 15.0, y: 93.5, rot: 0   }, // 33/45 push button (front edge)
  R3:   { x: 6.0,  y: 75.5, rot: 0   }, // 10k SW_SEL pull-up
  C9:   { x: 10.0, y: 80.5, rot: 0   }, // 100n SW_SEL debounce
  ENC1: { x: 30.0, y: 93.5, rot: 0   }, // Rotary encoder A/GND/B (front edge)
  R4:   { x: 18.8, y: 75.5, rot: 0   }, // 10k ENC_A pull-up
  C10:  { x: 23.0, y: 80.5, rot: 0   }, // 100n ENC_A debounce
  R5:   { x: 31.6, y: 75.5, rot: 0   }, // 10k ENC_B pull-up
  C11:  { x: 36.0, y: 80.5, rot: 0   }, // 100n ENC_B debounce
  SW3:  { x: 49.0, y: 93.5, rot: 0   }, // Encoder push switch (front edge)
  R6:   { x: 44.4, y: 75.5, rot: 0   }, // 10k ENC_SW pull-up
  C12:  { x: 48.0, y: 80.5, rot: 0   }, // 100n ENC_SW debounce
  J4:   { x: 63.0, y: 94.5, rot: 90  }, // 1x4 2.54mm male header for TM1637 (CLK, DIO, +5V, GND)
  C29:  { x: 64.0, y: 88.5, rot: 0   }, // 100n TM1637 local bypass
  C30:  { x: 65.5, y: 82.0, rot: 0   }, // 10u/50V TM1637 local bulk

  // ---- SECTION 5: SIGNAL GENERATOR (Bottom-Center) ----
  J2:  { x: 59.5, y: 60.0, rot: 0   }, // AD9833 1x7 header (pins 1..7 top-to-bottom, OUT at y=75.24)
  C13: { x: 56.0, y: 54.0, rot: 0   }, // 100n AD9833 +5V
  C14: { x: 47.0, y: 49.5, rot: 0   }, // 10u/50V AD9833 +5V

  // ---- SECTION 6: ANALOG CHAIN (Bottom-Right) ----
  C15: { x: 70.0,  y: 72.0, rot: 0  }, // 2.2u film (DDS_OUT -> SIG_IN)
  R9:  { x: 75.0,  y: 79.0, rot: 0  }, // 100k (SIG_IN -> VMID)
  R10: { x: 75.0,  y: 84.0, rot: 0  }, // 10k (SIG_IN -> SK1)
  R11: { x: 75.0,  y: 89.0, rot: 0  }, // 10k (SK1 -> SK2)
  C17: { x: 90.0,  y: 88.0, rot: 0  }, // 68n film (SK1 -> FILT)
  C16: { x: 90.0,  y: 80.5, rot: 0  }, // 33n film (SK2 -> VMID)
  U3:  { x: 105.0, y: 74.0, rot: 0  }, // OPA2134PA DIP-8
  C18: { x: 117.0, y: 72.0, rot: 0  }, // 100n U3 +VS bypass
  R12: { x: 117.0, y: 78.0, rot: 0  }, // 10k 0.1% (PRE -> GAINX)
  RV1: { x: 127.0, y: 86.5, rot: 0  }, // 50k Bourns 3299W trimmer (open screwdriver access!)
  R13: { x: 105.0, y: 91.5, rot: 0  }, // 10k 0.1% (FB8 -> VMID)
  C19: { x: 118.0, y: 65.0, rot: 0  }, // 2.2u film (PRE -> NA)
  R14: { x: 104.0, y: 65.0, rot: 0  }, // 100k (NA -> VMID)

  // ---- SECTION 7: BTL POWER STAGE (Upper/Mid-Right) ----
  HS2: { x: 72.0,  y: 31.0,  rot: 0 }, // AAVID 11 K/W heatsink for U4
  U4:  { x: 68.19, y: 40.50, rot: 0 }, // OPA547T (A) flush against HS2 (+0.785 web + 0.35mm insulator)
  R15: { x: 54.0,  y: 44.5,  rot: 0 }, // 20k 0.1% (OUT_A -> FB_A)
  R16: { x: 54.0,  y: 49.0,  rot: 0 }, // 3.3k 1% (FB_A -> RG_A)
  R17: { x: 70.0,  y: 47.0,  rot: 0 }, // 15k Rcl (ILIM_A -> GND)
  C20: { x: 84.5,  y: 44.0,  rot: 0 }, // 1n (ES_A -> GND)
  C21: { x: 84.5,  y: 49.5,  rot: 0 }, // 100n U4 +VS
  C22: { x: 93.8,  y: 45.5,  rot: 0 }, // 100u/50V U4 +VS
  C28: { x: 68.0,  y: 59.0,  rot: 0 }, // 10u film WIMA MKS4 31.5x11 (RG_A -> VMID)

  HS3: { x: 116.0,  y: 31.0,  rot: 0 }, // AAVID 11 K/W heatsink for U5
  U5:  { x: 112.19, y: 40.50, rot: 0 }, // OPA547T (B) flush against HS3 (+0.785 web + 0.35mm insulator)
  R18: { x: 102.0,  y: 46.5,  rot: 0 }, // 10k 0.1% (OUT_A -> FB_B)
  R19: { x: 102.0,  y: 51.2,  rot: 0 }, // 10k 0.1% (OUT_B -> FB_B)
  R20: { x: 115.0,  y: 47.0,  rot: 0 }, // 15k Rcl (ILIM_B -> GND)
  C23: { x: 129.0,  y: 46.0,  rot: 0 }, // 1n (ES_B -> GND)
  C24: { x: 129.0,  y: 51.0,  rot: 0 }, // 100n U5 +VS
  C25: { x: 121.0,  y: 56.0,  rot: 0 }, // 100u/50V U5 +VS
  R23: { x: 102.0,  y: 56.2,  rot: 0 }, // 10k (VMID -> VMID_B)

  // ---- SECTION 8: OUTPUT (Top-Right, rear edge) ----
  J3:  { x: 124.0, y: 8.0,  rot: 180 }, // Motor 16V AC out (wire entry rear)
  D4:  { x: 94.0,  y: 3.8,  rot: 0   }, // SB160 OUT_A -> +VS
  D5:  { x: 94.0,  y: 8.6,  rot: 0   }, // SB160 GND -> OUT_A
  D6:  { x: 94.0,  y: 13.4, rot: 0   }, // SB160 OUT_B -> +VS
  D7:  { x: 94.0,  y: 18.2, rot: 0   }, // SB160 GND -> OUT_B
  R21: { x: 109.0, y: 15.8, rot: 0   }, // 10R Zobel A
  C26: { x: 109.0, y: 21.0, rot: 0   }, // 100n Zobel A
  R22: { x: 123.0, y: 15.8, rot: 0   }, // 10R Zobel B
  C27: { x: 123.0, y: 21.0, rot: 0   }, // 100n Zobel B
};

// Verify every schematic component is placed
for (const ref of Object.keys(comps)) {
  if (!PLACE[ref]) throw new Error(`Missing placement for ${ref}`);
}

// ---------- 3. Load & instantiate KiCad 10 .kicad_mod footprints ----------
function loadModText(fp) {
  const [lib, name] = fp.split(':');
  const p = lib === 'Library'
    ? path.join(ROOT_DIR, 'Library.pretty', name + '.kicad_mod')
    : path.join(KICAD_FP, lib + '.pretty', name + '.kicad_mod');
  if (!fs.existsSync(p)) throw new Error('Footprint not found: ' + p);
  return fs.readFileSync(p, 'utf8');
}

// Transform local point by KiCad CCW rotation
function xform(lx, ly, cx, cy, rotDeg) {
  const r = (rotDeg * Math.PI) / 180;
  const c = Math.cos(r), s = Math.sin(r);
  return [cx + lx * c + ly * s, cy - lx * s + ly * c];
}

// Extract top-level S-expression children from a footprint file
function splitChildren(src) {
  const out = [];
  let i = src.indexOf('(') + 1;
  while (i < src.length) {
    while (i < src.length && /\s/.test(src[i])) i++;
    if (src[i] === ')') break;
    if (src[i] === '(') {
      let start = i, depth = 0, inStr = false;
      while (i < src.length) {
        const c = src[i];
        if (inStr) { if (c === '\\') i++; else if (c === '"') inStr = false; }
        else { if (c === '"') inStr = true; else if (c === '(') depth++; else if (c === ')') { depth--; if (depth === 0) { i++; break; } } }
        i++;
      }
      out.push(src.slice(start, i));
    } else if (src[i] === '"') {
      i++;
      while (i < src.length) { if (src[i] === '\\') i += 2; else if (src[i] === '"') { i++; break; } else i++; }
    } else {
      while (i < src.length && !/[\s()]/.test(src[i])) i++;
    }
  }
  return out;
}

// U-shaped courtyard for AAVID 531002B02500G (leaves empty TO-220 channel [-5.6..5.6, 0.5..7.0] open)
const HS_U_CRTYD = [
  [-18, -7], [18, -7], [18, 7], [5.6, 7], [5.6, 0.5], [-5.6, 0.5], [-5.6, 7], [-18, 7], [-18, -7],
];

const fpCache = {};
const instances = []; // { ref, fp, x, y, rot, text, crtydPoly, pads: [{num, x, y, r, net}] }

for (const [ref, pl] of Object.entries(PLACE)) {
  const comp = comps[ref];
  const fp = pl.fp || comp.fp;
  const val = pl.val || comp.value;
  const raw = fpCache[fp] || (fpCache[fp] = loadModText(fp));
  const children = splitChildren(raw);
  const isHS = ref.startsWith('HS');

  const kept = [];
  const pads = [];
  let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
  let hasCrtyd = false;

  for (let ch of children) {
    // Strip footprint-file-only headers
    if (/^\((?:version|generator|generator_version|embedded_fonts)\b/.test(ch)) continue;
    // Replace Reference / Value properties
    if (/^\(property\s+"Reference"/.test(ch)) {
      ch = ch.replace(/\(property\s+"Reference"\s+"[^"]*"/, `(property "Reference" "${ref}"`);
      if (pl.extra) ch = ch.replace('(effects', '(hide yes)\n\t\t(effects');
      // Custom Reference silkscreen placement where default collides with neighbor/heatsink
      if (ref === 'U4' || ref === 'U5') {
        ch = ch.replace(/\(at\s+[-\d.]+\s+[-\d.]+(?:\s+[-\d.]+)?\)/, '(at 3.81 2.5 0)');
      } else if (ref === 'U1') {
        ch = ch.replace(/\(at\s+[-\d.]+\s+[-\d.]+(?:\s+[-\d.]+)?\)/, '(at 2.54 2.5 0)');
      } else if (ref === 'F1') {
        ch = ch.replace(/\(at\s+[-\d.]+\s+[-\d.]+(?:\s+[-\d.]+)?\)/, '(at 26.0 0 0)');
      } else if (ref === 'U2') {
        ch = ch.replace(/\(at\s+[-\d.]+\s+[-\d.]+(?:\s+[-\d.]+)?\)/, '(at 7.62 -5.2 0)');
      }
      // Refresh uuid
      ch = ch.replace(/\(uuid\s+"[^"]+"\)/, `(uuid "${randomUUID()}")`);
      kept.push(ch);
      continue;
    }
    if (/^\(property\s+"Value"/.test(ch)) {
      const safeVal = val.replace(/"/g, '\\"');
      ch = ch.replace(/\(property\s+"Value"\s+"[^"]*"/, `(property "Value" "${safeVal}"`);
      ch = ch.replace(/\(uuid\s+"[^"]+"\)/, `(uuid "${randomUUID()}")`);
      kept.push(ch);
      continue;
    }
    // Skip old F.CrtYd lines on HS so we can emit the true U-shaped courtyard
    if (isHS && ch.includes('"F.CrtYd"')) continue;
    // Skip group on HS (contains stale UUIDs if we regenerate UUIDs)
    if (isHS && /^\(group\b/.test(ch)) continue;

    // Track courtyard bbox for collision check
    if (ch.includes('"F.CrtYd"')) {
      hasCrtyd = true;
      if (ch.startsWith('(fp_circle')) {
        const c = ch.match(/\(center\s+([-\d.]+)\s+([-\d.]+)\)/);
        const e = ch.match(/\(end\s+([-\d.]+)\s+([-\d.]+)\)/);
        if (c && e) {
          const cx = +c[1], cy = +c[2], r = Math.hypot(+e[1] - cx, +e[2] - cy);
          minX = Math.min(minX, cx - r); maxX = Math.max(maxX, cx + r);
          minY = Math.min(minY, cy - r); maxY = Math.max(maxY, cy + r);
        }
      } else {
        for (const cm of ch.matchAll(/\((?:start|end|xy)\s+([-\d.]+)\s+([-\d.]+)\)/g)) {
          const x = +cm[1], y = +cm[2];
          minX = Math.min(minX, x); maxX = Math.max(maxX, x);
          minY = Math.min(minY, y); maxY = Math.max(maxY, y);
        }
      }
    }

    // Inject net into pads, adjust absolute pad angle for rotated footprints, & record world pad geometry
    if (/^\(pad\b/.test(ch)) {
      const m = ch.match(/\(pad\s+"([^"]*)"\s+(\S+)\s+(\S+)\s+\(at\s+([-\d.]+)\s+([-\d.]+)(?:\s+([-\d.]+))?\)\s+\(size\s+([-\d.]+)\s+([-\d.]+)\)/);
      if (m) {
        const pNum = m[1], pType = m[2], pShape = m[3], lx = +m[4], ly = +m[5], lRot = +(m[6] || 0), sx = +m[7], sy = +m[8];
        const absRot = ((lRot + pl.rot) % 360 + 360) % 360;
        if (pl.rot !== 0) {
          ch = ch.replace(
            /\(at\s+[-\d.]+\s+[-\d.]+(?:\s+[-\d.]+)?\)/,
            `(at ${m[4]} ${m[5]}${absRot ? ' ' + absRot : ''})`
          );
        }
        const [wx, wy] = xform(lx, ly, pl.x, pl.y, pl.rot);
        const netName = (!pl.extra && pNum !== '') ? padNetMap[`${ref}:${pNum}`] : null;
        if (netName && pType !== 'np_thru_hole') {
          const safeNet = netName.replace(/"/g, '\\"');
          if (ch.includes('(uuid ')) ch = ch.replace(/(\(uuid\s+"[^"]+"\))/, `(net "${safeNet}")\n\t\t\t$1`);
          else ch = ch.replace(/\)\s*$/, `\n\t\t\t(net "${safeNet}")\n\t\t)`);
        }
        // Refresh pad uuid
        ch = ch.replace(/\(uuid\s+"[^"]+"\)/, `(uuid "${randomUUID()}")`);
        pads.push({
          ref, num: pNum, type: pType, shape: pShape,
          x: wx, y: wy,
          rx: (absRot % 180 === 0 ? sx : sy) / 2,
          ry: (absRot % 180 === 0 ? sy : sx) / 2,
          r: Math.max(sx, sy) / 2,
          net: netName || '',
        });
      }
    } else {
      // Refresh any uuids on graphics
      ch = ch.replace(/\(uuid\s+"[^"]+"\)/g, () => `(uuid "${randomUUID()}")`);
    }

    kept.push(ch);
  }

  // Emit U-shaped courtyard for HS1/HS2/HS3
  let crtydRects = [];
  if (isHS) {
    for (let k = 0; k + 1 < HS_U_CRTYD.length; k++) {
      const [x1, y1] = HS_U_CRTYD[k], [x2, y2] = HS_U_CRTYD[k + 1];
      kept.push(`(fp_line (start ${x1} ${y1}) (end ${x2} ${y2}) (stroke (width 0.05) (type solid)) (layer "F.CrtYd") (uuid "${randomUUID()}"))`);
    }
    // Represent U-shape as 3 rects in local coords for exact collision checking
    const localRects = [
      [-18, -7, -5.6, 7],
      [-5.6, -7, 5.6, 0.5],
      [5.6, -7, 18, 7],
    ];
    crtydRects = localRects.map(([x1, y1, x2, y2]) => {
      const pts = [xform(x1, y1, pl.x, pl.y, pl.rot), xform(x2, y2, pl.x, pl.y, pl.rot), xform(x1, y2, pl.x, pl.y, pl.rot), xform(x2, y1, pl.x, pl.y, pl.rot)];
      return [Math.min(...pts.map(p => p[0])), Math.min(...pts.map(p => p[1])), Math.max(...pts.map(p => p[0])), Math.max(...pts.map(p => p[1]))];
    });
  } else if (hasCrtyd) {
    const pts = [xform(minX, minY, pl.x, pl.y, pl.rot), xform(maxX, maxY, pl.x, pl.y, pl.rot), xform(minX, maxY, pl.x, pl.y, pl.rot), xform(maxX, minY, pl.x, pl.y, pl.rot)];
    crtydRects = [[Math.min(...pts.map(p => p[0])), Math.min(...pts.map(p => p[1])), Math.max(...pts.map(p => p[0])), Math.max(...pts.map(p => p[1]))]];
  }

  // Build footprint S-expression
  const pathLine = comp ? `\n\t\t(path "/${comp.tstamp}")` : '';
  const extraAttr = pl.extra ? `\n\t\t(attr board_only exclude_from_pos_files exclude_from_bom)` : '';
  const fpText = `\t(footprint "${fp}"
\t\t(layer "F.Cu")
\t\t(uuid "${randomUUID()}")
\t\t(at ${fmt(OX + pl.x)} ${fmt(OY + pl.y)}${pl.rot ? ' ' + pl.rot : ''})${pathLine}${extraAttr}
\t\t${kept.filter(c => !c.startsWith('(layer ') && !(pl.extra && c.startsWith('(attr '))).join('\n\t\t')}
\t)`;

  instances.push({ ref, fp, x: pl.x, y: pl.y, rot: pl.rot, text: fpText, crtydRects, pads });
}

// ---------- 4. Check courtyard collisions & board boundaries ----------
function rectsOverlap(a, b, tol = 0.05) {
  return a[0] < b[2] - tol && a[2] > b[0] + tol && a[1] < b[3] - tol && a[3] > b[1] + tol;
}

const collisions = [];
for (let i = 0; i < instances.length; i++) {
  const A = instances[i];
  for (const r of A.crtydRects) {
    if (r[0] < 0.2 || r[1] < 0.2 || r[2] > BW - 0.2 || r[3] > BH - 0.2) {
      collisions.push(`EDGE: ${A.ref} bbox=[${r.map(v => v.toFixed(1)).join(',')}] outside [0..${BW}, 0..${BH}]`);
    }
  }
  for (let j = i + 1; j < instances.length; j++) {
    const B = instances[j];
    for (const ra of A.crtydRects) {
      for (const rb of B.crtydRects) {
        if (rectsOverlap(ra, rb, 0.05)) {
          collisions.push(`OVERLAP: ${A.ref} [${ra.map(v => v.toFixed(1)).join(',')}] <-> ${B.ref} [${rb.map(v => v.toFixed(1)).join(',')}]`);
        }
      }
    }
  }
}

if (collisions.length) {
  console.error('PLACEMENT COLLISIONS FOUND:');
  for (const c of collisions) console.error('  ', c);
  process.exit(1);
}
console.log('Placement check PASSED: 0 courtyard collisions, all 78 footprints inside 140x100 mm board!');

// ---------- 5. 2-Layer Grid A* Autorouter ----------
// Grid = 2.54 / 6 = 0.423333 mm so all THT 2.54mm/1.27mm/5.08mm/10.16mm pads align cleanly!
const G = 2.54 / 6; // 0.4233333 mm
const COLS = Math.floor(BW / G) + 1;
const ROWS = Math.floor(BH / G) + 1;
const CELL_COUNT = COLS * ROWS;

const toGX = (x) => Math.max(2, Math.min(COLS - 3, Math.round(x / G)));
const toGY = (y) => Math.max(2, Math.min(ROWS - 3, Math.round(y / G)));
const fromGX = (gx) => gx * G;
const fromGY = (gy) => gy * G;

// Collect all pads
const allPads = [];
const padsByRefPin = {};
for (const inst of instances) {
  for (const p of inst.pads) {
    allPads.push(p);
    if (p.num !== '') {
      const k = `${p.ref}:${p.num}`;
      (padsByRefPin[k] = padsByRefPin[k] || []).push(p);
    }
  }
}

// Net class rules
const POWER_NETS = new Set(['+VS', '/VJACK', '/VFUSE', '/VSW', '/OUT_A', '/OUT_B']);
const RAIL_NETS = new Set(['+5V', 'VMID', '/VMID_B']);
function netWidth(net) {
  if (POWER_NETS.has(net)) return 1.0;
  if (RAIL_NETS.has(net)) return 0.6;
  return 0.35;
}
const CLEARANCE = 0.28; // mm (KiCad default DRC is 0.20 mm -> generous margin)
const VIA_D = 0.8;
const VIA_DRILL = 0.4;
const EDGE_MARGIN = 1.0;

// Occupied grid per layer: 0 = free, else netId (1..N) or -1 = permanent obstacle (board edge / NPTH)
// We also store track radius on occupied cells for exact clearance checks.
const netNames = Object.keys(nets).filter((n) => n !== 'GND');
const netIdMap = {};
netNames.forEach((n, idx) => { netIdMap[n] = idx + 1; });

// Layer 0 = F.Cu, Layer 1 = B.Cu
// Store obstacle radius (mm * 100) and owner netId per cell per layer
const padBlock = new Int16Array(CELL_COUNT);       // owner netId of pad blocking this cell (-2 = multi/non-net/NPTH, 0 = none)
const padClearR = new Uint16Array(CELL_COUNT);     // min clearance radius needed? Better: dynamically build blocked bitmap per net!

// Fast spatial helper: mark disc/box on a Uint8Array layer grid
function markPadOnGrid(grid, pad, extraClear) {
  const rx = pad.rx + extraClear;
  const ry = pad.ry + extraClear;
  const x0 = Math.max(0, Math.floor((pad.x - rx) / G));
  const x1 = Math.min(COLS - 1, Math.ceil((pad.x + rx) / G));
  const y0 = Math.max(0, Math.floor((pad.y - ry) / G));
  const y1 = Math.min(ROWS - 1, Math.ceil((pad.y + ry) / G));
  for (let gy = y0; gy <= y1; gy++) {
    const dy = Math.abs(gy * G - pad.y);
    for (let gx = x0; gx <= x1; gx++) {
      const dx = Math.abs(gx * G - pad.x);
      // Rounded-rect / circle conservative check
      const ex = Math.max(0, dx - Math.max(0, pad.rx - pad.ry));
      const ey = Math.max(0, dy - Math.max(0, pad.ry - pad.rx));
      const baseR = Math.min(pad.rx, pad.ry);
      if (Math.hypot(ex, ey) <= baseR + extraClear + 0.05) {
        grid[gy * COLS + gx] = 1;
      }
    }
  }
}

// Track store: segments = [{ x1, y1, x2, y2, w, layer, net }], vias = [{ x, y, net }]
let routedSegs = [];
let routedVias = [];

function markSegOnGrid(grid, seg, extraClear) {
  const r = seg.w / 2 + extraClear;
  const x0 = Math.max(0, Math.floor((Math.min(seg.x1, seg.x2) - r) / G));
  const x1 = Math.min(COLS - 1, Math.ceil((Math.max(seg.x1, seg.x2) + r) / G));
  const y0 = Math.max(0, Math.floor((Math.min(seg.y1, seg.y2) - r) / G));
  const y1 = Math.min(ROWS - 1, Math.ceil((Math.max(seg.y1, seg.y2) + r) / G));
  const dx = seg.x2 - seg.x1, dy = seg.y2 - seg.y1;
  const l2 = dx * dx + dy * dy;
  for (let gy = y0; gy <= y1; gy++) {
    const py = gy * G;
    for (let gx = x0; gx <= x1; gx++) {
      const px = gx * G;
      let t = l2 > 1e-9 ? ((px - seg.x1) * dx + (py - seg.y1) * dy) / l2 : 0;
      t = Math.max(0, Math.min(1, t));
      const dist = Math.hypot(px - (seg.x1 + t * dx), py - (seg.y1 + t * dy));
      if (dist <= r + 0.05) grid[gy * COLS + gx] = 1;
    }
  }
}

function markViaOnGrid(grid, via, extraClear) {
  const r = VIA_D / 2 + extraClear;
  const x0 = Math.max(0, Math.floor((via.x - r) / G));
  const x1 = Math.min(COLS - 1, Math.ceil((via.x + r) / G));
  const y0 = Math.max(0, Math.floor((via.y - r) / G));
  const y1 = Math.min(ROWS - 1, Math.ceil((via.y + r) / G));
  for (let gy = y0; gy <= y1; gy++) {
    for (let gx = x0; gx <= x1; gx++) {
      if (Math.hypot(gx * G - via.x, gy * G - via.y) <= r + 0.05) grid[gy * COLS + gx] = 1;
    }
  }
}

// Binary MinHeap for fast A*
class MinHeap {
  constructor() { this.a = []; }
  push(item) {
    const a = this.a; a.push(item);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p][0] <= a[i][0]) break;
      const t = a[p]; a[p] = a[i]; a[i] = t; i = p;
    }
  }
  pop() {
    const a = this.a;
    const top = a[0];
    const last = a.pop();
    if (a.length) {
      a[0] = last;
      let i = 0, n = a.length;
      while (true) {
        let l = (i << 1) + 1, r = l + 1, m = i;
        if (l < n && a[l][0] < a[m][0]) m = l;
        if (r < n && a[r][0] < a[m][0]) m = r;
        if (m === i) break;
        const t = a[m]; a[m] = a[i]; a[i] = t; i = m;
      }
    }
    return top;
  }
  get size() { return this.a.length; }
}

// Build obstacle grids (blk0 for F.Cu, blk1 for B.Cu) and via-block grid for routing `net` with width `w`
function buildBlocked(net, w, segList, viaList) {
  const blk0 = new Uint8Array(CELL_COUNT);
  const blk1 = new Uint8Array(CELL_COUNT);
  const viaBlk = new Uint8Array(CELL_COUNT);
  const marginCells = Math.ceil((EDGE_MARGIN + w / 2) / G);
  for (let gy = 0; gy < ROWS; gy++) {
    for (let gx = 0; gx < COLS; gx++) {
      if (gx < marginCells || gx >= COLS - marginCells || gy < marginCells || gy >= ROWS - marginCells) {
        const idx = gy * COLS + gx;
        blk0[idx] = 1; blk1[idx] = 1; viaBlk[idx] = 1;
      }
    }
  }
  const traceExtra = w / 2 + CLEARANCE;
  const viaExtra = VIA_D / 2 + CLEARANCE;
  // All THT pads block BOTH layers (except pads belonging to this net!)
  for (const p of allPads) {
    if (p.net === net) {
      // Still block vias right on top of own pad (except we route directly to pad center)
      markPadOnGrid(viaBlk, p, VIA_D / 2 + 0.15);
      continue;
    }
    const extra = p.type === 'np_thru_hole' ? (w / 2 + 0.5) : traceExtra;
    markPadOnGrid(blk0, p, extra);
    markPadOnGrid(blk1, p, extra);
    markPadOnGrid(viaBlk, p, p.type === 'np_thru_hole' ? (VIA_D / 2 + 0.5) : viaExtra);
  }
  // Existing segments of OTHER nets
  for (const s of segList) {
    if (s.net === net) continue;
    markSegOnGrid(s.layer === 0 ? blk0 : blk1, s, traceExtra);
    markSegOnGrid(viaBlk, s, viaExtra);
  }
  // Existing vias of OTHER nets
  for (const v of viaList) {
    if (v.net === net) continue;
    markViaOnGrid(blk0, v, traceExtra);
    markViaOnGrid(blk1, v, traceExtra);
    markViaOnGrid(viaBlk, v, viaExtra);
  }
  return { blk0, blk1, viaBlk };
}

// Exact point-to-pad surface distance (matches KiCad rect/roundrect/oval/circle pads)
function ptDistToPad(qx, qy, p) {
  const dx = Math.abs(qx - p.x);
  const dy = Math.abs(qy - p.y);
  if (p.shape === 'rect' || p.shape === 'roundrect') {
    const ox = Math.max(0, dx - p.rx);
    const oy = Math.max(0, dy - p.ry);
    return Math.hypot(ox, oy);
  }
  if (p.shape === 'circle' || Math.abs(p.rx - p.ry) < 0.01) {
    return Math.max(0, Math.hypot(dx, dy) - Math.max(p.rx, p.ry));
  }
  // oval (stadium / capsule)
  const r = Math.min(p.rx, p.ry);
  const ex = Math.max(0, dx - Math.max(0, p.rx - r));
  const ey = Math.max(0, dy - Math.max(0, p.ry - r));
  return Math.max(0, Math.hypot(ex, ey) - r);
}

// Minimum distance from segment (x1,y1)-(x2,y2) to pad p
function segDistToPad(x1, y1, x2, y2, p) {
  const dx = x2 - x1, dy = y2 - y1;
  const l2 = dx * dx + dy * dy;
  let best = Math.min(ptDistToPad(x1, y1, p), ptDistToPad(x2, y2, p));
  if (l2 > 1e-9) {
    const tc = Math.max(0, Math.min(1, ((p.x - x1) * dx + (p.y - y1) * dy) / l2));
    best = Math.min(best, ptDistToPad(x1 + tc * dx, y1 + tc * dy, p));
    if (p.shape === 'rect' || p.shape === 'roundrect') {
      for (const t of [0.25, 0.5, 0.75]) {
        best = Math.min(best, ptDistToPad(x1 + t * dx, y1 + t * dy, p));
      }
    }
  }
  return best;
}

// Exact segment-to-segment distance
function segDistToSeg(ax1, ay1, ax2, ay2, bx1, by1, bx2, by2) {
  // Check intersection first
  const ccw = (px, py, qx, qy, rx, ry) => (ry - py) * (qx - px) - (qy - py) * (rx - px);
  const d1 = ccw(ax1, ay1, ax2, ay2, bx1, by1);
  const d2 = ccw(ax1, ay1, ax2, ay2, bx2, by2);
  const d3 = ccw(bx1, by1, bx2, by2, ax1, ay1);
  const d4 = ccw(bx1, by1, bx2, by2, ax2, ay2);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return 0;
  const ptSeg = (px, py, sx1, sy1, sx2, sy2) => {
    const dx = sx2 - sx1, dy = sy2 - sy1, l2 = dx * dx + dy * dy;
    const t = l2 > 1e-9 ? Math.max(0, Math.min(1, ((px - sx1) * dx + (py - sy1) * dy) / l2)) : 0;
    return Math.hypot(px - (sx1 + t * dx), py - (sy1 + t * dy));
  };
  return Math.min(
    ptSeg(ax1, ay1, bx1, by1, bx2, by2),
    ptSeg(ax2, ay2, bx1, by1, bx2, by2),
    ptSeg(bx1, by1, ax1, ay1, ax2, ay2),
    ptSeg(bx2, by2, ax1, ay1, ax2, ay2)
  );
}

// Spatial bucket index (4 mm buckets) for fast exact pad clearance lookups
const BUCKET = 4.0;
const BCOLS = Math.ceil(BW / BUCKET) + 1;
const BROWS = Math.ceil(BH / BUCKET) + 1;
const padBuckets = Array.from({ length: BCOLS * BROWS }, () => []);
for (const p of allPads) {
  const bx0 = Math.max(0, Math.floor((p.x - p.r - 2.0) / BUCKET));
  const bx1 = Math.min(BCOLS - 1, Math.floor((p.x + p.r + 2.0) / BUCKET));
  const by0 = Math.max(0, Math.floor((p.y - p.r - 2.0) / BUCKET));
  const by1 = Math.min(BROWS - 1, Math.floor((p.y + p.r + 2.0) / BUCKET));
  for (let by = by0; by <= by1; by++) {
    for (let bx = bx0; bx <= bx1; bx++) padBuckets[by * BCOLS + bx].push(p);
  }
}

function segClearOfPads(x1, y1, x2, y2, w, net) {
  const mx = (x1 + x2) * 0.5, my = (y1 + y2) * 0.5;
  const bx = Math.max(0, Math.min(BCOLS - 1, Math.floor(mx / BUCKET)));
  const by = Math.max(0, Math.min(BROWS - 1, Math.floor(my / BUCKET)));
  const bucket = padBuckets[by * BCOLS + bx];
  const minClr = w / 2 + 0.26;
  for (let i = 0; i < bucket.length; i++) {
    const p = bucket[i];
    if (p.net === net) continue;
    const req = p.type === 'np_thru_hole' ? (w / 2 + 0.45) : minClr;
    if (segDistToPad(x1, y1, x2, y2, p) < req) return false;
  }
  return true;
}

function segClearOfTracks(x1, y1, x2, y2, w, layer, net, segList, viaList) {
  const minX = Math.min(x1, x2) - w - 1.5, maxX = Math.max(x1, x2) + w + 1.5;
  const minY = Math.min(y1, y2) - w - 1.5, maxY = Math.max(y1, y2) + w + 1.5;
  for (let i = 0; i < segList.length; i++) {
    const s = segList[i];
    if (s.net === net || s.layer !== layer) continue;
    if (Math.max(s.x1, s.x2) < minX || Math.min(s.x1, s.x2) > maxX || Math.max(s.y1, s.y2) < minY || Math.min(s.y1, s.y2) > maxY) continue;
    if (segDistToSeg(x1, y1, x2, y2, s.x1, s.y1, s.x2, s.y2) < w / 2 + s.w / 2 + 0.25) return false;
  }
  for (let i = 0; i < viaList.length; i++) {
    const v = viaList[i];
    if (v.net === net) continue;
    if (v.x < minX || v.x > maxX || v.y < minY || v.y > maxY) continue;
    const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy;
    const t = l2 > 1e-9 ? Math.max(0, Math.min(1, ((v.x - x1) * dx + (v.y - y1) * dy) / l2)) : 0;
    if (Math.hypot(v.x - (x1 + t * dx), v.y - (y1 + t * dy)) < w / 2 + VIA_D / 2 + 0.25) return false;
  }
  return true;
}

// Find nearest unblocked cell around a pad center whose exact stub is strictly clear of all obstacles
function padAnchor(pad, blk0, blk1, w, net, segList, viaList) {
  const gx0 = toGX(pad.x), gy0 = toGY(pad.y);
  const cands = [];
  for (let dy = -3; dy <= 3; dy++) {
    for (let dx = -3; dx <= 3; dx++) {
      const gx = gx0 + dx, gy = gy0 + dy;
      if (gx < 1 || gx >= COLS - 1 || gy < 1 || gy >= ROWS - 1) continue;
      const wx = fromGX(gx), wy = fromGY(gy);
      cands.push({ gx, gy, d: Math.hypot(wx - pad.x, wy - pad.y), wx, wy });
    }
  }
  cands.sort((a, b) => a.d - b.d);
  for (const c of cands) {
    const idx = c.gy * COLS + c.gx;
    const stubPadsOk = c.d < 0.02 || segClearOfPads(pad.x, pad.y, c.wx, c.wy, w, net);
    if (!stubPadsOk) continue;
    const l0 = !blk0[idx] && (c.d < 0.02 || segClearOfTracks(pad.x, pad.y, c.wx, c.wy, w, 0, net, segList, viaList));
    const l1 = !blk1[idx] && (c.d < 0.02 || segClearOfTracks(pad.x, pad.y, c.wx, c.wy, w, 1, net, segList, viaList));
    if (l0 || l1) return { gx: c.gx, gy: c.gy, layer0Ok: l0, layer1Ok: l1 };
  }
  return { gx: gx0, gy: gy0, layer0Ok: true, layer1Ok: true };
}

// A* between a set of already-connected target cells (or single pad) and a source pad
// Uses 8-directional moves (45°/90°), prefers F.Cu (layer 0) so B.Cu GND pour stays super clean!
const DIRS = [
  [1, 0, 10], [-1, 0, 10], [0, 1, 10], [0, -1, 10],
  [1, 1, 14], [1, -1, 14], [-1, 1, 14], [-1, -1, 14],
];

function routeAStar(srcPad, targetSet, targetPts, blk0, blk1, viaBlk, ownSegCells0, ownSegCells1, w, net, segList, viaList, bCuPenalty = 16) {
  const srcA = padAnchor(srcPad, blk0, blk1, w, net, segList, viaList);
  const totalStates = CELL_COUNT * 2;
  const gScore = new Int32Array(totalStates).fill(0x3fffffff);
  const parent = new Int32Array(totalStates).fill(-1);
  const closed = new Uint8Array(totalStates);
  const heap = new MinHeap();

  // Heuristic: octile distance to nearest target point
  function h(gx, gy) {
    let best = 1e9;
    for (let i = 0; i < targetPts.length; i++) {
      const dx = Math.abs(gx - targetPts[i][0]);
      const dy = Math.abs(gy - targetPts[i][1]);
      const d = 10 * Math.max(dx, dy) + 4 * Math.min(dx, dy);
      if (d < best) best = d;
    }
    return best;
  }

  const startIdx = srcA.gy * COLS + srcA.gx;
  // THT pad connects to BOTH layers, so we can start on either layer 0 or 1!
  if (srcA.layer0Ok) {
    gScore[startIdx] = 0;
    heap.push([h(srcA.gx, srcA.gy), 0, startIdx]);
  }
  if (srcA.layer1Ok) {
    const s1 = CELL_COUNT + startIdx;
    gScore[s1] = 20; // slight preference for starting on F.Cu
    heap.push([20 + h(srcA.gx, srcA.gy), 20, s1]);
  }

  let foundState = -1;
  while (heap.size > 0) {
    const [, curG, state] = heap.pop();
    if (closed[state]) continue;
    closed[state] = 1;
    const layer = state >= CELL_COUNT ? 1 : 0;
    const idx = layer ? state - CELL_COUNT : state;
    if (targetSet.has(state)) { foundState = state; break; }

    const gy = (idx / COLS) | 0;
    const gx = idx - gy * COLS;
    const wx = fromGX(gx), wy = fromGY(gy);
    const blk = layer === 0 ? blk0 : blk1;
    const own = layer === 0 ? ownSegCells0 : ownSegCells1;

    // 8-directional moves on same layer
    for (let d = 0; d < 8; d++) {
      const nx = gx + DIRS[d][0], ny = gy + DIRS[d][1];
      if (nx < 1 || nx >= COLS - 1 || ny < 1 || ny >= ROWS - 1) continue;
      const nidx = ny * COLS + nx;
      const nstate = layer ? CELL_COUNT + nidx : nidx;
      if (closed[nstate]) continue;
      if (blk[nidx] && !targetSet.has(nstate)) continue;
      // For diagonals, avoid squeezing diagonally through two adjacent blocked cells
      if (d >= 4 && blk[gy * COLS + nx] && blk[ny * COLS + gx]) continue;
      // Exact continuous clearance against nearby pads (prevents any diagonal/staggered-pin graze!)
      const nwx = fromGX(nx), nwy = fromGY(ny);
      if (!segClearOfPads(wx, wy, nwx, nwy, w, net)) continue;
      if (d >= 4 && !segClearOfTracks(wx, wy, nwx, nwy, w, layer, net, segList, viaList)) continue;

      let stepCost = DIRS[d][2];
      if (layer === 1) stepCost += bCuPenalty; // keep B.Cu GND plane clean!
      if (own && own.has(nidx)) stepCost = Math.max(1, stepCost >> 2); // encourage T-junctions onto own net
      // Slight bend penalty for cleaner traces
      const pState = parent[state];
      if (pState >= 0) {
        const pLayer = pState >= CELL_COUNT ? 1 : 0;
        if (pLayer === layer) {
          const pIdx = pLayer ? pState - CELL_COUNT : pState;
          const py = (pIdx / COLS) | 0, px = pIdx - py * COLS;
          if ((gx - px) !== DIRS[d][0] || (gy - py) !== DIRS[d][1]) stepCost += 3;
        }
      }

      const ng = curG + stepCost;
      if (ng < gScore[nstate]) {
        gScore[nstate] = ng;
        parent[nstate] = state;
        heap.push([ng + h(nx, ny), ng, nstate]);
      }
    }

    // Layer switch (via) if allowed at (gx, gy)
    if (!viaBlk[idx]) {
      const oLayer = 1 - layer;
      const oBlk = oLayer === 0 ? blk0 : blk1;
      const oState = oLayer ? CELL_COUNT + idx : idx;
      if (!closed[oState] && (!oBlk[idx] || targetSet.has(oState))) {
        const ng = curG + 65; // via cost
        if (ng < gScore[oState]) {
          gScore[oState] = ng;
          parent[oState] = state;
          heap.push([ng + h(gx, gy), ng, oState]);
        }
      }
    }
  }

  if (foundState < 0) return null;

  // Reconstruct path from foundState back to start
  const pathNodes = [];
  let cur = foundState;
  while (cur >= 0) {
    const layer = cur >= CELL_COUNT ? 1 : 0;
    const idx = layer ? cur - CELL_COUNT : cur;
    const gy = (idx / COLS) | 0, gx = idx - gy * COLS;
    pathNodes.push({ gx, gy, layer, idx });
    cur = parent[cur];
  }
  pathNodes.reverse();
  return pathNodes;
}

// Convert grid path into merged collinear segments + vias + exact pad stubs
function pathToGeometry(pathNodes, srcPad, dstPadIfAny, w, net) {
  const segs = [];
  const vias = [];
  if (!pathNodes.length) return { segs, vias };

  // Start stub from exact srcPad center to pathNodes[0]
  const p0 = pathNodes[0];
  const x0 = fromGX(p0.gx), y0 = fromGY(p0.gy);
  if (Math.hypot(srcPad.x - x0, srcPad.y - y0) > 0.02) {
    segs.push({ x1: srcPad.x, y1: srcPad.y, x2: x0, y2: y0, w, layer: p0.layer, net });
  }

  // Merge collinear grid runs per layer
  let runStart = pathNodes[0];
  let prevDir = null;
  for (let i = 1; i < pathNodes.length; i++) {
    const prev = pathNodes[i - 1];
    const curr = pathNodes[i];
    if (curr.layer !== prev.layer) {
      // Flush current run
      if (runStart.gx !== prev.gx || runStart.gy !== prev.gy) {
        segs.push({ x1: fromGX(runStart.gx), y1: fromGY(runStart.gy), x2: fromGX(prev.gx), y2: fromGY(prev.gy), w, layer: prev.layer, net });
      }
      vias.push({ x: fromGX(curr.gx), y: fromGY(curr.gy), net });
      runStart = curr;
      prevDir = null;
      continue;
    }
    const dir = `${curr.gx - prev.gx},${curr.gy - prev.gy}`;
    if (prevDir !== null && dir !== prevDir) {
      segs.push({ x1: fromGX(runStart.gx), y1: fromGY(runStart.gy), x2: fromGX(prev.gx), y2: fromGY(prev.gy), w, layer: prev.layer, net });
      runStart = prev;
    }
    prevDir = dir;
  }
  const last = pathNodes[pathNodes.length - 1];
  if (runStart.gx !== last.gx || runStart.gy !== last.gy) {
    segs.push({ x1: fromGX(runStart.gx), y1: fromGY(runStart.gy), x2: fromGX(last.gx), y2: fromGY(last.gy), w, layer: last.layer, net });
  }

  // End stub to exact dstPad center if we ended at a pad anchor
  if (dstPadIfAny) {
    const xl = fromGX(last.gx), yl = fromGY(last.gy);
    if (Math.hypot(dstPadIfAny.x - xl, dstPadIfAny.y - yl) > 0.02) {
      segs.push({ x1: xl, y1: yl, x2: dstPadIfAny.x, y2: dstPadIfAny.y, w, layer: last.layer, net });
    }
  }
  return { segs, vias };
}

// Route one multi-pin net via Prim MST order + Steiner reuse of own-net grid cells
function routeNet(net, segList, viaList, bCuPenalty = 16) {
  const w = netWidth(net);
  // Collect unique physical pads for this net (handles Fuse 2x pad "1" / 2x pad "2" automatically!)
  const netPads = allPads.filter((p) => p.net === net);
  if (netPads.length < 2) return { ok: true, segs: [], vias: [] };

  const { blk0, blk1, viaBlk } = buildBlocked(net, w, segList, viaList);
  const newSegs = [];
  const newVias = [];
  const ownCells0 = new Set();
  const ownCells1 = new Set();
  const connected = [netPads[0]];
  const remaining = netPads.slice(1);

  const targetSet = new Set();
  const targetPts = [];
  const padAtState = new Map();

  function addPadToTarget(pad) {
    const a = padAnchor(pad, blk0, blk1, w, net, segList, viaList);
    const idx = a.gy * COLS + a.gx;
    if (a.layer0Ok) { targetSet.add(idx); padAtState.set(idx, pad); }
    if (a.layer1Ok) { targetSet.add(CELL_COUNT + idx); padAtState.set(CELL_COUNT + idx, pad); }
    targetPts.push([a.gx, a.gy]);
  }
  addPadToTarget(connected[0]);

  while (remaining.length > 0) {
    // Pick remaining pad closest to any already-connected pad (Prim MST)
    let bestI = 0, bestD = 1e9;
    for (let i = 0; i < remaining.length; i++) {
      for (const cp of connected) {
        const d = Math.hypot(remaining[i].x - cp.x, remaining[i].y - cp.y);
        if (d < bestD) { bestD = d; bestI = i; }
      }
    }
    const srcPad = remaining.splice(bestI, 1)[0];

    // Skip if already virtually on top of a connected pad (e.g., identical coords)
    if (bestD < 0.1) { connected.push(srcPad); continue; }

    const pathNodes = routeAStar(srcPad, targetSet, targetPts, blk0, blk1, viaBlk, ownCells0, ownCells1, w, net, segList, viaList, bCuPenalty);
    if (!pathNodes) return { ok: false, failedPad: `${srcPad.ref}.${srcPad.num}` };

    const endNode = pathNodes[pathNodes.length - 1];
    const endState = endNode.layer ? CELL_COUNT + endNode.idx : endNode.idx;
    const dstPad = padAtState.get(endState) || null;
    const geom = pathToGeometry(pathNodes, srcPad, dstPad, w, net);
    newSegs.push(...geom.segs);
    newVias.push(...geom.vias);

    // Add newly routed cells + pad to targetSet for Steiner branching!
    for (const nd of pathNodes) {
      const st = nd.layer ? CELL_COUNT + nd.idx : nd.idx;
      targetSet.add(st);
      if (nd.layer === 0) ownCells0.add(nd.idx); else ownCells1.add(nd.idx);
      targetPts.push([nd.gx, nd.gy]);
    }
    connected.push(srcPad);
    addPadToTarget(srcPad);
  }

  return { ok: true, segs: newSegs, vias: newVias };
}

// Post-pass: deduplicate segments and split segments cleanly at interior T-junctions/vias so KiCad reports 0 track_dangling
function cleanAndSplitSegs(segs, vias) {
  // 1. Round & deduplicate
  const keyOf = (s) => {
    const a = `${fmt(s.x1)},${fmt(s.y1)}`, b = `${fmt(s.x2)},${fmt(s.y2)}`;
    return `${s.net}|${s.layer}|${a < b ? a + '-' + b : b + '-' + a}`;
  };
  const seen = new Set();
  let list = [];
  for (const s of segs) {
    if (Math.hypot(s.x2 - s.x1, s.y2 - s.y1) < 0.005) continue;
    const k = keyOf(s);
    if (seen.has(k)) continue;
    seen.add(k);
    list.push({ ...s });
  }
  // 2. Collect all junction points per (net, layer)
  const ptsByNetLayer = new Map();
  const addPt = (net, layer, x, y) => {
    const k = `${net}|${layer}`;
    if (!ptsByNetLayer.has(k)) ptsByNetLayer.set(k, []);
    ptsByNetLayer.get(k).push([x, y]);
  };
  for (const s of list) {
    addPt(s.net, s.layer, s.x1, s.y1);
    addPt(s.net, s.layer, s.x2, s.y2);
  }
  for (const v of vias) {
    addPt(v.net, 0, v.x, v.y);
    addPt(v.net, 1, v.x, v.y);
  }
  // 3. Split any segment containing an interior junction point
  const out = [];
  for (const s of list) {
    const pts = ptsByNetLayer.get(`${s.net}|${s.layer}`) || [];
    const dx = s.x2 - s.x1, dy = s.y2 - s.y1;
    const len = Math.hypot(dx, dy);
    const l2 = dx * dx + dy * dy;
    const cuts = [];
    for (const [px, py] of pts) {
      const t = ((px - s.x1) * dx + (py - s.y1) * dy) / l2;
      if (t <= 0.001 || t >= 0.999) continue;
      const d = Math.hypot(px - (s.x1 + t * dx), py - (s.y1 + t * dy));
      if (d < 0.015 && t * len > 0.01 && (1 - t) * len > 0.01) {
        cuts.push({ t, x: px, y: py });
      }
    }
    if (!cuts.length) {
      out.push(s);
    } else {
      cuts.sort((a, b) => a.t - b.t);
      let cx = s.x1, cy = s.y1;
      for (const c of cuts) {
        if (Math.hypot(c.x - cx, c.y - cy) > 0.005) {
          out.push({ ...s, x1: cx, y1: cy, x2: c.x, y2: c.y });
          cx = c.x; cy = c.y;
        }
      }
      if (Math.hypot(s.x2 - cx, s.y2 - cy) > 0.005) {
        out.push({ ...s, x1: cx, y1: cy, x2: s.x2, y2: s.y2 });
      }
    }
  }
  return out;
}

// Sort nets: short critical signal/power nets first, big rails (+VS, +5V, VMID) last so they flow around short pins cleanly!
const netOrder = [...netNames].sort((a, b) => {
  const rank = (n) => {
    if (n === '+VS' || n === '+5V' || n === 'VMID') return 3;
    if (POWER_NETS.has(n)) return 0;
    return 1;
  };
  const ra = rank(a), rb = rank(b);
  if (ra !== rb) return ra - rb;
  return (nets[a]?.length || 0) - (nets[b]?.length || 0);
});

let failedNets = [];
for (const net of netOrder) {
  let res = routeNet(net, routedSegs, routedVias, 16);
  if (!res.ok) {
    // Retry with lower B.Cu penalty
    res = routeNet(net, routedSegs, routedVias, 4);
  }
  if (!res.ok) {
    console.warn(`  [WARN] Failed to route ${net} (at ${res.failedPad})`);
    failedNets.push(net);
  } else {
    routedSegs.push(...res.segs);
    routedVias.push(...res.vias);
  }
}

// Rip-up & retry pass if any net failed (put failed nets first!)
if (failedNets.length > 0) {
  console.log(`Retrying with ${failedNets.length} failed net(s) prioritized first...`);
  const retryOrder = [...failedNets, ...netOrder.filter((n) => !failedNets.includes(n))];
  routedSegs = [];
  routedVias = [];
  failedNets = [];
  for (const net of retryOrder) {
    let res = routeNet(net, routedSegs, routedVias, 10);
    if (!res.ok) res = routeNet(net, routedSegs, routedVias, 2);
    if (!res.ok) {
      console.error(`  [FAIL] Still failed to route ${net} (at ${res.failedPad})`);
      failedNets.push(net);
    } else {
      routedSegs.push(...res.segs);
      routedVias.push(...res.vias);
    }
  }
}

routedSegs = cleanAndSplitSegs(routedSegs, routedVias);
console.log(`Routing done: ${routedSegs.length} segments, ${routedVias.length} vias, ${failedNets.length} failed nets`);

// ---------- 6. Emit KiCad 10 speedbox_layout.kicad_pcb ----------
const silkText = (txt, x, y, sz = 1.4, layer = 'F.SilkS', th = 0.2) =>
  `\t(gr_text "${txt}" (at ${fmt(OX + x)} ${fmt(OY + y)} 0) (layer "${layer}") (uuid "${randomUUID()}") (effects (font (size ${sz} ${sz}) (thickness ${th}))))`;

const silkLabels = [
  silkText('SPEED BOX REV 2.1  (28V DC -> 16V AC BTL)', 101.5, 97.4, 1.05),
  silkText('28V IN', 19.5, 1.6, 1.0),
  silkText('PWR SW', 35.5, 1.6, 1.0),
  silkText('MOTOR 16V AC', 121.5, 1.6, 1.0),
  silkText('33/45', 17.5, 85.0, 1.0),
  silkText('ENCODER', 35.0, 85.0, 1.0),
  silkText('RESET', 51.5, 85.0, 1.0),
  silkText('TM1637', 66.8, 91.5, 1.0),
  silkText('CLK DIO 5V GND', 66.8, 98.1, 0.85, 'F.SilkS', 0.16),
  silkText('LEVEL TRIM', 124.5, 92.2, 0.95),
];

const pcbOut = `(kicad_pcb
\t(version 20260206)
\t(generator "pcbnew")
\t(generator_version "10.0")
\t(general
\t\t(thickness 1.6)
\t\t(legacy_teardrops no)
\t)
\t(paper "A4")
\t(title_block
\t\t(title "Speed Box for Pro-Ject RPM 5.1 (28 V DC wall-wart, BTL)")
\t\t(rev "2.1")
\t\t(comment 1 "140 x 100 mm 2-layer THT PCB")
\t)
\t(layers
\t\t(0 "F.Cu" signal)
\t\t(2 "B.Cu" signal)
\t\t(9 "F.Adhes" user "F.Adhesive")
\t\t(11 "B.Adhes" user "B.Adhesive")
\t\t(13 "F.Paste" user)
\t\t(15 "B.Paste" user)
\t\t(5 "F.SilkS" user "F.Silkscreen")
\t\t(7 "B.SilkS" user "B.Silkscreen")
\t\t(1 "F.Mask" user)
\t\t(3 "B.Mask" user)
\t\t(17 "Dwgs.User" user "User.Drawings")
\t\t(19 "Cmts.User" user "User.Comments")
\t\t(21 "Eco1.User" user "User.Eco1")
\t\t(23 "Eco2.User" user "User.Eco2")
\t\t(25 "Edge.Cuts" user)
\t\t(27 "Margin" user)
\t\t(31 "F.CrtYd" user "F.Courtyard")
\t\t(29 "B.CrtYd" user "B.Courtyard")
\t\t(35 "F.Fab" user)
\t\t(33 "B.Fab" user)
\t)
\t(setup
\t\t(pad_to_mask_clearance 0)
\t\t(allow_soldermask_bridges_in_footprints no)
\t\t(tenting (front yes) (back yes))
\t\t(pcbplotparams
\t\t\t(layerselection 0x00000000_00000000_55555555_5755f5ff)
\t\t\t(plot_on_all_layers_selection 0x00000000_00000000_00000000_00000000)
\t\t\t(outputformat 1)
\t\t)
\t)
\t(gr_rect
\t\t(start ${OX} ${OY})
\t\t(end ${OX + BW} ${OY + BH})
\t\t(stroke (width 0.15) (type solid))
\t\t(fill no)
\t\t(layer "Edge.Cuts")
\t\t(uuid "${randomUUID()}")
\t)
${silkLabels.join('\n')}
${instances.map((inst) => inst.text).join('\n')}
${routedSegs.map((s) => `\t(segment (start ${fmt(OX + s.x1)} ${fmt(OY + s.y1)}) (end ${fmt(OX + s.x2)} ${fmt(OY + s.y2)}) (width ${s.w}) (layer "${s.layer === 0 ? 'F.Cu' : 'B.Cu'}") (net "${s.net}") (uuid "${randomUUID()}"))`).join('\n')}
${routedVias.map((v) => `\t(via (at ${fmt(OX + v.x)} ${fmt(OY + v.y)}) (size ${VIA_D}) (drill ${VIA_DRILL}) (layers "F.Cu" "B.Cu") (net "${v.net}") (uuid "${randomUUID()}"))`).join('\n')}
\t(zone
\t\t(net "GND")
\t\t(layer "B.Cu")
\t\t(uuid "${randomUUID()}")
\t\t(hatch edge 0.5)
\t\t(connect_pads (clearance 0.35))
\t\t(min_thickness 0.25)
\t\t(filled_areas_thickness no)
\t\t(fill yes (thermal_gap 0.5) (thermal_bridge_width 0.5) (island_removal_mode 0))
\t\t(polygon
\t\t\t(pts
\t\t\t\t(xy ${OX + 0.5} ${OY + 0.5})
\t\t\t\t(xy ${OX + BW - 0.5} ${OY + 0.5})
\t\t\t\t(xy ${OX + BW - 0.5} ${OY + BH - 0.5})
\t\t\t\t(xy ${OX + 0.5} ${OY + BH - 0.5})
\t\t\t)
\t\t)
\t)
\t(embedded_fonts no)
)
`;

fs.writeFileSync(OUT_PCB, pcbOut);
console.log(`Wrote ${OUT_PCB} (${(pcbOut.length / 1024).toFixed(1)} KB)`);
