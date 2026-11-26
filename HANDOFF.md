# Pro-Ject RPM 5.1 custom Speed Box: agent handoff

## 1. Goal
Custom Pro-Ject Speed Box for a Pro-Ject RPM 5.1 turntable. Motor label: **Pro-Ject Synchronmotor M400, 16 V AC, 2 VA**, 8.2 uF phase capacitor (inside the turntable) for both 50 and 60 Hz, 300 rpm at 50 Hz / 360 rpm at 60 Hz, two windings, two supply terminals (single-phase feed). The stock adapter is 16 V AC, 500 mA, 8 VA (its capacity, not the motor's draw; the motor draws about 0.125 A). Features:
- 33 / 45 rpm switch, fine-tune knob, 2 LEDs showing the selected speed.
- Priorities: precise and stable rpm, cool running (small plastic enclosure), **simpler beats slightly noisier**.
- Powered from a **24 V regulated DC wall-wart** (user's decision; no mains wiring in the box).
- **Through-hole parts only.** The AD9833 is a breakout module (chip is MSOP-10 only).
- EU use. 33 rpm = **50.000 Hz**, 45 rpm = **67.500 Hz** (belt stays on the same pulley step).

## 2. Architecture (rev 2.0)
`AD9833 module -> DC block -> 2nd-order Sallen-Key LPF (~330 Hz) -> OPA2134PA gain stage (level trimmer) -> OPA548 A (gain ~7) -> OPA548 B (unity inverter)`, bridge-tied load between OUT_A and OUT_B. Do not ground either motor lead.
- ATmega328P-PU (DIP-28, internal 8 MHz) sets the DDS frequency over SPI mode 2. Pot on PC0 (ADC, AVCC ref), switch on PD2, LEDs on PD3/PD4.
- Vmid = +VS/2 (2x10k 0.1% divider + 470 uF/25 V + 100 nF) = 12 V; settles in about 7 s, so firmware waits 5 s before enabling the DDS.
- OPA548 B's VIN+ goes to Vmid through R21 (10k), net `VMID_B`, so +VS collapsing at power-off cannot back-feed the input clamps.
- Gain stage: Rf = 22k 0.1% + RV2 (20k trimmer), Rg = 10k -> gain 3.2-5.2. Max clean output is about 14-15 Vrms (estimate); set the trimmer by scope to what the motor needs without clipping.

## 3. Power chain
DC jack J1 -> F1 (T500mA slow) -> SW1 (SPST) -> D1 1N5819 reverse protection -> `+VS` (C1 470 uF/35 V, 100 nF, 10 uF/35 V).
- OPA2134PA (36 V max) and both OPA548 run directly from +VS.
- Logic: `+VS` -> L78M05CV -> `+5V` (about 0.5 W, warm but fine) -> 10 uH -> `AVCC`.
- Removed vs rev 1 (30 V): LM2596HV buck, L7824, IRF4905 + gate network, P6KE36A TVS, choke, DPDT switch/bleeder, SB560 diodes, 2200 uF cap. Assumes a regulated adapter that never exceeds about 26 V (capacitors are 35 V).
- Old 30 V versions are not in git history; copies are in the session files folder (`gen_schematic_30V_linear.js`, etc.).

## 4. OPA548 facts (verified against TI SBOS070D)
- 7-pin TO-220: 1 VIN+, 2 VIN-, 3 ILIM, 4 V-, 5 V+, 6 VO, 7 E/S. Tab = V-. Supply 8-60 V.
- Swing at 0.6 A: V+ -2.4 V / V- +1.3 V worst case. Input common-mode max: V+ - 3 V.
- Current limit = 71250 / (13750 + Rcl). Rcl 82k gives about 0.74 A. E/S open = enabled (1 nF on it).
- 1N5819 clamp diodes on each output (to +VS and GND) and 10R + 100 nF Zobel.
- Estimated dissipation 0.5-1.5 W per amp; one shared heatsink <=10 K/W (tabs at GND, no insulator). Target heatsink <= about 55 C.

## 5. Open concerns / unverified
- Real motor current and voltage: measure with the stock adapter (unregulated 16 VAC may read higher than 16 V unloaded). Motor behaviour at 67.5 Hz and about 14 Vrms.
- Estimated max output swing, amp dissipation and OPA548 quiescent current at 24 V are not datasheet-verified at low current.
- U5 input-current abs max (through R21) unverified.
- AD9833 module: pinout REF, VCC, GND, DAT, CLK, FNC, OUT and 0.6-0.9 Vpp output are from the DeepBlueMbedded page; on-board oscillator frequency/ppm unverified.
- Footprints: SW1/SW2 (pin headers) and J1 (generic barrel jack) are stand-ins. The 2.2 uF film cap footprint (7.2 x 5.5 mm) is probably too small; check when the part is chosen.
- Schematic layout never visually reviewed. No PCB yet.
- Class-D (TPA3116D2) and TDA2030A were considered and rejected (idle power / gain rule / swing).

## 6. Files
| File | Purpose |
|---|---|
| `gen_schematic.js` | **Source of truth.** Node generator for the schematic, BOM and nets. Run `node gen_schematic.js`. |
| `speedbox.kicad_sch` | Generated KiCad schematic, 71 parts, 40 nets. |
| `speedbox.kicad_pro`, `speedbox.kicad_prl` | Project files (`.kicad_prl` is old, not regenerated). |
| `speedbox_bom.csv`, `speedbox_nets.txt` | Generated BOM and net report (single-pin nets: none). |
| `speedbox-design.md` | The design document: concept, key numbers, THT substitutions, stages, budget, firmware outline, priced BOM (about EUR 108), build notes. |
| `HANDOFF.md` | This file. |

Do not hand-edit the `.kicad_sch`; edit the generator and regenerate. Designators are assigned by the generator and renumber when parts are added or removed (add new parts at the end of the last section); `speedbox_bom.csv` is the authority.

## 7. Tooling and generator quirks
- Node v24 available. KiCad 10 at `%LOCALAPPDATA%\Programs\KiCad\10.0\bin\` (`kicad-cli.exe`).
- Validate: `kicad-cli sch erc speedbox.kicad_sch -o erc.rpt`. Status: 0 errors, 166 warnings (symbol library not configured; expected, symbols are embedded). Delete `erc.rpt` afterwards.
- All IC pins are typed passive; unused pins are `no_connect`. Power nets (GND, +VS, +5V, VMID, AVCC) use power symbols with PWR_FLAGs; others use local labels.

## 8. Suggested next steps
1. Visually review the schematic in KiCad and tidy the layout.
2. Check the AD9833 module silkscreen/oscillator; update the generator if different.
3. Write the ATmega328P-PU firmware (outline in `speedbox-design.md`).
4. Design the PCB (star ground at C1, heatsink for the OPA548s, ventilation).
5. Bench-check motor voltage/current at 50 and 67.5 Hz, the clipping level, and sync at start-up.
