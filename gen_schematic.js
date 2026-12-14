// Generates speedbox.kicad_sch (KiCad 8+ format) + BOM csv + net report.
// Run: node gen_schematic.js
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');

const OUT = __dirname;
const ROOT = randomUUID();
const FONT = '(font (size 1.27 1.27))';
const POWER = { 'GND': 'down', '+VS': 'up', '+5V': 'up', 'VMID': 'up' };
const q = (s) => '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
const f = (n) => Number(n.toFixed(3));
const snap = (v) => Math.round(v / 2.54) * 2.54;

// ---------- library symbols ----------
const libs = {}; // name -> {text, pins: {num: {x,y,dir}}, w,h, vertical}

const stroke = '(stroke (width 0.254) (type default))';
const pinTxt = (t, name, num, sz = 1.27) =>
  `(pin ${t.type} line (at ${t.x} ${t.y} ${t.angle}) (length ${t.len})${t.hide ? ' hide' : ''} (name ${q(name)} (effects (font (size ${sz} ${sz})))) (number ${q(num)} (effects (font (size ${sz} ${sz})))))`;

function libHeader(name, ref, opts = {}) {
  return `(symbol ${q('speedbox:' + name)}${opts.hidePins ? ' (pin_numbers hide) (pin_names (offset 0) hide)' : ' (pin_names (offset 0.254))'} (exclude_from_sim no) (in_bom ${opts.power ? 'no' : 'yes'}) (on_board ${opts.power ? 'no' : 'yes'})
  (property "Reference" ${q(ref)} (at 0 0 0) (effects ${FONT}))
  (property "Value" ${q(name)} (at 0 0 0) (effects ${FONT}))
  (property "Footprint" "" (at 0 0 0) (effects ${FONT} (hide yes)))
  (property "Datasheet" "~" (at 0 0 0) (effects ${FONT} (hide yes)))`;
}

// vertical 2-pin passive: pin 1 at top (0,5.08), pin 2 at bottom (0,-5.08)
function passive(name, ref, gfx, plen, names = ['~', '~']) {
  const pins = {
    1: { x: 0, y: 5.08, dir: 'up' },
    2: { x: 0, y: -5.08, dir: 'down' },
  };
  const text = `${libHeader(name, ref, { hidePins: true })}
  (symbol ${q(name + '_0_1')} ${gfx})
  (symbol ${q(name + '_1_1')}
    ${pinTxt({ type: 'passive', x: 0, y: 5.08, angle: 270, len: plen }, names[0], '1')}
    ${pinTxt({ type: 'passive', x: 0, y: -5.08, angle: 90, len: plen }, names[1], '2')}
  ))`;
  libs[name] = { text, pins, w: 25.4, h: 50.8, vertical: true };
}

const rect = (x1, y1, x2, y2, fill = 'none') => `(rectangle (start ${x1} ${y1}) (end ${x2} ${y2}) ${stroke} (fill (type ${fill})))`;
const line = (...p) => `(polyline (pts ${p.map(([x, y]) => `(xy ${x} ${y})`).join(' ')}) ${stroke} (fill (type none)))`;
const poly = (...p) => `(polyline (pts ${p.map(([x, y]) => `(xy ${x} ${y})`).join(' ')}) ${stroke} (fill (type outline)))`;

passive('R', 'R', rect(-1.016, -2.54, 1.016, 2.54), 2.54);
passive('FUSE', 'F', rect(-1.016, -2.54, 1.016, 2.54) + ' ' + line([0, 2.54], [0, -2.54]), 2.54);
passive('L', 'L', rect(-1.016, -2.54, 1.016, 2.54, 'background'), 2.54);
passive('C', 'C', line([-2.032, 0.762], [2.032, 0.762]) + ' ' + line([-2.032, -0.762], [2.032, -0.762]), 4.318);
passive('CP', 'C', line([-2.032, 0.762], [2.032, 0.762]) + ' ' + line([-2.032, -0.762], [2.032, -0.762]) + ' ' + line([-1.6, 2.0], [-0.6, 2.0]) + ' ' + line([-1.1, 1.5], [-1.1, 2.5]), 4.318, ['+', '-']);
const diodeBody = poly([-1.27, -1.27], [1.27, -1.27], [0, 1.27], [-1.27, -1.27]) + ' ' + line([-1.27, 1.27], [1.27, 1.27]);
passive('D', 'D', diodeBody, 3.81, ['K', 'A']);
passive('DZ', 'D', diodeBody + ' ' + line([-1.27, 1.27], [-1.27, 1.9]) + ' ' + line([1.27, 1.27], [1.27, 0.64]), 3.81, ['K', 'A']);
passive('LED', 'D', diodeBody + ' ' + line([1.5, 0.2], [2.6, 1.3]) + ' ' + line([1.5, -0.8], [2.6, 0.3]), 3.81, ['K', 'A']);
passive('SW', 'S', line([0, 2.54], [0, 1.27]) + ' ' + line([0, -2.54], [0, -1.27]) + ' ' + line([0, 1.27], [1.5, -1.0]), 2.54);

// generic rectangle IC. spec.left/right/bottom: [{n,nm,t}], t: 'nc' => no_connect
function ic(name, ref, spec) {
  const L = spec.left || [], Rr = spec.right || [], B = spec.bottom || [];
  const n = Math.max(L.length, Rr.length, 1);
  const maxL = Math.max(0, ...L.filter(Boolean).map((p) => p.nm.length)), maxR = Math.max(0, ...Rr.filter(Boolean).map((p) => p.nm.length));
  let hw = Math.max(5.08, Math.ceil(((maxL + maxR) * 1.0 + 3) / 2 / 2.54) * 2.54);
  if (B.length) hw = Math.max(hw, 5.08);
  const hh = 2.54 * Math.ceil((n + 1) / 2);
  const pins = {};
  let body = '';
  const typ = (p) => (p.t === 'nc' ? 'no_connect' : 'passive');
  L.forEach((p, i) => {
    if (!p) return;
    const y = f(hh - 2.54 - 2.54 * i), x = f(-hw - 2.54);
    pins[p.n] = { x, y, dir: 'left' };
    body += '\n    ' + pinTxt({ type: typ(p), x, y, angle: 0, len: 2.54 }, p.nm, p.n, 1.016);
  });
  Rr.forEach((p, i) => {
    if (!p) return;
    const y = f(hh - 2.54 - 2.54 * i), x = f(hw + 2.54);
    pins[p.n] = { x, y, dir: 'right' };
    body += '\n    ' + pinTxt({ type: typ(p), x, y, angle: 180, len: 2.54 }, p.nm, p.n, 1.016);
  });
  B.forEach((p, i) => {
    const x = f(-2.54 * (B.length - 1) + 5.08 * i), y = f(-hh - 2.54);
    pins[p.n] = { x, y, dir: 'down' };
    body += '\n    ' + pinTxt({ type: typ(p), x, y, angle: 90, len: 2.54 }, p.nm, p.n, 1.016);
  });
  const text = `${libHeader(name, ref)}
  (symbol ${q(name + '_0_1')} ${rect(-hw, -hh, hw, hh, 'background')})
  (symbol ${q(name + '_1_1')}${body}
  ))`;
  libs[name] = { text, pins, w: 2 * (hw + 2.54 + 5.08 + 30), h: 2 * hh + 12, vertical: false, hh, hw };
}

const P = (n, nm, t) => ({ n: String(n), nm, t });

ic('OPA2134', 'U', { left: [P(3, '+INA'), P(2, '-INA'), P(5, '+INB'), P(6, '-INB'), P(4, 'V-')], right: [P(1, 'OUTA'), null, P(7, 'OUTB'), null, P(8, 'V+')] });
// Pinout per TI SBOS056F: 1 VIN+, 2 VIN-, 3 ILIM, 4 V-, 5 V+, 6 VO, 7 E/S (tab = V-)
ic('OPA547', 'U', { left: [P(2, '-IN'), P(1, '+IN'), P(7, 'E/S'), P(3, 'ILIM')], right: [P(6, 'OUT'), null, P(5, 'V+'), P(4, 'V-')] });
ic('L78M05', 'U', { left: [P(1, 'IN')], right: [P(3, 'OUT')], bottom: [P(2, 'GND')] });
ic('ADMOD', 'J', { left: [P(1, 'VCC'), P(2, 'DGND'), null, P(3, 'SDATA'), P(4, 'SCLK'), P(5, 'FSYNC'), null, P(6, 'AGND')], right: [P(7, 'OUT')] });
ic('ISP', 'J', { left: [P(1, 'MISO'), P(3, 'SCK'), P(5, 'RESET')], right: [P(2, 'VCC'), P(4, 'MOSI'), P(6, 'GND')] });
ic('JACK', 'J', { right: [P(1, '+'), P(2, '-')], left: [] });
ic('CONN2', 'J', { left: [P(1, 'A'), P(2, 'B')], right: [] });
ic('CONN4', 'J', { left: [P(1, 'CLK'), P(2, 'DIO'), null, null, P(3, 'VCC'), P(4, 'GND')], right: [] });
ic('POT', 'RV', { left: [P(1, '1')], right: [P(3, '3')], bottom: [P(2, 'W')] });
// pin numbers match the pad names of Rotary_Encoder:RotaryEncoder_Alps_EC11E-Switch_Vertical_H20mm
ic('ENC', 'ENC', { left: [P('S1', 'S1'), P('S2', 'S2'), P('MP', 'MP')], right: [P('A', 'A'), P('C', 'C'), P('B', 'B')] });
ic('HS', 'HS', { bottom: [P(1, 'GND')] });
// Arduino Nano V3 30-pin socket pinout (matches KiCad footprint Module:Arduino_Nano)
const nanoL = [[1, 'D1/TX'], [2, 'D0/RX'], [3, 'RESET'], [4, 'GND'], [5, 'D2'], [6, 'D3'], [7, 'D4'], [8, 'D5'], [9, 'D6'], [10, 'D7'], [11, 'D8'], [12, 'D9'], [13, 'D10/SS'], [14, 'D11/MOSI'], [15, 'D12/MISO']];
const nanoR = [[30, 'VIN'], [29, 'GND'], [28, 'RESET'], [27, '+5V'], [26, 'A7'], [25, 'A6'], [24, 'A5'], [23, 'A4'], [22, 'A3'], [21, 'A2'], [20, 'A1'], [19, 'A0'], [18, 'AREF'], [17, '3V3'], [16, 'D13/SCK']];
const nanoUsed = new Set([4, 5, 6, 7, 13, 14, 16, 19, 20, 21, 27, 29]);
// power pins are listed last so their symbols do not crowd the signal labels
const nanoOrder = (a, last) => [...a.filter(([n]) => !last.includes(n)), ...a.filter(([n]) => last.includes(n))];
ic('ArduinoNano', 'U', { left: nanoOrder(nanoL, [4]).map(([n, nm]) => P(n, nm, nanoUsed.has(n) ? undefined : 'nc')), right: nanoOrder(nanoR, [27, 29]).map(([n, nm]) => P(n, nm, nanoUsed.has(n) ? undefined : 'nc')) });

// power symbols
for (const [nm, dir] of Object.entries(POWER)) {
  const up = dir === 'up';
  const g = up
    ? line([0, 0], [0, 1.27]) + ' ' + line([-1.0, 1.27], [1.0, 1.27], [0, 2.54], [-1.0, 1.27])
    : line([0, 0], [0, -1.27]) + ' ' + line([-1.27, -1.27], [1.27, -1.27], [0, -2.54], [-1.27, -1.27]);
  libs[nm] = {
    text: `${libHeader(nm, '#PWR', { hidePins: true, power: true }).replace('(symbol', '(symbol')}
  (power)
  (symbol ${q(nm + '_0_1')} ${g})
  (symbol ${q(nm + '_1_1')}
    (pin power_in line (at 0 0 ${up ? 90 : 270}) (length 0) hide (name ${q(nm)} (effects ${FONT})) (number "1" (effects ${FONT})))
  ))`, pins: {}, power: true,
  };
}
libs['PWR_FLAG'] = {
  text: `${libHeader('PWR_FLAG', '#FLG', { hidePins: true, power: true })}
  (symbol ${q('PWR_FLAG_0_1')} ${line([0, 0], [0, 1.27]) + ' ' + line([0, 1.27], [-1.016, 1.905], [0, 2.54], [1.016, 1.905], [0, 1.27])})
  (symbol ${q('PWR_FLAG_1_1')}
    (pin power_out line (at 0 0 90) (length 0) hide (name "pwr" (effects ${FONT})) (number "1" (effects ${FONT})))
  ))`,
  pins: { 1: { x: 0, y: 0, dir: 'down' } }, w: 25.4, h: 30, vertical: true, flag: true,
};

// ---------- circuit definition ----------
const FP = {
  R: 'Resistor_THT:R_Axial_DIN0207_L6.3mm_D2.5mm_P10.16mm_Horizontal',
  C: 'Capacitor_THT:C_Disc_D5.0mm_W2.5mm_P5.00mm',
  CP10: 'Capacitor_THT:CP_Radial_D5.0mm_P2.00mm',
  CFILM: 'Capacitor_THT:C_Rect_L7.2mm_W5.5mm_P5.00mm_FKS2_FKP2_MKS2_MKP2',
  CFILM22: 'Capacitor_THT:C_Rect_L10.3mm_W5.7mm_P7.50mm_MKS4',
  CFILM10: 'Capacitor_THT:C_Rect_L31.5mm_W11.0mm_P27.50mm_MKS4',
  CP100: 'Capacitor_THT:CP_Radial_D8.0mm_P5.00mm',
  CP470_35: 'Capacitor_THT:CP_Radial_D10.0mm_P5.00mm',
  CP470_50: 'Capacitor_THT:CP_Radial_D10.0mm_P5.00mm',
  L: 'Inductor_THT:L_Axial_L5.3mm_D2.2mm_P10.16mm_Horizontal_Vishay_IM-1',
  D41: 'Diode_THT:D_DO-41_SOD81_P10.16mm_Horizontal',
  TO220: 'Package_TO_SOT_THT:TO-220-3_Vertical',
  DIP8: 'Package_DIP:DIP-8_W7.62mm',
  TB2: 'TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-1,5-2-5.08_1x02_P5.08mm_Horizontal',
  TB3: 'TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-1,5-3-5.08_1x03_P5.08mm_Horizontal',
  JST4: 'Connector_JST:JST_EH_B4B-EH-A_1x04_P2.50mm_Vertical',
  EC11: 'Rotary_Encoder:RotaryEncoder_Alps_EC11E-Switch_Vertical_H20mm',
  HS_TO220: 'Heatsink:Heatsink_AAVID_Extruded_531002B02500G_34.9x12.7mm_H25.4mm',
};
const sections = [];
// opts (hand-placed sections): wires = polylines [[gx,gy],...], pwr = [[net,gx,gy]], h = height in grid units
const S = (title, parts, opts = {}) => sections.push({ title, parts, opts });
const R = (v, a, b, fp) => ({ k: 'R', v, fp: fp || FP.R, n: { 1: a, 2: b } });
const C = (v, a, b, fp) => ({ k: 'C', v, fp: fp || FP.C, n: { 1: a, 2: b } });
const CP = (v, fp, plus, minus) => ({ k: 'CP', v, fp, n: { 1: plus, 2: minus } });

S('1. DC INPUT: 28 V regulated DC wall-wart (centre +), fuse, power switch, series Schottky for reverse protection', [
  { k: 'JACK', v: 'DC jack 5.5/2.1 (off-board, 2-pin 5.08mm terminal)', sv: 'DC in (TB2)', fp: FP.TB2, n: { 1: 'VJACK', 2: 'GND' }, at: [0, 0] },
  { k: 'FUSE', v: 'Fuse 5x20 T500mA slow + holder', sv: 'T500mA', fp: 'Fuse:Fuseholder_Clip-5x20mm_Littelfuse_100_Inline_P20.50x4.60mm_D1.30mm_Horizontal', n: { 1: 'VJACK', 2: 'VFUSE' }, at: [9, -1], rot: 90 },
  { k: 'SW', v: 'Power switch SPST toggle (>=36V DC, >=1A; off-board, 2-pin 5.08mm terminal)', sv: 'SPST 36V 1A', fp: FP.TB2, n: { 1: 'VSW', 2: 'VFUSE' }, at: [15, -1], rot: 270 },
  { k: 'D', v: 'SB160 Schottky 60V 1A', sv: 'SB160', fp: FP.D41, n: { 1: '+VS', 2: 'VSW' }, at: [21, -1], rot: 270 },
  { ...CP('470u/50V', FP.CP470_50, '+VS', 'GND'), at: [27, 1] },
  { ...C('100n', '+VS', 'GND'), at: [33, 1] },
  { ...CP('10u/50V', FP.CP10, '+VS', 'GND'), at: [39, 1] },
  { k: 'PWR_FLAG', v: 'PWR_FLAG', n: { 1: '+VS' }, at: [43, -1] },
  { k: 'PWR_FLAG', v: 'PWR_FLAG', n: { 1: 'GND' } },
], { h: 9, wires: [[[3, -1], [7, -1]], [[11, -1], [13, -1]], [[17, -1], [19, -1]], [[23, -1], [47, -1]]], pwr: [['+VS', 47, -1]] });

S('2. MID-RAIL REFERENCE  VMID = +VS/2 (~13.8 V), passive divider with large reservoir cap', [
  { ...R('10k 0.1%', '+VS', 'VMID'), at: [0, 0] },
  { ...R('10k 0.1%', 'VMID', 'GND'), at: [0, 6] },
  { ...CP('470u/35V', FP.CP470_35, 'VMID', 'GND'), at: [7, 6] },
  { ...C('100n', 'VMID', 'GND'), at: [14, 6] },
  { k: 'PWR_FLAG', v: 'PWR_FLAG', n: { 1: 'VMID' }, at: [18, 4] },
], { h: 12, top: 4, wires: [[[0, 2], [0, 4], [22, 4]]], pwr: [['VMID', 22, 4]] });

S('3. LOGIC SUPPLY  +5 V (L78M05 straight from +VS, ~1.5-1.7 W with Nano + dimmed TM1637 -> AAVID 531002B02500G 11 K/W heatsink HS1, grounded)', [
  { k: 'L78M05', v: 'L78M05CV', fp: FP.TO220, n: { 1: '+VS', 2: 'GND', 3: '+5V' }, at: [0, 0] },
  { ...CP('10u/50V', FP.CP10, '+5V', 'GND'), at: [9, 2] },
  { ...C('100n', '+5V', 'GND'), at: [15, 2] },
  { k: 'PWR_FLAG', v: 'PWR_FLAG', n: { 1: '+5V' }, at: [6, 0] },
  { k: 'HS', v: 'AAVID 531002B02500G TO-220 heatsink (11 K/W)', sv: 'HS 11 K/W (U1)', fp: FP.HS_TO220, n: { 1: 'GND' }, at: [25, 0] },
], { h: 9, wires: [[[3, 0], [18, 0]]], pwr: [['+5V', 18, 0]] });

S('4. CONTROL: Arduino Nano V3 (2x15 female header socket), momentary 33/45 button, rotary encoder + reset switch, TM1637-RED4MINI display header', [
  { k: 'ArduinoNano', v: 'Arduino Nano V3 (2x15 female header socket)', sv: 'Arduino Nano V3', fp: 'Module:Arduino_Nano', n: { 4: 'GND', 5: 'SW_SEL', 6: 'DISP_CLK', 7: 'DISP_DIO', 13: 'FSYNC', 14: 'SDATA', 16: 'SCLK', 19: 'ENC_A', 20: 'ENC_B', 21: 'ENC_SW', 27: '+5V', 29: 'GND' }, at: [24, 0] },
    { ...C('100n', '+5V', 'GND'), at: [38, -9] },
    { ...R('10k', '+5V', 'SW_SEL'), at: [11, -6] },
    { ...C('100n', 'SW_SEL', 'GND'), at: [7, -2] },
  { k: 'SW', v: 'Momentary 33/45 push button (off-board, 2-pin 5.08mm terminal)', sv: '33/45 btn (TB2)', fp: FP.TB2, n: { 1: 'SW_SEL', 2: 'GND' }, at: [0, -2], lab: 'left' },
  { k: 'ENC', v: 'Alps EC11E153440D rotary encoder, 15 P / 30 detents, push switch (on-board)', sv: 'EC11E153440D', fp: FP.EC11, n: { A: 'ENC_A', C: 'GND', B: 'ENC_B', S1: 'ENC_SW', S2: 'GND', MP: 'GND' }, at: [3, 18] },
    { ...R('10k', '+5V', 'ENC_A'), at: [14, 15] },
    { ...C('100n', 'ENC_A', 'GND'), at: [18, 19] },
    { ...R('10k', '+5V', 'ENC_B'), at: [10, 23] },
    { ...C('100n', 'ENC_B', 'GND'), at: [14, 27] },
    { ...R('10k', '+5V', 'ENC_SW'), at: [35, 15] },
    { ...C('100n', 'ENC_SW', 'GND'), at: [40, 19] },
  { ref: 'J4', k: 'CONN4', v: 'TM1637-RED4MINI 4-digit red display (Catalex, off-board, JST EH 4-pin B4B-EH-A: CLK DIO VCC GND)', sv: 'TM1637 (JST EH)', fp: FP.JST4, n: { 1: 'DISP_CLK', 2: 'DISP_DIO', 3: '+5V', 4: 'GND' }, at: [66, 18] },
    { ref: 'C29', ...C('100n', '+5V', 'GND'), at: [74, 18] },
    { ref: 'C30', ...CP('10u/50V', FP.CP10, '+5V', 'GND'), at: [80, 18] },
  ], {
    top: 14, h: 33,
    wires: [
      [[19, -4], [0, -4]],
      [[6, 17], [20, 17]], [[6, 19], [6, 25], [20, 25]],
      [[35, 17], [42, 17]],
      [[0, 18], [-2, 18], [-2, 19]], [[0, 19], [-2, 19]],
    ],
    labels: [['ENC_A', 20, 17, 'right'], ['ENC_B', 20, 25, 'right'], ['ENC_SW', 42, 17, 'right']],
    pwr: [['GND', -2, 19]],
  });

S('5. SIGNAL GENERATOR: AD9833 DDS breakout module (through-hole header; on-board 25 MHz oscillator)', [
  { k: 'ADMOD', v: 'AD9833 module 7-pin (VCC DGND SDATA SCLK FSYNC AGND OUT)', sv: 'AD9833 module', fp: 'Connector_PinSocket_2.54mm:PinSocket_1x07_P2.54mm_Vertical', n: { 1: '+5V', 2: 'GND', 3: 'SDATA', 4: 'SCLK', 5: 'FSYNC', 6: 'GND', 7: 'DDS_OUT' }, at: [8, 0] },
    { ...C('100n', '+5V', 'GND'), at: [22, -1] },
    { ...CP('10u/50V', FP.CP10, '+5V', 'GND'), at: [28, -1] },
], { top: 6, h: 12 });

S('6. ANALOG CHAIN: DC block, 2nd-order Sallen-Key LPF (fc~330Hz), OPA2134 level stage straight from +VS, gain x2.0-7.0 (level trim), AC coupling   [all referenced to VMID]', [
  { ...C('2.2u film', 'DDS_OUT', 'SIG_IN', FP.CFILM22), at: [0, 0], rot: 90 },
  { ...R('100k', 'SIG_IN', 'VMID'), at: [4, -2], rot: 180 },
  { ...R('10k', 'SIG_IN', 'SK1'), at: [8, 0], rot: 90 },
  { ...R('10k', 'SK1', 'SK2'), at: [14, 0], rot: 90 },
  { ...C('33n film', 'SK2', 'VMID', 'Capacitor_THT:C_Rect_L10.3mm_W4.5mm_P7.50mm_MKS4'), sv: '33n', at: [17, -2], rot: 180 },
  { ...C('68n film', 'SK1', 'FILT', 'Capacitor_THT:C_Rect_L10.3mm_W4.5mm_P7.50mm_MKS4'), sv: '68n', at: [11, -2], rot: 180, lab: 'left' },
  { k: 'OPA2134', v: 'OPA2134PA', fp: FP.DIP8, n: { 3: 'SK2', 2: 'FILT', 1: 'FILT', 5: 'FILT', 6: 'FB8', 7: 'PRE', 8: '+VS', 4: 'GND' }, at: [27, 2] },
  { ...C('100n', '+VS', 'GND'), at: [55, 6] },
  { ...R('10k 0.1%', 'PRE', 'GAINX'), sv: '10k', at: [36, 4] },
  { k: 'POT', v: '50k trimmer (level)', sv: '50k trimmer', fp: 'Potentiometer_THT:Potentiometer_Bourns_3299W_Vertical', n: { 1: 'GAINX', 2: 'FB8', 3: 'FB8' }, at: [40, 8] },
  { ...R('10k 0.1%', 'FB8', 'VMID'), at: [43, 12] },
  { ...C('2.2u film', 'PRE', 'NA', FP.CFILM22), at: [43, 2], rot: 90 },
  { ...R('100k', 'NA', 'VMID'), at: [49, 0], rot: 180 },
], {
  top: 8, h: 26,
  wires: [[[2, 0], [6, 0]], [[10, 0], [12, 0]], [[16, 0], [23, 0]], [[31, 2], [41, 2]], [[36, 6], [36, 8], [37, 8]], [[40, 10], [43, 10], [43, 8]], [[43, 8], [45, 8]], [[45, 2], [51, 2]]],
  labels: [['FB8', 45, 8, 'right'], ['NA', 51, 2, 'right']],
});

S('7. BTL POWER STAGE: 2 x OPA547 (A: gain +7.06, B: unity inverter about VMID) -> floating motor drive.  Rcl 15k: ILIM = 23750/(31600+Rcl) = 0.51 A (motor needs ~0.2 A peak).  E/S open (enabled) + 1n to V-', [
  { k: 'OPA547', v: 'OPA547T (A, staggered TO-220-7)', sv: 'OPA547T (A)', fp: 'Library:TO-220-7_P2.54x3.7mm_StaggerOdd_Lead3.8mm_Vertical', n: { 1: 'NA', 2: 'FB_A', 3: 'ILIM_A', 7: 'ES_A', 6: 'OUT_A', 5: '+VS', 4: 'GND' }, at: [0, 0] },
  { ...R('20k 0.1%', 'OUT_A', 'FB_A'), at: [0, -7], rot: 270 },
  { ...R('3.3k 1%', 'FB_A', 'RG_A'), sv: '3.3k', at: [-9, -4], rot: 180, lab: 'left' },
  { ...R('15k Rcl', 'ILIM_A', 'GND'), sv: '15k', at: [-6, 3] },
  { ...C('1n', 'ES_A', 'GND'), at: [-9, 2], lab: 'left' },
  { ...C('100n', '+VS', 'GND'), at: [12, 2] },
  { ...CP('100u/50V', FP.CP100, '+VS', 'GND'), at: [16, 2] },
  { k: 'HS', v: 'AAVID 531002B02500G TO-220 heatsink (11 K/W)', sv: 'HS 11 K/W (U4)', fp: FP.HS_TO220, n: { 1: 'GND' }, at: [24, 0] },
  { k: 'OPA547', v: 'OPA547T (B, staggered TO-220-7)', sv: 'OPA547T (B)', fp: 'Library:TO-220-7_P2.54x3.7mm_StaggerOdd_Lead3.8mm_Vertical', n: { 1: 'VMID_B', 2: 'FB_B', 3: 'ILIM_B', 7: 'ES_B', 6: 'OUT_B', 5: '+VS', 4: 'GND' }, at: [0, 18] },
  { ...R('10k 0.1%', 'OUT_A', 'FB_B'), at: [-12, 16], rot: 90 },
  { ...R('10k 0.1%', 'OUT_B', 'FB_B'), at: [0, 11], rot: 270 },
  { ...R('15k Rcl', 'ILIM_B', 'GND'), sv: '15k', at: [-6, 21] },
  { ...C('1n', 'ES_B', 'GND'), at: [-9, 20], lab: 'left' },
  { ...C('100n', '+VS', 'GND'), at: [12, 20] },
  { ...CP('100u/50V', FP.CP100, '+VS', 'GND'), at: [16, 20] },
  { k: 'HS', v: 'AAVID 531002B02500G TO-220 heatsink (11 K/W)', sv: 'HS 11 K/W (U5)', fp: FP.HS_TO220, n: { 1: 'GND' }, at: [24, 18] },
], {
  top: 10, h: 36, dx: 8,
  wires: [
    [[-3, -2], [-9, -2]], [[3, -2], [8, -2]], [[6, -2], [6, -7], [2, -7]], [[-6, -2], [-6, -7], [-2, -7]], [[-3, 0], [-9, 0]], [[-3, 1], [-6, 1]],
    [[-3, 16], [-10, 16]], [[3, 16], [8, 16]], [[6, 16], [6, 11], [2, 11]], [[-6, 16], [-6, 11], [-2, 11]], [[-3, 18], [-9, 18]], [[-3, 19], [-6, 19]],
  ],
  labels: [['OUT_A', 8, -2, 'right'], ['OUT_B', 8, 16, 'right']],
});

S('8. OUTPUT: Zobel networks, flyback clamps, motor connector (floating; do NOT ground either lead)', [
  { ...R('10R', 'OUT_A', 'ZA'), at: [4, 2] },
  { ...C('100n', 'ZA', 'GND'), at: [4, 6] },
  { ...R('10R', 'OUT_B', 'ZB'), at: [4, 18] },
  { ...C('100n', 'ZB', 'GND'), at: [4, 22] },
  { ...R('10k', 'VMID', 'VMID_B'), at: [36, 10] },
  { k: 'D', v: 'SB160 Schottky 60V 1A', sv: 'SB160', fp: FP.D41, n: { 1: '+VS', 2: 'OUT_A' }, at: [10, -2] },
  { k: 'D', v: 'SB160 Schottky 60V 1A', sv: 'SB160', fp: FP.D41, n: { 1: 'OUT_A', 2: 'GND' }, at: [10, 2] },
  { k: 'D', v: 'SB160 Schottky 60V 1A', sv: 'SB160', fp: FP.D41, n: { 1: '+VS', 2: 'OUT_B' }, at: [10, 14] },
  { k: 'D', v: 'SB160 Schottky 60V 1A', sv: 'SB160', fp: FP.D41, n: { 1: 'OUT_B', 2: 'GND' }, at: [10, 18] },
  { k: 'CONN2', v: 'Motor 16V AC 2VA (M400)', sv: 'Motor 16V AC', fp: FP.TB2, n: { 1: 'OUT_A', 2: 'OUT_B' }, at: [30, 7] },
  { ...C('10u film (MKS4 63V RM27.5, MKS4C051006B00KSSD)', 'RG_A', 'VMID', FP.CFILM10), sv: '10u film', at: [40, 2] },
], {
  top: 6, h: 30, dx: 4,
  wires: [[[0, 0], [20, 0], [20, 6], [27, 6]], [[0, 16], [22, 16], [22, 7], [27, 7]]],
  labels: [['OUT_A', 0, 0, 'left'], ['OUT_B', 0, 16, 'left']],
});

// ---------- layout + emit ----------
const refPrefix = { R: 'R', C: 'C', CP: 'C', L: 'L', D: 'D', DZ: 'D', LED: 'D', FUSE: 'F', SW: 'SW', PWRSW: 'SW', ENC: 'ENC', JACK: 'J', CONN2: 'J', CONN4: 'J', ISP: 'J', PMOS: 'Q', POT: 'RV', TCXO: 'X1', HS: 'HS', PWR_FLAG: '#FLG' };
const counters = {};
const skipRef = new Set(['R7', 'R8', 'D2', 'D3', 'SW3']);
const nextRef = (p) => { let r; do { counters[p] = (counters[p] || 0) + 1; r = p + counters[p]; } while (skipRef.has(r)); return r; };
let pwrN = 0, flgN = 0;

let out = '';
const emit = (s) => { out += s + '\n'; };
const wires = [];
const netPins = {}; // net -> [ref.pin]
const bom = {};

function addNet(net, ref, pin) { (netPins[net] = netPins[net] || []).push(`${ref}.${pin}`); }

// wires are collected and emitted at the end so they can be split at pins / T-points and get junction dots
const segs = [];
const pts = []; // component connection points (pins, power symbols, labels)
const pt = (x, y) => pts.push([x, y]);
function wire(x1, y1, x2, y2) { segs.push([x1, y1, x2, y2]); }
const onSeg = (s, x, y) => {
  const e = 0.01;
  if (Math.abs(s[0] - s[2]) < e) return Math.abs(x - s[0]) < e && y > Math.min(s[1], s[3]) + e && y < Math.max(s[1], s[3]) - e;
  return Math.abs(y - s[1]) < e && x > Math.min(s[0], s[2]) + e && x < Math.max(s[0], s[2]) - e;
};
function emitWires() {
  const cand = [...pts];
  for (const s of segs) { cand.push([s[0], s[1]], [s[2], s[3]]); }
  const out2 = [];
  for (const s of segs) {
    if (Math.abs(s[0] - s[2]) > 0.01 && Math.abs(s[1] - s[3]) > 0.01) throw new Error('diagonal wire ' + s);
    const mid = cand.filter(([x, y]) => onSeg(s, x, y));
    const horiz = Math.abs(s[1] - s[3]) < 0.01;
    const key = (p) => (horiz ? p[0] : p[1]);
    const chain = [[s[0], s[1]], ...mid, [s[2], s[3]]].sort((a, b) => (key([s[0], s[1]]) <= key([s[2], s[3]]) ? key(a) - key(b) : key(b) - key(a)));
    const uniq = chain.filter((p, i) => i === 0 || Math.abs(key(p) - key(chain[i - 1])) > 0.01);
    for (let i = 0; i + 1 < uniq.length; i++) out2.push([uniq[i][0], uniq[i][1], uniq[i + 1][0], uniq[i + 1][1]]);
  }
  const cnt = new Map();
  const bump = (x, y) => { const k = f(x) + ',' + f(y); cnt.set(k, (cnt.get(k) || 0) + 1); };
  for (const [x, y] of pts) bump(x, y);
  for (const s of out2) { bump(s[0], s[1]); bump(s[2], s[3]); }
  for (const s of out2) emit(`  (wire (pts (xy ${f(s[0])} ${f(s[1])}) (xy ${f(s[2])} ${f(s[3])})) (stroke (width 0) (type default)) (uuid ${q(randomUUID())}))`);
  for (const [k, n] of cnt) if (n >= 3) { const [x, y] = k.split(','); emit(`  (junction (at ${x} ${y}) (diameter 0) (color 0 0 0 0) (uuid ${q(randomUUID())}))`); }
}
function label(net, x, y, dir) {
  pt(x, y);
  const ang = { right: 0, up: 90, left: 180, down: 270 }[dir];
  const j = dir === 'left' || dir === 'down' ? 'right' : 'left';
  emit(`  (label ${q(net)} (at ${f(x)} ${f(y)} ${ang}) (effects ${FONT} (justify ${j} bottom)) (uuid ${q(randomUUID())}))`);
}
function powerSym(net, x, y, dir) {
  pt(x, y);
  const up = POWER[net] === 'up';
  let rot = 0;
  if (up && dir === 'down') rot = 180;
  if (!up && dir === 'up') rot = 180;
  const ref = `#PWR${String(++pwrN).padStart(4, '0')}`;
  const ty = up ? (rot ? y + 3.5 : y - 3.5) : (rot ? y - 3.5 : y + 3.5);
  emit(`  (symbol (lib_id ${q('speedbox:' + net)}) (at ${f(x)} ${f(y)} ${rot}) (unit 1) (exclude_from_sim no) (in_bom no) (on_board no) (dnp no) (uuid ${q(randomUUID())})
    (property "Reference" ${q(ref)} (at ${f(x)} ${f(y)} 0) (effects ${FONT} (hide yes)))
    (property "Value" ${q(net)} (at ${f(x + 2)} ${f(ty)} 0) (effects ${FONT} (justify left)))
    (property "Footprint" "" (at ${f(x)} ${f(y)} 0) (effects ${FONT} (hide yes)))
    (property "Datasheet" "" (at ${f(x)} ${f(y)} 0) (effects ${FONT} (hide yes)))
    (pin "1" (uuid ${q(randomUUID())}))
    (instances (project "speedbox" (path "/${ROOT}" (reference ${q(ref)}) (unit 1)))))`);
}

const maxX = 1100;
let curY = 40;
emit(`(kicad_sch (version 20231120) (generator "speedbox_gen") (generator_version "1.0") (uuid ${q(ROOT)}) (paper "A0")`);
emit(`  (title_block (title "Speed Box for Pro-Ject RPM 5.1 (28 V DC wall-wart, BTL)") (rev "2.1") (comment 1 "28V regulated DC in -> 33/45 rpm sine (50 / 67.5 Hz) -> up to 16 Vrms floating motor drive for the 16 V AC / 2 VA M400 motor"))`);
emit('  (lib_symbols');
for (const [nm, l] of Object.entries(libs)) emit('  ' + l.text.replace(/\n/g, '\n  '));
emit('  )');

for (const sec of sections) {
  emit(`  (text ${q(sec.title)} (exclude_from_sim no) (at 20.32 ${f(snap(curY))} 0) (effects (font (size 3 3) bold) (justify left bottom)) (uuid ${q(randomUUID())}))`);
  curY += 10;
  const lastPow = {};
  const placedSec = sec.parts.some((p) => p.at);
  const ox = 40.64 + (sec.opts.dx || 0) * 2.54, oy = snap(curY) + (sec.opts.top || 0) * 2.54, g = 2.54;
  const G = ([gx, gy]) => [ox + gx * g, oy + gy * g];
  const own = []; // explicit wire segments of this section (mm)
  for (const pl of sec.opts.wires || []) {
    for (let i = 0; i + 1 < pl.length; i++) { const [a, b] = [G(pl[i]), G(pl[i + 1])]; own.push([a[0], a[1], b[0], b[1]]); wire(a[0], a[1], b[0], b[1]); }
  }
  const ownPts = [];
  for (const [net, gx, gy, d] of sec.opts.labels || []) { const [lx, ly] = G([gx, gy]); label(net, lx, ly, d); }
  for (const [net, gx, gy] of sec.opts.pwr || []) { const [px2, py2] = G([gx, gy]); powerSym(net, px2, py2, POWER[net]); ownPts.push([px2, py2]); }
  const isWired = (x2, y2) => ownPts.some(([a, b]) => Math.abs(a - x2) < 0.01 && Math.abs(b - y2) < 0.01) ||
    own.some((s) => (Math.abs(s[0] - s[2]) < 0.01 ? Math.abs(x2 - s[0]) < 0.01 && y2 >= Math.min(s[1], s[3]) - 0.01 && y2 <= Math.max(s[1], s[3]) + 0.01
      : Math.abs(y2 - s[1]) < 0.01 && x2 >= Math.min(s[0], s[2]) - 0.01 && x2 <= Math.max(s[0], s[2]) + 0.01));
  const ROT = { up: 'left', left: 'down', down: 'right', right: 'up' };
  let x = 40, rowH = 0, rowTop = curY;
  for (const p of sec.parts) {
    const lib = libs[p.k];
    const w = lib.w, h = lib.h;
    // a PWR_FLAG on a net that already has a power symbol in this section is wired next to that symbol
    const flagNet = p.k === 'PWR_FLAG' ? p.n[1] : null;
    const anchor = !p.at && flagNet && lastPow[flagNet];
    let cx, cy, rotF = p.rot || 0;
    if (p.at) {
      [cx, cy] = G(p.at);
    } else if (anchor) {
      cx = anchor.x + 7.62; cy = anchor.y;
      rotF = POWER[flagNet] === 'up' ? 0 : 180;
      wire(anchor.x, anchor.y, cx, cy);
    } else {
      if (x + w > maxX) { x = 40; rowTop += rowH + 10; rowH = 0; }
      cx = snap(x + w / 2); cy = snap(rowTop + h / 2);
      x += w; rowH = Math.max(rowH, h);
    }
    const th = (rotF * Math.PI) / 180, cs = Math.round(Math.cos(th)), sn = Math.round(Math.sin(th));
    const tp = (pin) => {
      let d = pin.dir;
      for (let i = 0; i < rotF / 90; i++) d = ROT[d];
      return { x: cx + pin.x * cs - pin.y * sn, y: cy - (pin.x * sn + pin.y * cs), dir: d };
    };
    const prefix = p.k === 'PWR_FLAG' ? '#FLG' : (refPrefix[p.k] || (libs[p.k].text.match(/"Reference" "(\w+)"/) || [])[1] || 'U');
    const ref = p.ref || (p.k === 'TCXO' ? nextRef('X') : (p.k === 'PWR_FLAG' ? `#FLG${String(++flgN).padStart(4, '0')}` : nextRef(prefix)));
    const fp = p.fp || '';
    if (p.k !== 'PWR_FLAG') {
      const key = [p.k, p.v, fp].join('|');
      (bom[key] = bom[key] || { v: p.v, fp, refs: [] }).refs.push(ref);
    }
    // symbol instance
    const horiz = lib.vertical && (rotF === 90 || rotF === 270);
    let refAt = lib.vertical ? `${f(cx + 2.54)} ${f(cy - 1.27)}` : `${f(cx)} ${f(cy - lib.hh - 1.27 - (Object.values(lib.pins).some((q2) => q2.dir === 'up') ? 3 : 0))}`;
    let valAt = lib.vertical ? `${f(cx + 2.54)} ${f(cy + 1.27)}` : `${f(cx)} ${f(cy + lib.hh + 2.54 + (Object.values(lib.pins).some((q2) => q2.dir === 'down') ? 3.5 : 0))}`;
    let just = lib.vertical ? '(justify left)' : '';
    if (horiz) { refAt = `${f(cx)} ${f(cy - 3.8)}`; valAt = `${f(cx)} ${f(cy + 3.8)}`; just = ''; }
    if (p.lab === 'left' && lib.vertical && !horiz) { refAt = `${f(cx - 2.54)} ${f(cy - 1.27)}`; valAt = `${f(cx - 2.54)} ${f(cy + 1.27)}`; just = '(justify right)'; }
    const hideRef = p.k === 'PWR_FLAG' ? ' (hide yes)' : '';
    const hideVal = p.k === 'PWR_FLAG' || p.sv ? ' (hide yes)' : '';
    emit(`  (symbol (lib_id ${q('speedbox:' + p.k)}) (at ${f(cx)} ${f(cy)} ${rotF}) (unit 1) (exclude_from_sim no) (in_bom ${p.k === 'PWR_FLAG' ? 'no' : 'yes'}) (on_board ${p.k === 'PWR_FLAG' ? 'no' : 'yes'}) (dnp no) (uuid ${q(randomUUID())})
    (property "Reference" ${q(ref)} (at ${refAt} ${horiz ? 90 : 0}) (effects ${FONT} ${just}${hideRef}))
    (property "Value" ${q(p.v)} (at ${valAt} ${horiz ? 90 : 0}) (effects ${FONT} ${just}${hideVal}))
    (property "Footprint" ${q(fp)} (at ${f(cx)} ${f(cy)} 0) (effects ${FONT} (hide yes)))
    (property "Datasheet" "~" (at ${f(cx)} ${f(cy)} 0) (effects ${FONT} (hide yes)))
${Object.keys(p.n).map((n) => `    (pin ${q(n)} (uuid ${q(randomUUID())}))`).join('\n')}
    (instances (project "speedbox" (path "/${ROOT}" (reference ${q(ref)}) (unit 1)))))`);
    if (p.sv) emit(`  (text ${q(p.sv)} (exclude_from_sim no) (at ${valAt} 0) (effects ${FONT} ${just}) (uuid ${q(randomUUID())}))`);
    // pin stubs
    for (const [n, net] of Object.entries(p.n)) {
      const pin = lib.pins[n];
      if (!pin) throw new Error(`no pin ${n} on ${p.k} (${p.v})`);
      const { x: px, y: py, dir } = tp(pin);
      pt(px, py);
      addNet(net, ref, n);
      if (anchor || p.k === 'PWR_FLAG' || isWired(px, py)) continue;
      const d = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] }[dir];
      const ex = px + d[0] * 5.08, ey = py + d[1] * 5.08;
      wire(px, py, ex, ey);
      if (POWER[net]) { powerSym(net, ex, ey, dir); lastPow[net] = { x: ex, y: ey }; } else label(net, ex, ey, dir);
    }
  }
  curY = placedSec ? oy + (sec.opts.h || 14) * g + 20 : rowTop + rowH + 30;
}
emitWires();
emit(`  (sheet_instances (path "/" (page "1")))`);
emit(')');

fs.writeFileSync(path.join(OUT, 'speedbox.kicad_sch'), out);
const proPath = path.join(OUT, 'speedbox.kicad_pro');
if (!fs.existsSync(proPath)) fs.writeFileSync(proPath, JSON.stringify({ meta: { filename: 'speedbox.kicad_pro', version: 1 } }, null, 2));

// BOM
const rows = ['Reference,Qty,Value,Footprint'];
for (const b of Object.values(bom)) rows.push(`"${b.refs.join(' ')}",${b.refs.length},"${b.v}","${b.fp}"`);
fs.writeFileSync(path.join(OUT, 'speedbox_bom.csv'), rows.join('\n'));

// net report
const rep = Object.entries(netPins).sort().map(([k, v]) => `${k}: ${v.join(' ')}`);
fs.writeFileSync(path.join(OUT, 'speedbox_nets.txt'), rep.join('\n'));
const single = Object.entries(netPins).filter(([k, v]) => v.length < 2 && !POWER[k]).map(([k]) => k);
console.log('parts:', Object.values(bom).reduce((a, b) => a + b.refs.length, 0), 'nets:', Object.keys(netPins).length, 'single-pin nets:', single.join(', ') || 'none');


