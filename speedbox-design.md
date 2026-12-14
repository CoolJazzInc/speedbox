# Custom Speed Box for Pro-Ject RPM 5.1 (M400 motor, 16 V AC / 2 VA; 28 V DC adapter; through-hole only)

Design document. The schematic is `speedbox_layout-v2.kicad_sch` (edited in KiCad; `gen_schematic.js` is kept in sync and generates `speedbox_bom.csv`), the PCB is `speedbox_layout-v2.kicad_pcb`. `HANDOFF.md` is the hand-off file for another agent.

Revision 2.1: simplified for the real motor load (2 VA) and a **28 V regulated DC adapter** (provides clean ≥ 16 Vrms BTL headroom while staying comfortably below the 35 V / 36 V limits of the L78M05CV and OPA2134PA). The earlier 30 V / 8 W-class version (heatsink, buck, 24 V sub-rail, MOSFET protection, TVS, bleeder) is not in this repo; the old files were saved in the session files folder.

## 1. Design summary

Crystal-referenced sine generator + linear power amplifier, powered from an external DC adapter (no mains wiring, no transformer). Speed does not depend on the 50 Hz grid.

A single amplifier on a DC rail swings too little for 16 Vrms (45 Vpp). Solution: **bridge-tied load (BTL)**. Two OPA547 drive the motor from opposite sides, doubling the swing; the motor sees a floating AC voltage. No negative rail, no step-up converter, no output capacitor.

```
28V DC wall-wart ─ J1 ─ F1 (T500mA) ─ SW1 ─ D1 SB160 (reverse protection) ─► +VS (470uF/50V)
                                                                                 │
        ┌───────────────────────────┬───────────────────────────────────────────┤
        │                           │                                           │
  Vmid = +VS/2 (~13.8 V)     L78M05 → +5V                                 2x OPA547 (BTL)
   passive divider                  │                                           ▲
        │                           ▼                                           │
        └───────────► Arduino Nano V3 ─SPI─► AD9833 module ─► DC block ─► SK LPF ─► OPA2134 gain (trim) ─► OPA547 A (×7) ─► OPA547 B (×−1)
                            ▲                                                              motor ◄── A out ──── B out (floating, up to 16 Vrms)
              33/45 push button, rotary encoder (+ reset SW), TM1637-RED4MINI 4-digit display on the Nano
```

The load is small: the M400 motor is rated **16 V AC, 2 VA** (about 0.125 A). Everything is sized for that, so the amplifier stays cool and needs only a modest heatsink.

Key numbers
| Item | Value |
|---|---|
| 33 rpm frequency | 50.000 Hz (fine range ±5 %) |
| 45 rpm frequency | 67.500 Hz = 50 × 45/33.33 (fine range ±5 %) |
| Frequency accuracy | AD9833 module 25 MHz oscillator (verify its ppm rating), DDS step **0.0931 Hz** ($25\text{ MHz} / 2^{28}$) |
| Output | up to **16.4 Vrms** worst-case at 0.5 A (~17.3 Vrms typ at 0.2 A) clean sine, about 0.125 A rms, current limit about 0.51 A |
| Supply | 28 V regulated DC adapter ≥ 0.5 A (1 A recommended), Vmid ≈ 13.8 V, L78M05 → +5 V logic |
| Expected THD | ~0.3–1 % (AD9833 10-bit DAC, filtered), fine for a motor |
| Amp dissipation | about 1.0–1.2 W per amp typical (~2.0–2.4 W total), up to ~2.0 W each worst case → individual AAVID `531002B02500G` 11 K/W heatsinks (`HS2`, `HS3`; ~12 °C rise normal); L78M05 ~1.5–1.7 W with dimmed TM1637 display (`HS1` same 11 K/W heatsink) |

**Motor facts (from the M400 label)**
- Pro-Ject M400 synchronous motor, 16 V AC, 2 VA; 8.2 µF phase capacitor for both 50 and 60 Hz; 300 rpm at 50 Hz, 360 rpm at 60 Hz. Two windings with the capacitor between them and two supply terminals: a single-phase feed, no second drive channel needed. The capacitor is inside the turntable.
- The stock adapter is 16 V AC, 500 mA, 8 VA. That is its capacity, not the motor's draw.
- The motor is rated for 50 and 60 Hz with the same capacitor, so 67.5 Hz is only 12 % above a rating it already tolerates (check on the bench).

**Assumptions to verify before building**
1. Motor current and voltage: measure the real running current (AC mA in series) and the voltage at the plug under load and unloaded with the stock adapter. An unregulated 16 VAC adapter loaded with only 2 VA may deliver noticeably more than 16 V.
2. The 45 rpm ratio assumes the belt stays on the same pulley step and speed is purely electronic. Both frequencies are constants in firmware.
3. Check motor current and voltage at 67.5 Hz on the bench (start with the trimmer at minimum) before going to the full level.
4. The motor is driven in BTL: never ground either motor lead. The wall-wart is the only mains-connected part, so keep it external.
5. Verify actual OPA547 saturation swing and heatsink temperature at 28 V / 0.2 A peak on the bench.

## 2. Through-hole-only policy

All parts in the BOM are through-hole or modules on pin headers. Substitutions made for this:

| Was (SMD) | Now (THT) | Note |
|---|---|---|
| 0805 resistors | Axial 0207 metal film (0.1 % where listed) | |
| 0805 / 1206 ceramics | Radial 5 mm ceramic (C0G/X7R, ≥50 V); electrolytic radials for 10 µF | |
| ATmega328P-AU (TQFP-32) | **Arduino Nano V3 in 2×15 female header socket** | Footprint `Module:Arduino_Nano`; USB programming eliminates ISP header, RESET pull-up, crystal, and AVCC filter |
| AD9833BRMZ (MSOP-10) + 25 MHz TCXO | **AD9833 breakout module on a 7-pin header** | The AD9833 only exists as MSOP-10. The module carries its own 25 MHz oscillator (see 3.4) |
| OPA2990 (SOIC-8) | OPA2134PA (DIP-8) | OPA2134 is 36 V max, so it runs directly from the 28 V rail (~8 V margin) |
| L78M05CDT (DPAK) | L78M05CV (TO-220) | |
| Polyfuse 1812 | 5×20 mm T500mA slow fuse in PCB clips (Littelfuse 100 series) | |

Already through-hole: OPA547T (TO-220-7 staggered), SB160 diodes, electrolytics, film caps, trimmer, connectors; display is an off-board TM1637-RED4MINI module wired to `J4`.

## 3. Schematic (by stage)

### 3.1 Input
```
J1 DC jack (+) ─► F1 fuse 5x20 T500mA slow ─► SW1 SPST power switch ─► D1 SB160 (anode = switch, cathode = +VS) ─► +VS
                                                                   C1 470uF/50V, 100nF, 10uF/50V to GND
```
- A regulated 28 V adapter staying ≤ 30 V unloaded is assumed. There is no TVS, choke or bleeder: the adapter is regulated and isolated, and the rail discharges within a couple of seconds through the divider, the amplifiers and the logic.
- D1 (SB160, 60 V / 1 A) is the reverse-polarity protection (about 0.35 V drop at 0.2 A).
- Abs-max check: OPA2134 36 V, L78M05 35 V, OPA547 60 V, `+VS` electrolytics 50 V, SB160 diodes 60 V.

### 3.2 Mid-rail reference (Vmid = ½ of +VS ≈ 13.8 V)
```
+VS ─ 10k 0.1% ─┬─ 10k 0.1% ─ GND
                └─► Vmid ─ 470uF/35V + 100nF to GND
```
Passive divider, no buffer. Source impedance is about 5 kΩ, but the 470 µF cap holds it to about 7 Ω at 50 Hz, so the signal current returning through Vmid moves it by only a few millivolts. Time constant about 2.4 s, so Vmid takes about 7 s to settle; firmware waits 5 s before enabling the DDS (see section 5). During the ramp both OPA547 outputs track Vmid, so the motor sees about 0 V. The 470 µF also filters +VS ripple very strongly.
Vmid references: filter, gain stage, power-amp inputs and bias resistors.

### 3.3 Logic supply
```
+VS ─► L78M05CV (HS1 11 K/W) ─► +5V ─ 10uF/50V, 100nF ─► Arduino Nano V3 pin 27 (+5V), AD9833 VCC, TM1637 display (J4, with local C29 100nF + C30 10uF/50V)
```
- A linear regulator straight from 28 V: with Arduino Nano V3 (~25–30 mA) + AD9833 (~5–10 mA) + dimmed `TM1637-RED4MINI` (~25–30 mA at brightness level 2–3 of 8) ≈ 65–75 mA, dissipation is **~1.5–1.7 W** → fitted with PCB-mount **AAVID `531002B02500G`** 11 K/W heatsink (`HS1`, grounded) for ~17–19 °C rise (even at full brightness ~80 mA display draw, ~2.7 W → ~30 °C rise).
- Local decoupling `C29` (100 nF) + `C30` (10 µF/50 V) right at `J4` keeps TM1637 LED multiplexing current pulses off the `+5V` / AD9833 supply.
- Feeds Nano pin 27 (`+5V`) directly — **do not connect `+VS` to Nano `VIN`**. Unplug the Nano from its 2×15 socket before connecting USB to flash firmware (avoids back-feeding `L78M05CV`).
- Single star ground at C1.

### 3.4 Digital + DDS
- **Arduino Nano V3** (`U2`, 16 MHz ATmega328P, snaps into 2×15 2.54 mm female pin headers, footprint `Module:Arduino_Nano`). Programmed via USB.
```
  D13 (pin 16, SCK)  ─► AD9833 module pin 4 (SCLK)
  D11 (pin 14, MOSI) ─► AD9833 module pin 3 (SDATA)
  D10 (pin 13, SS)   ─► AD9833 module pin 5 (FSYNC)
  D2  (pin 5)        ◄─ SW2 momentary push button (33/45, off-board 2-pin 5.08 mm terminal), 10k pull-up, 100nF debounce
  A0  (pin 19, PC0)  ◄─ ENC1 rotary encoder A (on-board Alps EC11E153440D, common C to GND), 10k pull-up, 100nF debounce
  A1  (pin 20, PC1)  ◄─ ENC1 rotary encoder B, 10k pull-up, 100nF debounce
  A2  (pin 21, PC2)  ◄─ ENC1 built-in push switch S1 (reset trim; S2 and mounting tabs MP to GND), 10k pull-up, 100nF debounce
  D3  (pin 6)        ─► J4 pin 1 (DISP_CLK) ─► TM1637-RED4MINI CLK
  D4  (pin 7)        ◄► J4 pin 2 (DISP_DIO) ─► TM1637-RED4MINI DIO
  +5V (pin 27)       ◄─ +5V (with local 100nF bypass); GND (pins 4, 29) ─► GND
```
- **Display (`J4`, JST EH 4-pin vertical header `B4B-EH-A`, 2.50 mm: `1:DISP_CLK, 2:DISP_DIO, 3:+5V, 4:GND`)**: same order as the Catalex `TM1637-RED4MINI` right-angle 4-pin 2.54 mm header (`CLK, DIO, VCC, GND`, square pad = `GND`), so the cable (JST EH `EHR-4` housing on the PCB end, 2.54 mm DuPont female on the module end) is wired 1-to-1 with no crossovers. The module has onboard 10 kΩ pull-ups (`R1`/`R2`) and filter caps (`C3`/`C4`) on `CLK`/`DIO` — on Catalex clones `C3`/`C4` are often 10 nF (100 µs RC time constant), so use a TM1637 library bit-delay of ~100 µs (e.g. `avishorp/TM1637` default) if communication glitches at high clock rates. Note it is the clock variant (center colon `:`, no per-digit decimal points).
- The AD9833 uses hardware SPI mode 2. `A0`/`A1`/`A2` (`PC0`–`PC2`) share `PCINT1` for clean interrupt-driven encoder and reset-switch handling. Exact reference designators and pins are in `speedbox_layout-v2.kicad_sch`.
- **AD9833 module (`J2`, confirmed 7-pin blue module: `1: VCC [square pad], 2: DGND, 3: SDATA, 4: SCLK, 5: FSYNC, 6: AGND, 7: OUT`).** Both `DGND` (pin 2) and `AGND` (pin 6) connect to `GND`. VCC range is 2.3–5.5 V, so `+5V` is fine. Sine output is ~0.60–0.65 Vpp (0.21–0.23 Vrms, ~200 Ω source impedance, direct AD9833 DAC output). On-board clock is 25 MHz (DDS step $25\text{ MHz}/2^{28} \approx 0.0931\text{ Hz}$). A ±50 ppm oscillator only shifts speed by 0.005 %, far below belt effects, and the rotary encoder fine-tune corrects it.
- If you want the TCXO back: put an AD9833 on an MSOP-10-to-DIP adapter (one SMD solder job on the adapter) and a DIP-14-can TCXO. That breaks the no-SMD rule, so it is not in the BOM.

### 3.5 Analog chain (references at Vmid; OPA2134 directly on +VS)
```
Module OUT ─ 2.2uF film ─┬─ 100k to Vmid
                          └─ 10k ─┬─ 10k ─► U3A (+)      (unity Sallen-Key Butterworth, fc ≈ 330 Hz)
                  68nF film (10k/10k node ↔ U3A out)     33nF film (U3A + → Vmid)
U3B (gain): Rf = 10k 0.1% + 50k trimmer RV1 (level), Rg = 10k 0.1% to Vmid → gain 2.0–7.0
U3B out ─ 2.2uF film ─┬─ 100k to Vmid
                      └─► OPA547 A (+)
```
- Required level: with the BTL stage at gain 14.1 (7.06 × 2), 16 Vrms needs about 1.13 Vrms at the OPA547 input, i.e. 0.21–0.32 Vrms from the DDS × the stage gain (about 3.5–5.4×). A gain of 2.0–7.0 trims smoothly from ~6–9 Vrms up to full 16+ Vrms for both 0.6 and 0.9 Vpp modules; with the 0.6 Vpp module, 16 Vrms needs the trimmer at about 5.4×.
- Vmid ≈ 13.8 V is well inside the OPA2134 input range on a 28 V supply.

### 3.6 BTL power stage
```
OPA547 A (non-inverting): (+) ← coupling node; Rg 3.3k in series with C28 10uF/63V film (WIMA MKS4 RM27.5, MKS4C051006B00KSSD) to Vmid (DC gain 1, so no amplified DC offset; corner ≈ 4.8 Hz); Rf 20k from OUT_A to (−) → AC gain 7.06
OPA547 B (inverting):     (−) ← 10k 0.1% from OUT_A; Rf 10k 0.1% from OUT_B; (+) = Vmid through 10k (R23; limits back-feed into the input clamp diodes when +VS collapses at power-off) → gain −1
Each: 100nF + 100uF/50V at V+ (to GND), Rcl = 15k from ILIM (pin 3) to V− → ILIM = 23750/(31600+Rcl) ≈ 0.51 A; E/S (pin 7) left open = enabled, 1nF to V−
OPA547T pinout (staggered TO-220-7): 1 VIN+, 2 VIN−, 3 ILIM, 4 V−, 5 V+, 6 VO, 7 E/S; tab = V− (= GND here)
Motor between OUT_A and OUT_B:
   Zobel on each output: 10R + 100nF to GND
   SB160 (60 V, 1 A) Schottky clamp diodes from each output to +VS and GND (4 total)
```
Swing: OPA547 output reaches V+ − 2.2 V / V− + 1.6 V worst case at 0.5 A (at 0.1 A: V+ − 1.5 V / V− + 0.8 V typ, −1.8 V / +1.2 V worst case). On a 28 V supply (`+VS ≈ 27.65 V`, `Vmid ≈ 13.8 V`), that gives ±11.6 V worst case at 0.5 A (~16.4 Vrms BTL) and roughly ±12.2 V typical at 0.2 A (~17.3 Vrms BTL). Set the trimmer for the level the motor needs, below clipping.

Power-up: the amplifier idles at Vmid and firmware ramps the DDS from 0 Hz, so there is no thump on the motor.

### 3.7 Output
Motor connector: check the pinout of your turntable plug (two conductors). The output is a floating BTL pair; do not connect either lead to ground or chassis. The turntable's own 8.2 µF capacitor is in the motor path: bench-check for resonance across 45–70 Hz.

## 4. Voltage and thermal budget

| Item | Estimate |
|---|---|
| Adapter | 28 V regulated DC, ≥ 0.5 A (1 A recommended), 5.5/2.1 mm barrel, centre +. Must stay ≤ 30 V unloaded |
| Rail current | about 0.113 A (motor load) + 0.020 A (2× OPA547 Iq typ) + 0.070 A (Nano + AD9833 + dimmed TM1637) + 0.002 A (divider) ≈ 0.20–0.23 A |
| Max motor voltage | **16.4 Vrms** worst case (at 0.5 A spec) / ~17.3 Vrms typical at 0.2 A |
| Amplifier dissipation | normal ~**1.0–1.2 W each** (~2.0–2.4 W total); worst-case reactive/heavy load ~**2.0 W each** (~4.0 W total) |
| Heatsinks (`U4`, `U5`) | individual AAVID `531002B02500G` 11 K/W (`HS2`, `HS3`, grounded; ~12 °C rise normal, ~22 °C rise worst case) |
| L78M05 | about **1.5–1.7 W** dimmed (~2.7 W max brightness) on `HS1` AAVID 11 K/W heatsink (~17–19 °C rise dimmed) |

OPA547 quiescent current is 10 mA typ / 15 mA max per amp (TI SBOS056F), rated 500 mA continuous / 750 mA peak. The OPA547 was chosen over cheap power ICs such as the TDA2030A/LM1875 because of its low quiescent current, adjustable current limit, and unity-gain stability: the TDA2030A/LM1875 idle at 50–70 mA and require closed-loop gain ≥ 10–16, which does not fit this topology.

## 5. Firmware notes
```
const f33 = 50.000, f45 = 67.500, fine_range = ±5 % (1 DDS step ≈ 0.093 Hz per detent)
display: TM1637-RED4MINI on D3 (CLK) / D4 (DIO), e.g. avishorp/TM1637 (~100 us bit delay), brightness level 2-3 (of 8)
EEPROM stores: last_speed (33 or 45), trim_33, trim_45 (with magic/CRC header)
at reset:
  init TM1637 dimmed; load last_speed, trim_33, trim_45 from EEPROM (default: 33 rpm, 0, 0)
  wait 5 s (Vmid settling; show "--" or countdown), then enable the DDS
loop / interrupts:
  SW2 (D2, momentary): debounce & toggle speed (33 ↔ 45), mark EEPROM dirty
  ENC1 (A0/A1, PCINT1): quadrature decode, adjust active speed's trim (clamped ±5 %), mark EEPROM dirty
    (EC11E153440D = 15 pulses / 30 detents: one detent = half an A/B cycle, so count 2 steps per full cycle)
  ENC1 switch (A2, S1): short/hold press resets active speed's trim to 0 (or long-press resets both), mark EEPROM dirty
  target = (speed==33 ? f33 : f45) + active_trim
  slew target at ≤1 Hz/s (soft start from 0 → f at power-on, ramp on speed change)
  word = round(target * 2^28 / MCLK); write AD9833 FREQ0 (two 14-bit writes)
  if EEPROM dirty and idle for ~3 s: eeprom_update_block() (only writes changed bytes)
  display (only update when value changes): show RPM (e.g. " 33 " / " 45 ", or "33:33" / "45:00" using the colon; blink colon while ramping)
```
- MCLK = the module's real oscillator frequency (25 MHz, calibrate with a counter if desired).
- Delay 5 s after reset before enabling the DDS (Vmid needs about 7 s to settle fully; the outputs track Vmid meanwhile so the motor sees about 0 V); brown-out detection on (Nano default 2.7 V, protects EEPROM at power-off), watchdog on.
- Only write to the TM1637 when the displayed value changes (keeps the 2-wire bus quiet while playing).
- Unplug the Nano from its socket before connecting USB to flash firmware.

## 6. BOM (approx. EUR; refs and footprints in `speedbox_bom.csv`)

| Part | Qty | Description | € |
|---|---|---|---|
| PS1 | 1 | 28 V DC regulated adapter ≥0.5 A (1 A), 5.5/2.1 mm centre +, CE | 15 |
| J1 | 1 | DC barrel jack 5.5/2.1 mm (panel mount) + 2-pin 5.08 mm screw terminal | 1.5 |
| F1 | 1 | 5×20 mm T500mA slow fuse + 2× PCB fuse clips (Littelfuse 100 series, `Fuseholder_Clip-5x20mm_Littelfuse_100_Inline_P20.50x4.60mm_D1.30mm`) | 1.5 |
| SW1 | 1 | SPST toggle, DC-rated ≥ 36 V, ≥ 1 A (panel mount) + 2-pin 5.08 mm screw terminal | 2 |
| D1 | 1 | SB160 Schottky 60 V / 1 A (DO-41, reverse protection) | 0.2 |
| C1 | 1 | 470 µF / 50 V radial (`D10.0 / P5.00 mm`; needs a 10 mm diameter part) | 0.7 |
| U1 | 1 | L78M05CV (TO-220) | 0.6 |
| HS1–HS3 | 3 | AAVID `531002B02500G` extruded TO-220 heatsink (11 K/W, 34.9×12.7×25.4 mm, PCB-mount, grounded, for U1, U4, U5) + thermal paste + 3× M3 screws/nuts | 6 |
| U2 | 1 | Arduino Nano V3 + 2× 15-pin 2.54 mm female pin headers (`Module:Arduino_Nano`) | 6 |
| J2 | 1 | AD9833 breakout module (7-pin blue) + 1×7 2.54 mm female header (`PinSocket_1x07_P2.54mm_Vertical`) | 8 |
| J4 | 1 | TinyTronics `TM1637-RED4MINI` 4-digit red 7-segment display (panel mount) + JST EH 4-pin header `B4B-EH-A` + 4-wire cable (JST EH `EHR-4` housing to 2.54 mm DuPont female) + 4× M2 screws | 3.5 |
| U3 | 1 | OPA2134PA (DIP-8) | 4 |
| U4, U5 | 2 | OPA547T (staggered TO-220-7; note `-1` suffix is straight leads) | 28 |
| R | 2 / 2 / 7 / 6 / 2 | 100k ×2, 10R ×2, 10k ×7, 10k 0.1 % ×6, 15k ×2 axial | 1.5 |
| R | 1 each | 20k 0.1 %, 3.3k 1 % axial | 0.4 |
| ENC1 | 1 | Alps EC11E153440D rotary encoder, 15 pulses / 30 detents, push switch (PCB-mount, `RotaryEncoder_Alps_EC11E-Switch_Vertical_H20mm`) + knob | 4.5 |
| RV1 | 1 | 50 kΩ multi-turn trimmer (Bourns 3299W) | 1.5 |
| C | 15 / 2 | 100 nF radial ceramic ×15 (≥ 50 V), 1 nF ×2 | 1.9 |
| C | 4 / 1 / 2 | Electrolytic radial: 10 µF/50 V ×4, 470 µF/35 V, 100 µF/50 V ×2 (`D8.0 / P5.00 mm`) | 2.6 |
| C | 1 / 2 / 1 / 1 | 10 µF film (WIMA MKS4 63 V RM27.5, `MKS4C051006B00KSSD`), 2.2 µF film ×2, 33 nF film, 68 nF film | 5.5 |
| D4–D7 | 4 | SB160 Schottky 60 V / 1 A (DO-41) | 0.8 |
| SW2 | 1 | Momentary push button 33/45 (panel mount) + 2-pin 5.08 mm screw terminal | 3 |
| J3 | 1 | Motor connector (matching turntable plug) + 2-pin 5.08 mm screw terminal | 3 |
| – | – | PCB, plastic enclosure, standoffs, wire | 25 |
| | | **Total (approx.)** | **≈ 122** |

## 7. Build notes
- Plastic enclosure is fine: only the low-voltage output of a CE adapter is inside. The output is floating (BTL); do **not** ground either motor lead.
- OPA547 and L78M05 tabs are all at GND, so `HS1` (`U1`), `HS2` (`U4`), and `HS3` (`U5`) mount directly with thermal paste and no insulator. Everything should run cool in the small plastic enclosure: add ventilation slots near the heatsinks, keep them away from the electrolytics, and measure heatsink temperatures on the bench with the motor running (target ≤ about 55 °C).
- Film caps (MKT/MKP) in the signal path; metal film resistors in the filter and gain stages.
- Star ground at the main reservoir cap (C1); analog GND and logic GND meet at one point. Place `C29` (100 nF) and `C30` (10 µF/50 V) right next to `J4` in the digital section and keep the display cable routed away from the analog filter / OPA2134 traces.
- Calibrate: scope across the motor (differential or A−B math), clean sine with no clipping; set the trimmer RV1 for the voltage the motor needs; verify frequency with a counter (±0.01 Hz) and the platter with a strobe disc or phone app.
- If the motor runs weak/hot or won't hold sync at start, check the voltage across it.

## 8. Optional upgrades
- A switching regulator for +5V if the L78M05 heat in the enclosure is ever an issue (with `HS1` 11 K/W and dimmed display it should stay well below 45 °C).
- Add an output DC check/servo if the DC offset across the motor exceeds about 20 mV (motor heating). Stage A already has DC gain 1 via C28 in series with R16, so the offset is only a few mV.
- Tune the snubber with the real motor on the bench.
