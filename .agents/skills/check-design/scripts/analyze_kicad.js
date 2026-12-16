#!/usr/bin/env node
// Deterministic pre-fabrication analyzer for raw KiCad (.kicad_sch & .kicad_pcb) S-expression files.
// Supports KiCad 7/8/9 ((net <id> "<name>")) and KiCad 10 ((net "<name>")).
// Usage: node analyze_kicad.js [--pcb board.kicad_pcb] [--sch sheet.kicad_sch]

const fs = require('fs');

function parseArgs(argv) {
  const out = {};
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--pcb' && argv[i + 1]) out.pcb = argv[++i];
    else if (argv[i] === '--sch' && argv[i + 1]) out.sch = argv[++i];
  }
  return out;
}

function parseSexp(src) {
  let i = 0;
  const len = src.length;
  const skip = () => {
    while (i < len && /\s/.test(src[i])) i++;
  };
  function readAtom() {
    skip();
    if (src[i] === '"') {
      i++;
      let out = '';
      while (i < len) {
        if (src[i] === '\\' && i + 1 < len) {
          out += src[i + 1];
          i += 2;
        } else if (src[i] === '"') {
          i++;
          break;
        } else {
          out += src[i++];
        }
      }
      return out;
    }
    const st = i;
    while (i < len && !/[\s()]/.test(src[i])) i++;
    return src.slice(st, i);
  }
  function readExpr() {
    skip();
    if (i >= len) return null;
    if (src[i] === '(') {
      i++;
      const arr = [];
      while (true) {
        skip();
        if (i >= len || src[i] === ')') {
          i++;
          break;
        }
        arr.push(readExpr());
      }
      return arr;
    }
    return readAtom();
  }
  return readExpr();
}

const child = (n, tag) => (Array.isArray(n) ? n.find((c) => Array.isArray(c) && c[0] === tag) : null);
const children = (n, tag) => (Array.isArray(n) ? n.filter((c) => Array.isArray(c) && c[0] === tag) : []);

function xform(lx, ly, cx, cy, rotDeg) {
  const r = (rotDeg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  return [cx + lx * c + ly * s, cy - lx * s + ly * c];
}

// Parse .kicad_sch for lib_symbols pin definitions & component metadata
function parseSchematic(schPath) {
  const ast = parseSexp(fs.readFileSync(schPath, 'utf8'));
  const libPins = {}; // lib_id -> { pinNum -> { name, type } }
  const libSyms = child(ast, 'lib_symbols');
  if (libSyms) {
    for (const sym of children(libSyms, 'symbol')) {
      const libId = sym[1];
      const map = (libPins[libId] = {});
      const collectPins = (node) => {
        for (const p of children(node, 'pin')) {
          const pType = p[1];
          const pName = child(p, 'name');
          const pNum = child(p, 'number');
          if (pNum) {
            map[pNum[1]] = {
              name: pName ? pName[1] : '',
              type: pType || '',
            };
          }
        }
        for (const sub of children(node, 'symbol')) collectPins(sub);
      };
      collectPins(sym);
    }
  }

  const comps = {}; // ref -> { ref, libId, value, footprint, props, pins }
  for (const sym of children(ast, 'symbol')) {
    const libIdNode = child(sym, 'lib_id');
    if (!libIdNode) continue;
    const libId = libIdNode[1];
    const props = {};
    for (const pr of children(sym, 'property')) {
      props[pr[1]] = pr[2];
    }
    const ref = props.Reference || '';
    if (!ref || ref.startsWith('#')) continue;
    comps[ref] = {
      ref,
      libId,
      value: props.Value || '',
      footprint: props.Footprint || '',
      props,
      pins: libPins[libId] || {},
    };
  }
  return { comps, libPins };
}

// Parse .kicad_pcb (both KiCad 7/8/9 and KiCad 10)
function parsePcb(pcbPath) {
  const ast = parseSexp(fs.readFileSync(pcbPath, 'utf8'));
  const verNode = child(ast, 'version');
  const version = verNode ? verNode[1] : 'unknown';

  // Map net IDs to names for KiCad 7/8/9
  const netIdToName = {};
  for (const n of children(ast, 'net')) {
    if (n.length >= 3) netIdToName[n[1]] = n[2];
  }
  const resolveNet = (netNode) => {
    if (!netNode) return '';
    if (netNode.length >= 3) return netNode[2]; // KiCad 7/8/9: (net 5 "+5V")
    const val = netNode[1];
    if (val in netIdToName) return netIdToName[val]; // KiCad 7/8/9 segment: (net 5)
    return val === '0' ? '' : val; // KiCad 10: (net "+5V")
  };

  // Stackup copper thickness
  const stackup = [];
  const setup = child(ast, 'setup');
  const stNode = setup && child(setup, 'stackup');
  if (stNode) {
    for (const l of children(stNode, 'layer')) {
      const t = child(l, 'type');
      const th = child(l, 'thickness');
      if (t && t[1] === 'copper') {
        stackup.push({ layer: l[1], thicknessMm: th ? +th[1] : null });
      }
    }
  }

  // Board outline (Edge.Cuts)
  let minBX = 1e9, maxBX = -1e9, minBY = 1e9, maxBY = -1e9;
  const edgePts = [];
  for (const g of ast) {
    if (!Array.isArray(g)) continue;
    const lay = child(g, 'layer');
    if (!lay || lay[1] !== 'Edge.Cuts') continue;
    for (const tag of ['start', 'end', 'mid', 'center']) {
      const pt = child(g, tag);
      if (pt) {
        const x = +pt[1], y = +pt[2];
        minBX = Math.min(minBX, x); maxBX = Math.max(maxBX, x);
        minBY = Math.min(minBY, y); maxBY = Math.max(maxBY, y);
        edgePts.push([x, y]);
      }
    }
  }

  const footprints = {};
  const pads = [];
  const segs = [];
  const vias = [];
  const zones = [];
  const allNetNames = new Set(Object.values(netIdToName).filter(Boolean));

  for (const n of ast) {
    if (!Array.isArray(n)) continue;
    if (n[0] === 'segment') {
      const st = child(n, 'start'), en = child(n, 'end'), w = child(n, 'width'), l = child(n, 'layer');
      const net = resolveNet(child(n, 'net'));
      if (net) allNetNames.add(net);
      segs.push({ x1: +st[1], y1: +st[2], x2: +en[1], y2: +en[2], w: +w[1], layer: l[1], net });
    } else if (n[0] === 'via') {
      const at = child(n, 'at'), sz = child(n, 'size'), dr = child(n, 'drill'), lays = child(n, 'layers');
      const net = resolveNet(child(n, 'net'));
      if (net) allNetNames.add(net);
      vias.push({ x: +at[1], y: +at[2], size: +sz[1], drill: +dr[1], layers: lays ? lays.slice(1) : [], net });
    } else if (n[0] === 'zone') {
      const netNameNode = child(n, 'net_name');
      const net = netNameNode ? netNameNode[1] : resolveNet(child(n, 'net'));
      const l = child(n, 'layer');
      const cp = child(n, 'connect_pads');
      const clr = cp && child(cp, 'clearance') ? +child(cp, 'clearance')[1] : null;
      const filledPolys = children(n, 'filled_polygon').length;
      if (net) allNetNames.add(net);
      zones.push({ net, layer: l ? l[1] : '', clearance: clr, filledPolys });
    } else if (n[0] === 'footprint') {
      const fpName = n[1];
      const lay = child(n, 'layer');
      const at = child(n, 'at');
      const fx = +at[1], fy = +at[2], frot = at[3] ? +at[3] : 0;
      let ref = '', val = '';
      for (const pr of children(n, 'property')) {
        if (pr[1] === 'Reference') ref = pr[2];
        if (pr[1] === 'Value') val = pr[2];
      }
      if (!ref) {
        for (const ft of children(n, 'fp_text')) {
          if (ft[1] === 'reference') ref = ft[2];
          if (ft[1] === 'value') val = ft[2];
        }
      }
      const fpPads = [];
      let minPX = 1e9, maxPX = -1e9, minPY = 1e9, maxPY = -1e9;
      for (const p of children(n, 'pad')) {
        const pNum = p[1], pType = p[2], pShape = p[3];
        const pat = child(p, 'at'), psz = child(p, 'size'), pdr = child(p, 'drill'), plays = child(p, 'layers');
        const pfn = child(p, 'pinfunction'), pty = child(p, 'pintype');
        const lx = +pat[1], ly = +pat[2], absRot = pat[3] ? +pat[3] : 0;
        const sx = +psz[1], sy = +psz[2];
        const [wx, wy] = xform(lx, ly, fx, fy, frot);
        const layers = plays ? plays.slice(1) : [];
        const onF = layers.includes('*.Cu') || layers.includes('F.Cu') || pType === 'np_thru_hole';
        const onB = layers.includes('*.Cu') || layers.includes('B.Cu') || pType === 'np_thru_hole';
        const rx = (Math.round(absRot) % 180 === 0 ? sx : sy) / 2;
        const ry = (Math.round(absRot) % 180 === 0 ? sy : sx) / 2;
        const net = resolveNet(child(p, 'net'));
        if (net) allNetNames.add(net);
        minPX = Math.min(minPX, wx - rx); maxPX = Math.max(maxPX, wx + rx);
        minPY = Math.min(minPY, wy - ry); maxPY = Math.max(maxPY, wy + ry);
        const padObj = {
          ref, num: pNum, type: pType, shape: pShape,
          x: wx, y: wy, rx, ry,
          drill: pdr ? +pdr[1] : 0,
          net,
          pinFunction: pfn ? pfn[1] : '',
          pinType: pty ? pty[1] : '',
          onF, onB,
        };
        fpPads.push(padObj);
        pads.push(padObj);
      }
      footprints[ref || `${fpName}@${fx},${fy}`] = {
        ref, val, fp: fpName, layer: lay ? lay[1] : 'F.Cu',
        x: fx, y: fy, rot: frot, pads: fpPads,
        bbox: fpPads.length ? [minPX, minPY, maxPX, maxPY] : [fx, fy, fx, fy],
      };
    }
  }

  return {
    version, stackup,
    board: edgePts.length ? { minX: minBX, maxX: maxBX, minY: minBY, maxY: maxBY, w: maxBX - minBX, h: maxBY - minBY } : null,
    footprints, pads, segs, vias, zones, allNetNames: [...allNetNames].sort(),
  };
}

// Geometry helpers
function ptDistToPad(qx, qy, p) {
  const dx = Math.abs(qx - p.x), dy = Math.abs(qy - p.y);
  if (p.shape === 'rect' || p.shape === 'roundrect') return Math.hypot(Math.max(0, dx - p.rx), Math.max(0, dy - p.ry));
  if (p.shape === 'circle' || Math.abs(p.rx - p.ry) < 0.01) return Math.max(0, Math.hypot(dx, dy) - Math.max(p.rx, p.ry));
  const r = Math.min(p.rx, p.ry);
  return Math.max(0, Math.hypot(Math.max(0, dx - Math.max(0, p.rx - r)), Math.max(0, dy - Math.max(0, p.ry - r))) - r);
}
function ptToSegDist(px, py, s) {
  const dx = s.x2 - s.x1, dy = s.y2 - s.y1, l2 = dx * dx + dy * dy;
  const t = l2 > 1e-9 ? Math.max(0, Math.min(1, ((px - s.x1) * dx + (py - s.y1) * dy) / l2)) : 0;
  return Math.hypot(px - (s.x1 + t * dx), py - (s.y1 + t * dy));
}
function segDistToPad(s, p) {
  const dx = s.x2 - s.x1, dy = s.y2 - s.y1, l2 = dx * dx + dy * dy;
  let best = Math.min(ptDistToPad(s.x1, s.y1, p), ptDistToPad(s.x2, s.y2, p));
  if (l2 > 1e-9) {
    const tc = Math.max(0, Math.min(1, ((p.x - s.x1) * dx + (p.y - s.y1) * dy) / l2));
    best = Math.min(best, ptDistToPad(s.x1 + tc * dx, s.y1 + tc * dy, p));
    for (let k = 1; k < 8; k++) best = Math.min(best, ptDistToPad(s.x1 + (k / 8) * dx, s.y1 + (k / 8) * dy, p));
  }
  return best - s.w / 2;
}
function segDistToSeg(a, b) {
  const ccw = (px, py, qx, qy, rx, ry) => (ry - py) * (qx - px) - (qy - py) * (rx - px);
  const d1 = ccw(a.x1, a.y1, a.x2, a.y2, b.x1, b.y1);
  const d2 = ccw(a.x1, a.y1, a.x2, a.y2, b.x2, b.y2);
  const d3 = ccw(b.x1, b.y1, b.x2, b.y2, a.x1, a.y1);
  const d4 = ccw(b.x1, b.y1, b.x2, b.y2, a.x2, a.y2);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return -(a.w + b.w) / 2;
  return Math.min(ptToSegDist(a.x1, a.y1, b), ptToSegDist(a.x2, a.y2, b), ptToSegDist(b.x1, b.y1, a), ptToSegDist(b.x2, b.y2, a)) - (a.w + b.w) / 2;
}

const isGroundNet = (net) => /^(?:\/)?(?:A|D|P)?GND|VSS|V-|0V$/i.test(net);
const isPowerNet = (net) => /^(?:\/)?(?:\+\d|\+V|VCC|VDD|VBUS|VIN|VMID|VBAT|VSYS|V_)/i.test(net);

function main() {
  const args = parseArgs(process.argv);
  if (!args.pcb && !args.sch) {
    console.error('Usage: node analyze_kicad.js [--pcb file.kicad_pcb] [--sch file.kicad_sch]');
    process.exit(1);
  }

  const sch = args.sch ? parseSchematic(args.sch) : null;
  const pcb = args.pcb ? parsePcb(args.pcb) : null;

  console.log('====================================================================');
  console.log('KICAD PRE-FABRICATION STATIC ANALYSIS REPORT');
  console.log('====================================================================');
  if (pcb) {
    console.log(`PCB: ${args.pcb} (format ${pcb.version})`);
    if (pcb.board) console.log(`Board Edge.Cuts: ${pcb.board.w.toFixed(2)} x ${pcb.board.h.toFixed(2)} mm (x:[${pcb.board.minX.toFixed(2)}, ${pcb.board.maxX.toFixed(2)}], y:[${pcb.board.minY.toFixed(2)}, ${pcb.board.maxY.toFixed(2)}])`);
    console.log(`Copper Stackup: ${pcb.stackup.length ? pcb.stackup.map((s) => `${s.layer}=${s.thicknessMm}mm`).join(', ') : 'Not specified (assume 0.035 mm / 1 oz Cu)'}`);
    console.log(`Totals: ${Object.keys(pcb.footprints).length} footprints, ${pcb.pads.length} pads, ${pcb.segs.length} segments, ${pcb.vias.length} vias, ${pcb.zones.length} zones`);
  }
  if (sch) {
    console.log(`SCH: ${args.sch} (${Object.keys(sch.comps).length} components)`);
  }

  if (!pcb) return;

  // Helper: get schematic pin info for pad
  const pinInfo = (ref, num, pad) => {
    const sc = sch && sch.comps[ref];
    const sp = sc && sc.pins[num];
    return {
      name: (sp && sp.name) || pad.pinFunction || '',
      type: (sp && sp.type) || pad.pinType || '',
    };
  };

  // --- 1. POWER & GROUND ARCHITECTURE ---
  console.log('\n--- 1. POWER & GROUND RAILS ---');
  const pwrNets = pcb.allNetNames.filter((n) => isPowerNet(n) || isGroundNet(n));
  console.log('  Detected rails:', pwrNets.join(', ') || '(none)');
  for (const z of pcb.zones) {
    console.log(`  Zone [${z.net}] on ${z.layer}: clearance=${z.clearance}mm, filled_polygons=${z.filledPolys}`);
  }

  // IC Power & Decoupling Distance Check
  console.log('\n--- 1B. IC POWER PINS & DECOUPLING CAPACITOR DISTANCES ---');
  const capFps = Object.values(pcb.footprints).filter((f) => /^C\d/i.test(f.ref));
  const icFps = Object.values(pcb.footprints).filter((f) => /^(U|IC)\d/i.test(f.ref));
  for (const ic of icFps) {
    const val = (sch && sch.comps[ic.ref] ? sch.comps[ic.ref].value : ic.val) || '';
    const pwrPads = ic.pads.filter((p) => {
      const pi = pinInfo(ic.ref, p.num, p);
      return isPowerNet(p.net) || /VCC|VDD|V\+|VIN|5V|3V3|AVCC|DVCC/i.test(pi.name);
    });
    if (!pwrPads.length) continue;
    console.log(`  ${ic.ref} (${val.slice(0, 50)}) [${ic.fp}]:`);
    for (const pp of pwrPads) {
      const pi = pinInfo(ic.ref, pp.num, pp);
      // Find nearest cap connected to same power net AND a ground net
      let best = null;
      for (const cf of capFps) {
        const hasPwr = cf.pads.find((cp) => cp.net === pp.net);
        const hasGnd = cf.pads.find((cp) => isGroundNet(cp.net));
        if (hasPwr && hasGnd) {
          const d = Math.hypot(hasPwr.x - pp.x, hasPwr.y - pp.y);
          if (!best || d < best.d) best = { ref: cf.ref, val: (sch && sch.comps[cf.ref] ? sch.comps[cf.ref].value : cf.val), d };
        }
      }
      const flag = !best ? ' [NO BYPASS CAP ON NET]' : best.d > 10 ? ' [FAR >10mm]' : best.d > 5 ? ' [CHECK >5mm]' : '';
      console.log(`    Pad ${pp.num} (${pi.name || '?'}) -> [${pp.net || 'UNCONNECTED'}] | nearest cap: ${best ? `${best.ref} (${best.val}) @ ${best.d.toFixed(1)}mm` : 'NONE'}${flag}`);
    }
  }

  // Floating Control Pins
  console.log('\n--- 1C. CONTROL / ENABLE / RESET PIN CHECK ---');
  const ctrlRe = /^(EN|ENABLE|RESET|RST|NRST|BOOT\d?|PG|PGOOD|SHDN|CE|OE|WP|STBY|E\/S|SLEEP|MCLR)$/i;
  let ctrlHits = 0;
  for (const fp of Object.values(pcb.footprints)) {
    for (const p of fp.pads) {
      const pi = pinInfo(fp.ref, p.num, p);
      const cleanName = pi.name.replace(/_\d+$/, '').replace(/^~/, '');
      if (ctrlRe.test(cleanName)) {
        const floating = !p.net || p.net.startsWith('unconnected-(');
        if (floating) {
          ctrlHits++;
          console.log(`  ${fp.ref}.${p.num} (${pi.name}, type=${pi.type}) -> FLOATING / UNCONNECTED (${p.net || 'empty'})`);
        }
      }
    }
  }
  if (!ctrlHits) console.log('  (no floating control pins detected)');

  // --- 2. PINOUTS, FOOTPRINTS & PASSIVE RATINGS ---
  console.log('\n--- 2. KEY COMPONENT PINOUTS (Q*, D*, U*, J*, B.Cu connectors) ---');
  for (const fp of Object.values(pcb.footprints)) {
    if (/^(Q|D|U|J)\d/i.test(fp.ref)) {
      const val = (sch && sch.comps[fp.ref] ? sch.comps[fp.ref].value : fp.val) || '';
      const backFlag = fp.layer === 'B.Cu' ? ' [ON B.Cu - CHECK MIRROR!]' : '';
      const pinSummary = fp.pads
        .filter((p) => p.num !== '')
        .slice(0, 12)
        .map((p) => {
          const pi = pinInfo(fp.ref, p.num, p);
          return `${p.num}:${pi.name || '?'}=${p.net || 'NC'}`;
        })
        .join(', ');
      const more = fp.pads.length > 12 ? ` ... (+${fp.pads.length - 12} pads)` : '';
      console.log(`  ${fp.ref.padEnd(5)} [${fp.fp}] (${val.slice(0, 35)})${backFlag}`);
      console.log(`        ${pinSummary}${more}`);
    }
  }

  // Passive voltage/package sanity check
  console.log('\n--- 2B. PASSIVE VOLTAGE RATINGS & SMALL PACKAGES ---');
  for (const cf of capFps) {
    const val = (sch && sch.comps[cf.ref] ? sch.comps[cf.ref].value : cf.val) || '';
    const nets = [...new Set(cf.pads.map((p) => p.net).filter(Boolean))];
    const vm = val.match(/(\d+(?:\.\d+)?)\s*V/i);
    if (vm && nets.some((n) => isPowerNet(n))) {
      console.log(`  ${cf.ref.padEnd(5)} val="${val}" rated=${vm[1]}V nets=[${nets.join(', ')}] fp=${cf.fp}`);
    }
  }

  // --- 3. COMMUNICATION BUSES & CLOCKS ---
  console.log('\n--- 3. BUSES (UART / I2C / USB / CRYSTALS) ---');
  const netPins = {}; // net -> [{ ref, num, name }]
  for (const p of pcb.pads) {
    if (!p.net || p.net.startsWith('unconnected-(')) continue;
    const pi = pinInfo(p.ref, p.num, p);
    (netPins[p.net] = netPins[p.net] || []).push({ ref: p.ref, num: p.num, name: pi.name });
  }

  // UART TX-to-TX / RX-to-RX
  for (const [net, arr] of Object.entries(netPins)) {
    const txs = arr.filter((x) => /(?:^|\/|_)TXD?\d?(?:$|\/|_)/i.test(x.name));
    const rxs = arr.filter((x) => /(?:^|\/|_)RXD?\d?(?:$|\/|_)/i.test(x.name));
    if (txs.length >= 2) console.log(`  [UART CHECK] Multiple TX pins on [${net}]: ${txs.map((x) => `${x.ref}.${x.num}(${x.name})`).join(', ')}`);
    if (rxs.length >= 2) console.log(`  [UART CHECK] Multiple RX pins on [${net}]: ${rxs.map((x) => `${x.ref}.${x.num}(${x.name})`).join(', ')}`);
  }

  // I2C pull-up check (exclude SPI SDATA/SCLK)
  const i2cRe = /(?:^|\/|_)(?:I2C_?|DISP_)?(?:SDA|SCL)\d?(?:$|\/|_)/i;
  for (const [net, arr] of Object.entries(netPins)) {
    const isI2C = i2cRe.test(net) || arr.some((x) => i2cRe.test(x.name));
    if (!isI2C) continue;
    const resistors = arr.filter((x) => /^R\d/i.test(x.ref));
    const pullups = resistors.filter((r) => {
      const rfp = pcb.footprints[r.ref];
      return rfp && rfp.pads.some((rp) => rp.net !== net && isPowerNet(rp.net));
    });
    console.log(`  [I2C] [${net}]: pins=${arr.map((x) => `${x.ref}.${x.num}(${x.name})`).join(', ')} | board pull-ups=${pullups.length ? pullups.map((x) => x.ref).join(',') : 'NONE (verify module onboard pull-ups)'}`);
  }

  // USB-C CC1/CC2 and D+/D-
  const usbDPos = pcb.allNetNames.filter((n) => /(?:^|\/|_)(?:USB_?)?(?:D\+|DP|D_P)(?:$|_)/i.test(n));
  const usbDNeg = pcb.allNetNames.filter((n) => /(?:^|\/|_)(?:USB_?)?(?:D-|DM|DN|D_N)(?:$|_)/i.test(n));
  for (const net of [...usbDPos, ...usbDNeg]) {
    const len = pcb.segs.filter((s) => s.net === net).reduce((a, s) => a + Math.hypot(s.x2 - s.x1, s.y2 - s.y1), 0);
    console.log(`  [USB DIFF] [${net}]: total routed length = ${len.toFixed(2)} mm`);
  }
  for (const [net, arr] of Object.entries(netPins)) {
    if (/(?:^|\/|_)CC[12](?:$|_)/i.test(net) || arr.some((x) => /^CC[12]$/i.test(x.name))) {
      const ccPins = arr.filter((x) => /^CC[12]$/i.test(x.name));
      const gndRes = arr.filter((x) => /^R\d/i.test(x.ref));
      console.log(`  [USB-C CC] [${net}]: pins=${arr.map((x) => `${x.ref}.${x.num}(${x.name})`).join(', ')}${ccPins.length > 1 ? ' [CRITICAL: CC1 & CC2 TIED TOGETHER!]' : ''}${!gndRes.length ? ' [MISSING 5.1k TO GND]' : ''}`);
    }
  }

  // Crystals (Y*/X*)
  const xtals = Object.values(pcb.footprints).filter((f) => /^[YX]\d/i.test(f.ref));
  for (const x of xtals) {
    const [x0, y0, x1, y1] = x.bbox;
    const under = pcb.segs.filter((s) => {
      if (x.pads.some((p) => p.net === s.net) || isGroundNet(s.net)) return false;
      const mx = (s.x1 + s.x2) / 2, my = (s.y1 + s.y2) / 2;
      return mx >= x0 && mx <= x1 && my >= y0 && my <= y1;
    });
    console.log(`  [CRYSTAL] ${x.ref} @ (${x.x.toFixed(1)},${x.y.toFixed(1)}): unrelated traces under crystal = ${under.length ? [...new Set(under.map((s) => `${s.net}(${s.layer})`))].join(', ') : 'none'}`);
  }

  // --- 4. TRACE WIDTHS, VIAS & THERMAL ---
  console.log('\n--- 4. TRACE WIDTHS & VIAS BY NET ---');
  const byNet = {};
  for (const s of pcb.segs) {
    const b = byNet[s.net] || (byNet[s.net] = { minW: 1e9, maxW: 0, len: 0, fLen: 0, bLen: 0, vias: [] });
    const l = Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
    b.minW = Math.min(b.minW, s.w);
    b.maxW = Math.max(b.maxW, s.w);
    b.len += l;
    if (s.layer === 'F.Cu') b.fLen += l; else b.bLen += l;
  }
  for (const v of pcb.vias) {
    const b = byNet[v.net] || (byNet[v.net] = { minW: 0, maxW: 0, len: 0, fLen: 0, bLen: 0, vias: [] });
    b.vias.push(v);
  }
  for (const [net, b] of Object.entries(byNet).sort((a, b) => b[1].maxW - a[1].maxW || a[0].localeCompare(b[0]))) {
    const wStr = b.minW === b.maxW ? `${b.minW.toFixed(2)}mm` : `${b.minW.toFixed(2)}..${b.maxW.toFixed(2)}mm`;
    const flag = (isPowerNet(net) && b.minW <= 0.25) ? ' [NARROW POWER]' : '';
    const vStr = b.vias.length ? ` vias=${b.vias.length}(${[...new Set(b.vias.map((v) => `${v.size}/${v.drill}`))].join(',')})` : '';
    console.log(`  ${net.padEnd(22)} w=${wStr.padEnd(13)} len=${b.len.toFixed(1).padStart(6)}mm (F:${b.fLen.toFixed(0).padStart(3)} B:${b.bLen.toFixed(0).padStart(3)})${vStr}${flag}`);
  }

  // Exposed thermal pads check
  console.log('\n--- 4B. EXPOSED THERMAL PADS & HEATSINK CLEARANCE ---');
  for (const fp of Object.values(pcb.footprints)) {
    for (const p of fp.pads) {
      if (p.type === 'smd' && (/^EP$/i.test(p.num) || (p.rx >= 1.2 && p.ry >= 1.2 && /^U\d/i.test(fp.ref)))) {
        const tv = pcb.vias.filter((v) => Math.abs(v.x - p.x) <= p.rx && Math.abs(v.y - p.y) <= p.ry);
        console.log(`  [THERMAL PAD] ${fp.ref}.${p.num} [${p.net}] (${(p.rx * 2).toFixed(1)}x${(p.ry * 2).toFixed(1)}mm): ${tv.length} thermal vias inside pad`);
      }
    }
    if (/^HS\d/i.test(fp.ref)) {
      const [x0, y0, x1, y1] = fp.bbox;
      const under = [...new Set(pcb.segs.filter((s) => s.layer === 'F.Cu' && !isGroundNet(s.net) &&
        Math.max(s.x1, s.x2) >= x0 && Math.min(s.x1, s.x2) <= x1 && Math.max(s.y1, s.y2) >= y0 && Math.min(s.y1, s.y2) <= y1).map((s) => s.net))];
      console.log(`  [HEATSINK] ${fp.ref} (${fp.fp}): F.Cu non-GND nets in pad bbox = [${under.join(', ') || 'none'}] (verify exact fin geometry)`);
    }
  }

  // --- 5. MECHANICAL & DFM/DFA ---
  console.log('\n--- 5. DFM LIMITS, EDGE CLEARANCES & COPPER CLEARANCES ---');
  const thinTracks = pcb.segs.filter((s) => s.w < 0.127);
  const smallDrills = pcb.vias.filter((v) => v.drill < 0.2);
  const thinAnnular = pcb.vias.filter((v) => (v.size - v.drill) / 2 < 0.1);
  console.log(`  Extreme DFM: tracks<0.127mm=${thinTracks.length}, via_drill<0.2mm=${smallDrills.length}, via_annular<0.1mm=${thinAnnular.length}`);

  if (pcb.board) {
    const b = pcb.board;
    let minTE = 1e9, minPE = 1e9;
    const tightEdges = [];
    for (const s of pcb.segs) {
      const d = Math.min(s.x1 - b.minX, b.maxX - s.x1, s.y1 - b.minY, b.maxY - s.y1, s.x2 - b.minX, b.maxX - s.x2, s.y2 - b.minY, b.maxY - s.y2) - s.w / 2;
      if (d < minTE) minTE = d;
      if (d < 0.5) tightEdges.push(`Track [${s.net}] (${s.layer}) @ ${d.toFixed(3)}mm`);
    }
    for (const p of pcb.pads) {
      if (p.type === 'np_thru_hole') continue;
      const d = Math.min(p.x - p.rx - b.minX, b.maxX - (p.x + p.rx), p.y - p.ry - b.minY, b.maxY - (p.y + p.ry));
      if (d < minPE) minPE = d;
      if (d < 0.5) tightEdges.push(`Pad ${p.ref}.${p.num} [${p.net}] @ ${d.toFixed(3)}mm`);
    }
    console.log(`  Min copper-to-edge: tracks=${minTE.toFixed(3)}mm, pads=${minPE.toFixed(3)}mm`);
    for (const te of tightEdges.slice(0, 10)) console.log(`    [TIGHT EDGE <0.5mm] ${te}`);
  }

  // Tightest track-to-track & track-to-pad clearances
  const tt = [], tp = [];
  for (let i = 0; i < pcb.segs.length; i++) {
    const a = pcb.segs[i];
    for (let j = i + 1; j < pcb.segs.length; j++) {
      const b = pcb.segs[j];
      if (a.layer !== b.layer || a.net === b.net) continue;
      const d = segDistToSeg(a, b);
      if (d < 0.4) tt.push({ d, a, b });
    }
    for (const p of pcb.pads) {
      if (p.net === a.net && p.net !== '') continue;
      if (a.layer === 'F.Cu' && !p.onF) continue;
      if (a.layer === 'B.Cu' && !p.onB) continue;
      const d = segDistToPad(a, p);
      if (d < 0.4) tp.push({ d, s: a, p });
    }
  }
  tt.sort((x, y) => x.d - y.d);
  tp.sort((x, y) => x.d - y.d);
  console.log(`  Tight track-to-track (<0.40mm): ${tt.length}`);
  for (const x of tt.slice(0, 6)) console.log(`    ${x.d.toFixed(3)}mm | ${x.a.layer} [${x.a.net}] <-> [${x.b.net}]`);
  console.log(`  Tight track-to-pad (<0.40mm): ${tp.length}`);
  for (const x of tp.slice(0, 6)) console.log(`    ${x.d.toFixed(3)}mm | ${x.s.layer} [${x.s.net}] <-> ${x.p.ref}.${x.p.num} [${x.p.net || x.p.type}]`);

  // Unconnected non-mechanical pads
  const unconn = [];
  for (const p of pcb.pads) {
    if (p.type === 'np_thru_hole') continue;
    const isUnconn = !p.net || p.net.startsWith('unconnected-(');
    if (!isUnconn) continue;
    const pi = pinInfo(p.ref, p.num, p);
    if (pi.type === 'no_connect') continue;
    unconn.push(`${p.ref}.${p.num} (name="${pi.name}", type="${pi.type}", net="${p.net || 'empty'}")`);
  }
  console.log(`  Unexpected unconnected pads (not marked no_connect in SCH): ${unconn.length}`);
  for (const u of unconn.slice(0, 15)) console.log(`    ${u}`);
}

main();
