// Generates speedbox.kicad_sch (KiCad 8+ format) + BOM csv + net report.
// Run: node gen_schematic.js
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');

const OUT = __dirname;
const ROOT = randomUUID();
const FONT = '(font (size 1.27 1.27))';
const POWER = { 'GND': 'down', '+VS': 'up', '+5V': 'up', '+24V': 'up', 'VMID': 'up', 'AVCC': 'up' };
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
  const maxL = Math.max(0, ...L.map((p) => p.nm.length)), maxR = Math.max(0, ...Rr.map((p) => p.nm.length));
  let hw = Math.max(5.08, Math.ceil(((maxL + maxR) * 1.0 + 3) / 2 / 2.54) * 2.54);
  if (B.length) hw = Math.max(hw, 5.08);
  const hh = 2.54 * Math.ceil((n + 1) / 2);
  const pins = {};
  let body = '';
  const typ = (p) => (p.t === 'nc' ? 'no_connect' : 'passive');
  L.forEach((p, i) => {
    const y = f(hh - 2.54 - 2.54 * i), x = f(-hw - 2.54);
    pins[p.n] = { x, y, dir: 'left' };
    body += '\n    ' + pinTxt({ type: typ(p), x, y, angle: 0, len: 2.54 }, p.nm, p.n, 1.016);
  });
  Rr.forEach((p, i) => {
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

ic('OPA2134', 'U', { left: [P(3, '+INA'), P(2, '-INA'), P(5, '+INB'), P(6, '-INB'), P(4, 'V-')], right: [P(1, 'OUTA'), P(7, 'OUTB'), P(8, 'V+')] });
// Pinout per TI SBOS070D: 1 VIN+, 2 VIN-, 3 ILIM, 4 V-, 5 V+, 6 VO, 7 E/S (tab = V-)
ic('OPA548', 'U', { left: [P(1, '+IN'), P(2, '-IN'), P(3, 'ILIM'), P(7, 'E/S')], right: [P(6, 'OUT'), P(5, 'V+'), P(4, 'V-')] });
ic('L78M05', 'U', { left: [P(1, 'IN')], right: [P(3, 'OUT')], bottom: [P(2, 'GND')] });
ic('L7824', 'U', { left: [P(1, 'IN')], right: [P(3, 'OUT')], bottom: [P(2, 'GND')] });
ic('BUCK', 'J', { left: [P(1, 'IN+'), P(2, 'IN-')], right: [P(3, 'OUT+'), P(4, 'OUT-')] });
ic('ADMOD', 'J', { left: [P(1, 'REF', 'nc'), P(2, 'VCC'), P(3, 'GND'), P(4, 'DAT'), P(5, 'CLK'), P(6, 'FNC')], right: [P(7, 'OUT')] });
ic('ISP', 'J', { left: [P(1, 'MISO'), P(3, 'SCK'), P(5, 'RESET')], right: [P(2, 'VCC'), P(4, 'MOSI'), P(6, 'GND')] });
ic('JACK', 'J', { right: [P(1, '+'), P(2, '-')], left: [] });
ic('CONN2', 'J', { right: [P(1, 'A'), P(2, 'B')], left: [] });
// DPDT ON-ON: pole 1 switches the input (closed in position A); pole 2 closes the bleeder in position B (off)
ic('PWRSW', 'SW', { left: [P(1, 'COM1'), P(2, 'A1'), P(3, 'B1', 'nc')], right: [P(4, 'COM2'), P(5, 'A2', 'nc'), P(6, 'B2')] });
ic('PMOS', 'Q', { left: [P(1, 'G')], right: [P(2, 'D'), P(3, 'S')] });
ic('POT', 'RV', { left: [P(1, '1')], right: [P(3, '3')], bottom: [P(2, 'W')] });
// ATmega328P DIP-28 pinout
const atL = [[1, 'PC6/RESET'], [2, 'PD0'], [3, 'PD1'], [4, 'PD2'], [5, 'PD3'], [6, 'PD4'], [7, 'VCC'], [8, 'GND'], [9, 'PB6'], [10, 'PB7'], [11, 'PD5'], [12, 'PD6'], [13, 'PD7'], [14, 'PB0']];
const atR = [[15, 'PB1'], [16, 'PB2'], [17, 'PB3'], [18, 'PB4'], [19, 'PB5'], [20, 'AVCC'], [21, 'AREF'], [22, 'GND'], [23, 'PC0'], [24, 'PC1'], [25, 'PC2'], [26, 'PC3'], [27, 'PC4'], [28, 'PC5']];
const atUsed = new Set([1, 4, 5, 6, 7, 8, 16, 17, 18, 19, 20, 21, 22, 23]);
ic('ATmega328P', 'U', { left: atL.map(([n, nm]) => P(n, nm, atUsed.has(n) ? undefined : 'nc')), right: atR.map(([n, nm]) => P(n, nm, atUsed.has(n) ? undefined : 'nc')) });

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
  CP2200: 'Capacitor_THT:CP_Radial_D16.0mm_P7.50mm',
  CP100_50: 'Capacitor_THT:CP_Radial_D8.0mm_P3.50mm',
  CP100: 'Capacitor_THT:CP_Radial_D6.3mm_P2.50mm',
  CP470: 'Capacitor_THT:CP_Radial_D10.0mm_P5.00mm',
  CP47: 'Capacitor_THT:CP_Radial_D5.0mm_P2.00mm',
  L: 'Inductor_THT:L_Axial_L5.3mm_D2.2mm_P10.16mm_Horizontal_Vishay_IM-1',
  L1: 'Inductor_THT:L_Radial_D10.0mm_P5.00mm_Fastron_07P',
  R2W: 'Resistor_THT:R_Axial_DIN0411_L9.9mm_D3.6mm_P12.70mm_Horizontal',
  TO220: 'Package_TO_SOT_THT:TO-220-3_Vertical',
  DIP8: 'Package_DIP:DIP-8_W7.62mm',
};
const sections = [];
const S = (title, parts) => sections.push({ title, parts });
const R = (v, a, b, fp) => ({ k: 'R', v, fp: fp || FP.R, n: { 1: a, 2: b } });
const C = (v, a, b, fp) => ({ k: 'C', v, fp: fp || FP.C, n: { 1: a, 2: b } });
const CP = (v, fp, plus, minus) => ({ k: 'CP', v, fp, n: { 1: plus, 2: minus } });

S('1. DC INPUT: reverse-polarity protection, TVS, fuse, LC filter  (24-30 V regulated DC wall-wart, centre +)', [
  { k: 'JACK', v: 'DC jack 5.5/2.1', fp: 'Connector_BarrelJack:BarrelJack_Horizontal', n: { 1: 'VJACK', 2: 'GND' } },
  { k: 'PWRSW', v: 'Power switch DPDT ON-ON (>=3A, DC-rated 30V)', fp: 'TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-1,5-6-5.08_1x06_P5.08mm_Horizontal', n: { 1: 'VJACK', 2: 'VIN', 4: '+VS', 6: 'BLEED' } },
  R('100R 2W', 'BLEED', 'GND', FP.R2W),
  { k: 'PMOS', v: 'P-MOSFET IRF4905 (TO-220, 55V)', fp: FP.TO220, n: { 1: 'QGATE', 2: 'VIN', 3: 'VPROT' } },
  R('100k', 'QGATE', 'GND'),
  { k: 'DZ', v: '12V zener 1N5242B', fp: 'Diode_THT:D_DO-35_SOD27_P7.62mm_Horizontal', n: { 1: 'VPROT', 2: 'QGATE' } },
  { k: 'FUSE', v: 'Fuse 5x20 T2A + holder', fp: 'Fuse:Fuseholder_Clip-5x20mm_Keystone_3517_Inline_P23.11x6.76mm_D1.70mm_Horizontal', n: { 1: 'VPROT', 2: 'VFUSE' } },
  { k: 'D', v: 'P6KE36A TVS', fp: 'Diode_THT:D_DO-15_P12.70mm_Horizontal', n: { 1: 'VFUSE', 2: 'GND' } },
  { k: 'L', v: '10uH 3A radial choke', fp: FP.L1, n: { 1: 'VFUSE', 2: '+VS' } },
  CP('2200u/50V', FP.CP2200, '+VS', 'GND'),
  C('100n', '+VS', 'GND'),
  CP('10u/50V', FP.CP10, '+VS', 'GND'),
  { k: 'PWR_FLAG', v: 'PWR_FLAG', n: { 1: '+VS' } },
  { k: 'PWR_FLAG', v: 'PWR_FLAG', n: { 1: 'GND' } },
]);

S('2. MID-RAIL REFERENCE  VMID = +VS/2 (15 V), passive divider with large reservoir cap', [
  R('10k 0.1%', '+VS', 'VMID'),
  R('10k 0.1%', 'VMID', 'GND'),
  CP('470u/25V', FP.CP470, 'VMID', 'GND'),
  C('100n', 'VMID', 'GND'),
  { k: 'PWR_FLAG', v: 'PWR_FLAG', n: { 1: 'VMID' } },
]);

S('3. LOGIC SUPPLY  +5 V (LM2596HV buck module set to 6.5 V + 78M05) and filtered AVCC', [
  { k: 'BUCK', v: 'LM2596HV module (set 6.5V before fitting)', fp: 'Connector_PinHeader_2.54mm:PinHeader_1x04_P2.54mm_Vertical', n: { 1: '+VS', 2: 'GND', 3: '+6V5', 4: 'GND' } },
  CP('10u/16V', FP.CP10, '+6V5', 'GND'),
  { k: 'L78M05', v: 'L78M05CV', fp: FP.TO220, n: { 1: '+6V5', 2: 'GND', 3: '+5V' } },
  CP('10u/35V', FP.CP10, '+5V', 'GND'),
  C('100n', '+5V', 'GND'),
  { k: 'L', v: '10uH', fp: FP.L, n: { 1: '+5V', 2: 'AVCC' } },
  C('100n', 'AVCC', 'GND'),
  { k: 'PWR_FLAG', v: 'PWR_FLAG', n: { 1: '+5V' } },
  { k: 'PWR_FLAG', v: 'PWR_FLAG', n: { 1: 'AVCC' } },
]);

S('4. CONTROL: ATmega328P, 33/45 switch, fine-tune pot, speed LEDs, ISP header', [
  { k: 'ATmega328P', v: 'ATmega328P-PU', fp: 'Package_DIP:DIP-28_W7.62mm', n: { 5: 'LED1_D', 6: 'LED2_D', 7: '+5V', 8: 'GND', 22: 'GND', 16: 'FSYNC', 17: 'SDATA', 18: 'MISO', 19: 'SCLK', 20: 'AVCC', 21: 'AREF', 23: 'FINE', 1: 'RESET', 4: 'SW_SEL' } },
  C('100n', '+5V', 'GND'),
  C('100n', '+5V', 'GND'),
  C('100n', 'AREF', 'GND'),
  R('10k', '+5V', 'RESET'),
  { k: 'ISP', v: 'ISP 2x3', fp: 'Connector_PinHeader_2.54mm:PinHeader_2x03_P2.54mm_Vertical', n: { 1: 'MISO', 2: '+5V', 3: 'SCLK', 4: 'SDATA', 5: 'RESET', 6: 'GND' } },
  R('10k', '+5V', 'SW_SEL'),
  C('100n', 'SW_SEL', 'GND'),
  { k: 'SW', v: 'Toggle 33/45 (closed = 45)', fp: 'Connector_PinHeader_2.54mm:PinHeader_1x02_P2.54mm_Vertical', n: { 1: 'SW_SEL', 2: 'GND' } },
  { k: 'POT', v: '10k lin fine-tune', fp: 'Potentiometer_THT:Potentiometer_Alps_RK09K_Single_Vertical', n: { 1: 'AVCC', 2: 'FINE', 3: 'GND' } },
  C('100n', 'FINE', 'GND'),
  R('470', 'LED1_D', 'LED1_A'),
  { k: 'LED', v: 'LED 33 (green)', fp: 'LED_THT:LED_D3.0mm', n: { 1: 'GND', 2: 'LED1_A' } },
  R('470', 'LED2_D', 'LED2_A'),
  { k: 'LED', v: 'LED 45 (amber)', fp: 'LED_THT:LED_D3.0mm', n: { 1: 'GND', 2: 'LED2_A' } },
]);

S('5. SIGNAL GENERATOR: AD9833 DDS breakout module (through-hole header; on-board 25 MHz oscillator)', [
  { k: 'ADMOD', v: 'AD9833 module 7-pin (REF VCC GND DAT CLK FNC OUT)', fp: 'Connector_PinHeader_2.54mm:PinHeader_1x07_P2.54mm_Vertical', n: { 2: '+5V', 3: 'GND', 4: 'SDATA', 5: 'SCLK', 6: 'FSYNC', 7: 'DDS_OUT' } },
  C('100n', '+5V', 'GND'),
  CP('10u/35V', FP.CP10, '+5V', 'GND'),
]);

S('6. ANALOG CHAIN: DC block, 2nd-order Sallen-Key LPF (fc~330Hz), regulated 24 V op-amp rail, gain x4.3-6.3 (level trim), AC coupling   [all referenced to VMID]', [
  C('2.2u film', 'DDS_OUT', 'SIG_IN', FP.CFILM),
  R('100k', 'SIG_IN', 'VMID'),
  R('10k', 'SIG_IN', 'SK1'),
  R('10k', 'SK1', 'SK2'),
  C('33n film', 'SK2', 'VMID', FP.CFILM),
  C('68n film', 'SK1', 'FILT', FP.CFILM),
  { k: 'L7824', v: 'L7824CV', fp: FP.TO220, n: { 1: '+VS', 2: 'GND', 3: '+24V' } },
  C('100n', '+24V', 'GND'),
  CP('10u/35V', FP.CP10, '+24V', 'GND'),
  { k: 'PWR_FLAG', v: 'PWR_FLAG', n: { 1: '+24V' } },
  { k: 'OPA2134', v: 'OPA2134PA', fp: FP.DIP8, n: { 3: 'SK2', 2: 'FILT', 1: 'FILT', 5: 'FILT', 6: 'FB8', 7: 'PRE', 8: '+24V', 4: 'GND' } },
  C('100n', '+24V', 'GND'),
  R('33k 0.1%', 'PRE', 'GAINX'),
  { k: 'POT', v: '20k trimmer (level)', fp: 'Potentiometer_THT:Potentiometer_Bourns_3296W_Vertical', n: { 1: 'GAINX', 2: 'FB8', 3: 'FB8' } },
  R('10k 0.1%', 'FB8', 'VMID'),
  C('2.2u film', 'PRE', 'NA', FP.CFILM),
  R('100k', 'NA', 'VMID'),
]);

S('7. BTL POWER STAGE: 2 x OPA548 (A: gain +7.06, B: unity inverter about VMID) -> floating motor drive.  Rcl: ILIM = 71250/(13750+Rcl) = 1.5 A.  E/S open (enabled) + 1n to V-', [
  { k: 'OPA548', v: 'OPA548T (A)', fp: 'Package_TO_SOT_THT:TO-220-7_P2.54x3.7mm_StaggerOdd_Lead3.8mm_Vertical', n: { 1: 'NA', 2: 'FB_A', 3: 'ILIM_A', 7: 'ES_A', 6: 'OUT_A', 5: '+VS', 4: 'GND' } },
  R('20k 0.1%', 'OUT_A', 'FB_A'),
  R('3.3k 0.1%', 'FB_A', 'VMID'),
  R('33.2k Rcl', 'ILIM_A', 'GND'),
  C('1n', 'ES_A', 'GND'),
  C('100n', '+VS', 'GND'),
  CP('100u/50V', FP.CP100_50, '+VS', 'GND'),
  { k: 'OPA548', v: 'OPA548T (B)', fp: 'Package_TO_SOT_THT:TO-220-7_P2.54x3.7mm_StaggerOdd_Lead3.8mm_Vertical', n: { 1: 'VMID', 2: 'FB_B', 3: 'ILIM_B', 7: 'ES_B', 6: 'OUT_B', 5: '+VS', 4: 'GND' } },
  R('10k 0.1%', 'OUT_A', 'FB_B'),
  R('10k 0.1%', 'OUT_B', 'FB_B'),
  R('33.2k Rcl', 'ILIM_B', 'GND'),
  C('1n', 'ES_B', 'GND'),
  C('100n', '+VS', 'GND'),
  CP('100u/50V', FP.CP100_50, '+VS', 'GND'),
]);

const UF = 'Diode_THT:D_DO-201AD_P15.24mm_Horizontal';
S('8. OUTPUT: Zobel networks, flyback clamps, motor connector (floating; do NOT ground either lead)', [
  R('10R', 'OUT_A', 'ZA'),
  C('100n', 'ZA', 'GND'),
  R('10R', 'OUT_B', 'ZB'),
  C('100n', 'ZB', 'GND'),
  { k: 'D', v: 'SB560 Schottky', fp: UF, n: { 1: '+VS', 2: 'OUT_A' } },
  { k: 'D', v: 'SB560 Schottky', fp: UF, n: { 1: 'OUT_A', 2: 'GND' } },
  { k: 'D', v: 'SB560 Schottky', fp: UF, n: { 1: '+VS', 2: 'OUT_B' } },
  { k: 'D', v: 'SB560 Schottky', fp: UF, n: { 1: 'OUT_B', 2: 'GND' } },
  { k: 'CONN2', v: 'Motor 16V AC', fp: 'TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-1,5-2-5.08_1x02_P5.08mm_Horizontal', n: { 1: 'OUT_A', 2: 'OUT_B' } },
]);

// ---------- layout + emit ----------
const refPrefix = { R: 'R', C: 'C', CP: 'C', L: 'L', D: 'D', DZ: 'D', LED: 'D', FUSE: 'F', SW: 'SW', PWRSW: 'SW', JACK: 'J', CONN2: 'J', ISP: 'J', PMOS: 'Q', POT: 'RV', TCXO: 'X1', PWR_FLAG: '#FLG' };
const counters = {};
const nextRef = (p) => { counters[p] = (counters[p] || 0) + 1; return p + counters[p]; };
let pwrN = 0, flgN = 0;

let out = '';
const emit = (s) => { out += s + '\n'; };
const wires = [];
const netPins = {}; // net -> [ref.pin]
const bom = {};

function addNet(net, ref, pin) { (netPins[net] = netPins[net] || []).push(`${ref}.${pin}`); }

function wire(x1, y1, x2, y2) {
  emit(`  (wire (pts (xy ${f(x1)} ${f(y1)}) (xy ${f(x2)} ${f(y2)})) (stroke (width 0) (type default)) (uuid ${q(randomUUID())}))`);
}
function label(net, x, y, dir) {
  const ang = { right: 0, up: 90, left: 180, down: 270 }[dir];
  const j = dir === 'left' || dir === 'down' ? 'right' : 'left';
  emit(`  (label ${q(net)} (at ${f(x)} ${f(y)} ${ang}) (effects ${FONT} (justify ${j} bottom)) (uuid ${q(randomUUID())}))`);
}
function powerSym(net, x, y, dir) {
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
emit(`  (title_block (title "Speed Box for Pro-Ject RPM 5.1 (DC wall-wart, BTL)") (rev "1.0") (comment 1 "24-30V DC in -> 33/45 rpm sine (50 / 67.5 Hz) -> up to 16 Vrms floating motor drive (30V adapter)"))`);
emit('  (lib_symbols');
for (const [nm, l] of Object.entries(libs)) emit('  ' + l.text.replace(/\n/g, '\n  '));
emit('  )');

for (const sec of sections) {
  emit(`  (text ${q(sec.title)} (exclude_from_sim no) (at 20.32 ${f(snap(curY))} 0) (effects (font (size 3 3) bold) (justify left bottom)) (uuid ${q(randomUUID())}))`);
  curY += 10;
  let x = 40, rowH = 0, rowTop = curY;
  for (const p of sec.parts) {
    const lib = libs[p.k];
    const w = lib.w, h = lib.h;
    if (x + w > maxX) { x = 40; rowTop += rowH + 10; rowH = 0; }
    const cx = snap(x + w / 2), cy = snap(rowTop + h / 2);
    x += w; rowH = Math.max(rowH, h);
    const prefix = p.k === 'PWR_FLAG' ? '#FLG' : (refPrefix[p.k] || (libs[p.k].text.match(/"Reference" "(\w+)"/) || [])[1] || 'U');
    const ref = p.k === 'TCXO' ? nextRef('X') : (p.k === 'PWR_FLAG' ? `#FLG${String(++flgN).padStart(4, '0')}` : nextRef(prefix));
    const fp = p.fp || '';
    if (p.k !== 'PWR_FLAG') {
      const key = [p.k, p.v, fp].join('|');
      (bom[key] = bom[key] || { v: p.v, fp, refs: [] }).refs.push(ref);
    }
    // symbol instance
    const refAt = lib.vertical ? `${f(cx + 2.54)} ${f(cy - 1.27)}` : `${f(cx)} ${f(cy - lib.hh - 1.27 - (Object.values(lib.pins).some((q2) => q2.dir === 'up') ? 3 : 0))}`;
    const valAt = lib.vertical ? `${f(cx + 2.54)} ${f(cy + 1.27)}` : `${f(cx)} ${f(cy + lib.hh + 2.54 + (Object.values(lib.pins).some((q2) => q2.dir === 'down') ? 3.5 : 0))}`;
    const just = lib.vertical ? '(justify left)' : '';
    const hideRef = p.k === 'PWR_FLAG' ? ' (hide yes)' : '';
    emit(`  (symbol (lib_id ${q('speedbox:' + p.k)}) (at ${f(cx)} ${f(cy)} 0) (unit 1) (exclude_from_sim no) (in_bom ${p.k === 'PWR_FLAG' ? 'no' : 'yes'}) (on_board ${p.k === 'PWR_FLAG' ? 'no' : 'yes'}) (dnp no) (uuid ${q(randomUUID())})
    (property "Reference" ${q(ref)} (at ${refAt} 0) (effects ${FONT} ${just}${hideRef}))
    (property "Value" ${q(p.v)} (at ${valAt} 0) (effects ${FONT} ${just}${p.k === 'PWR_FLAG' ? ' (hide yes)' : ''}))
    (property "Footprint" ${q(fp)} (at ${f(cx)} ${f(cy)} 0) (effects ${FONT} (hide yes)))
    (property "Datasheet" "~" (at ${f(cx)} ${f(cy)} 0) (effects ${FONT} (hide yes)))
${Object.keys(p.n).map((n) => `    (pin ${q(n)} (uuid ${q(randomUUID())}))`).join('\n')}
    (instances (project "speedbox" (path "/${ROOT}" (reference ${q(ref)}) (unit 1)))))`);
    // pin stubs
    for (const [n, net] of Object.entries(p.n)) {
      const pin = lib.pins[n];
      if (!pin) throw new Error(`no pin ${n} on ${p.k} (${p.v})`);
      const px = cx + pin.x, py = cy - pin.y;
      const d = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] }[pin.dir];
      const ex = px + d[0] * 5.08, ey = py + d[1] * 5.08;
      wire(px, py, ex, ey);
      if (POWER[net]) powerSym(net, ex, ey, pin.dir); else label(net, ex, ey, pin.dir);
      addNet(net, ref, n);
    }
  }
  curY = rowTop + rowH + 30;
}
emit(`  (sheet_instances (path "/" (page "1")))`);
emit(')');

fs.writeFileSync(path.join(OUT, 'speedbox.kicad_sch'), out);
fs.writeFileSync(path.join(OUT, 'speedbox.kicad_pro'), JSON.stringify({ meta: { filename: 'speedbox.kicad_pro', version: 1 } }, null, 2));

// BOM
const rows = ['Reference,Qty,Value,Footprint'];
for (const b of Object.values(bom)) rows.push(`"${b.refs.join(' ')}",${b.refs.length},"${b.v}","${b.fp}"`);
fs.writeFileSync(path.join(OUT, 'speedbox_bom.csv'), rows.join('\n'));

// net report
const rep = Object.entries(netPins).sort().map(([k, v]) => `${k}: ${v.join(' ')}`);
fs.writeFileSync(path.join(OUT, 'speedbox_nets.txt'), rep.join('\n'));
const single = Object.entries(netPins).filter(([k, v]) => v.length < 2 && !POWER[k]).map(([k]) => k);
console.log('parts:', Object.values(bom).reduce((a, b) => a + b.refs.length, 0), 'nets:', Object.keys(netPins).length, 'single-pin nets:', single.join(', ') || 'none');


