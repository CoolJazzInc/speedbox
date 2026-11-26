# Custom Speed Box for Pro-Ject RPM 5.1 (16 V AC / 500 mA motor, 30 V DC adapter)

## 1. Concept

> **Status:** the power and analog sections of this document were replaced. The design runs from a **30 V DC wall-wart** (no mains wiring, no transformer) with a bridge-tied-load output stage, and uses **through-hole parts only**. Details are in `speedbox-design-dc.md`, the schematic in `speedbox.kicad_sch`, and the BOM in `speedbox_bom.csv`. This file keeps the concept, the digital/DDS part and the firmware outline.

Crystal-referenced sine generator + linear power amplifier, powered from a DC adapter.
Not mains-derived: speed does not depend on the 50 Hz grid.

```
30V DC wall-wart ─ DC jack ─ power switch (DPDT, +bleeder) ─ P-MOSFET ─ fuse ─ TVS ─ LC ─► +VS (2200uF)
                                                            │
        ┌───────────────────────────────┬───────────────────┤
        │                               │                   │
  Vmid = +VS/2 divider         LM2596HV buck (6.5V)    2x OPA548 (BTL)
  L7824 → +24V (OPA2134)         └─ L78M05 (+5V)             ▲
        │                               │                    │
 Switch 33/45 ─┐                        ▼                    │
 Fine pot ─────┼─► ATmega328P-PU ─SPI─► AD9833 module (25MHz osc) ─► DC block ─► 2nd-order LPF ─► OPA2134 gain (trim) ─► BTL amp
 LED 33/45 ◄───┘                                                                              │
                                                                                     ~16V AC → motor (floating)
```

Key numbers
| Item | Value |
|---|---|
| 33 rpm frequency | 50.000 Hz (fine range ±5 %) |
| 45 rpm frequency | 67.500 Hz = 50 × 45/33.33 (fine range ±5 %) |
| Frequency accuracy | AD9833 module on-board oscillator (verify its ppm rating), DDS step about 0.0149 Hz at 25 MHz |
| Output | ~16 V RMS sine (trim about 13–19 V, amp limits at about 17 V on 30 V), ~0.5 A, current limit about 1.5 A |
| Supply | 30 V DC adapter, Vmid 15 V, 6.5 V → +5 V logic |
| Expected THD | ~0.3–1 % (AD9833 10-bit DAC, filtered) – fine for a motor |
| Amp dissipation | about 2.7 W per OPA548 → shared heatsink ≤8–10 K/W |

**Assumptions to verify before building**
1. RPM 5.1 motor is driven from a single 16 V AC feed (the stock wall adapter is one AC winding, phase-shift capacitor is inside the turntable). If your DIN plug has 3+ live pins (two-phase), you need a second AD9833 output channel at 90° and a second amp (design supports it: same DDS can't, use 2 DDS chips with phase register sync, or a dual-DAC approach).
2. The 45 rpm ratio assumes the belt stays on the same pulley step (confirmed by the user) and speed is purely electronic. Both frequencies are constants in firmware.
3. Check motor current/voltage at 67.5 Hz on the bench (start with the trimmer at minimum) before going to the full level.
4. The motor is driven in BTL: never ground either motor lead. The wall-wart is the only mains-connected part, so keep it external.

## 2. Schematic (by stage)

### 2.1–2.4 Power
See `speedbox-design-dc.md` (DC jack protection, +VS rail, Vmid, LM2596HV buck + L78M05 logic supply).

### 2.5 Digital: MCU + DDS
```
U3 ATmega328P-PU, DIP-28 (8MHz internal RC is fine; SPI not time-critical)
  PB5 (pin 19) SCK  ─► AD9833 module SCLK
  PB3 (pin 17) MOSI ─► AD9833 module SDATA
  PB2 (pin 16)      ─► AD9833 module FSYNC
  PB4 (pin 18) MISO ─► ISP header only
  PD2 (pin 4) ◄─ SW2 SPDT (33/45), 10k pull-up, 100nF debounce
  PC0 (pin 23, ADC) ◄─ RV1 10k linear (fine tune, centre detent), 100nF at wiper
  PD3 (pin 5) ─► R 470Ω ─► LED1 green (33)  ─► GND
  PD4 (pin 6) ─► R 470Ω ─► LED2 amber (45) ─► GND
  RESET (pin 1) 10k pull-up to +5V; AVCC (pin 20) via 10uH from +5V + 100nF; AREF (pin 21) 100nF to GND

AD9833 breakout module (7-pin header: REF, VCC, GND, DAT, CLK, FNC, OUT; REF unconnected): VCC +5V (100nF + 10uF nearby), on-board oscillator as MCLK
           OUT ─► 2.2uF film
```
The pin numbers used in the schematic are in `speedbox.kicad_sch`.

### 2.6 Analog chain and output
Replaced: see `speedbox-design-dc.md` (Sallen-Key filter, OPA2134 level stage on a regulated 24 V rail with a 20 kΩ trimmer, two OPA548 in BTL, current limit, clamps and snubbers).

### 2.7 Output
Motor connector: check the pinout of your turntable plug. The output is a floating BTL pair; do not connect either lead to ground or chassis.

## 3. Firmware outline (C, ATmega)
```
const f33 = 50.000, f45 = 67.500, fine_range = ±5 %
loop every 20 ms:
  read ADC (16× oversample, 4-sample median, hysteresis 2 counts)
  trim = (adc-512)/512 * 0.05
  target = (switch==33 ? f33 : f45) * (1 + trim)
  slew target at ≤1 Hz/s (soft start from 0 → f at power-on, ramp on speed change)
  word = round(target * 2^28 / MCLK); MCLK = module oscillator (25e6 typ., verify); write AD9833 FREQ0 (two 14-bit writes)
  LEDs: select LED lit steady; blink while ramping
```
Store last switch position/trim not needed – the pot is analogue.

## 4. Build notes (noise/ripple)
- Star ground at the main reservoir cap (C1); analog GND, logic GND meet at one point.
- Keep the buck module away from the analog front end and the DDS; the wall-wart stays external.
- Film caps (MKT/MKP) in signal path; 1 % metal film resistors in filter/gain.
- Keep MCU idle-sleeping between updates; no PWM LED dimming (static LEDs).
- Calibrate: scope the output (differential, motor connected), set RV3 for 16.0 V rms at 33 rpm; verify frequency with a counter (±0.01 Hz). Measure actual platter speed with a strobe disc/phone app.

## 5. BOM
The old mains/toroid BOM was removed. The current BOM is in `speedbox_bom.csv` (generated from the schematic) and in `speedbox-design-dc.md`.

## 6. Optional upgrades
- Second DDS/amp channel (90°) if the motor turns out to be two-phase.
- 1 Hz-step display (OLED) – not required, adds noise.
- Add an output DC check/servo if DC offset across the motor exceeds ~20 mV (motor heating).
- Tune the snubber with the real motor on the bench.
