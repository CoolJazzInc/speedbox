# Pro-Ject RPM 5.1 custom Speed Box: agent handoff

## 1. Goal
Custom Pro-Ject Speed Box for a Pro-Ject RPM 5.1 turntable. Motor label: **Pro-Ject Synchronmotor M400, 16 V AC, 2 VA**, 8.2 uF phase capacitor (inside the turntable) for both 50 and 60 Hz, 300 rpm at 50 Hz / 360 rpm at 60 Hz, two windings, two supply terminals (single-phase feed). The stock adapter is 16 V AC, 500 mA, 8 VA (its capacity, not the motor's draw; the motor draws about 0.125 A). Features:
- 33 / 45 rpm momentary push button (chassis-mounted), rotary encoder fine-tune with push-to-reset (independent 33/45 trims + last speed saved in EEPROM), 2 PCB-mounted LEDs showing the selected speed.
- Priorities: precise and stable rpm, cool running (small plastic enclosure), **simpler beats slightly noisier**.
- Powered from a **28 V regulated DC wall-wart** (user's decision; no mains wiring in the box; gives clean ≥ 16 Vrms BTL headroom).
- **Through-hole parts only.** The AD9833 is a breakout module (chip is MSOP-10 only).
- EU use. 33 rpm = **50.000 Hz**, 45 rpm = **67.500 Hz** (belt stays on the same pulley step).

## 2. Architecture (rev 2.1)
`AD9833 module -> DC block -> 2nd-order Sallen-Key LPF (~330 Hz) -> OPA2134PA gain stage (level trimmer) -> OPA547 A (gain ~7) -> OPA547 B (unity inverter)`, bridge-tied load between OUT_A and OUT_B. Do not ground either motor lead.
- **Arduino Nano V3** (`U2`, snaps into 2x15 2.54 mm female pin headers, footprint `Module:Arduino_Nano`) sets the DDS frequency over hardware SPI mode 2 (`D10` FSYNC, `D11` SDATA, `D13` SCLK). Momentary 33/45 button on `D2` (`SW2`), rotary encoder A/B on `A0`/`A1` (`ENC1`) + push-to-reset switch on `A2` (`SW3`), PCB-mounted LEDs on `D3`/`D4`. Last speed and per-speed fine-tune offsets are stored in EEPROM. Unplug Nano from socket before connecting USB to flash.
- Vmid = +VS/2 (2x10k 0.1% divider + 470 uF/35 V + 100 nF) ≈ 13.8 V; settles in about 7 s, so firmware waits 5 s before enabling the DDS.
- OPA547 B's VIN+ goes to Vmid through `R23` (10k), net `VMID_B`, so +VS collapsing at power-off cannot back-feed the input clamps.
- Gain stage: Rf = 10k 0.1% + RV1 (50k trimmer), Rg = 10k -> gain 2.0-7.0 (~6-9 Vrms min up to ~16.8-17.3 Vrms max clean BTL at 28 V); set the trimmer by scope to what the motor needs without clipping.

## 3. Power chain
DC jack J1 (off-board, 2-pin 5.08 mm terminal) -> F1 (T500mA slow) -> SW1 (off-board SPST >=36 V DC, 2-pin 5.08 mm terminal) -> D1 SB160 (60 V, 1 A) reverse protection -> `+VS` (C1 470 uF/50 V, 100 nF, 10 uF/50 V).
- OPA2134PA (36 V abs max) and both OPA547 (60 V max) run directly from +VS (~27.6 V).
- Logic: `+VS` -> L78M05CV (35 V abs max) -> `+5V` (feeds Arduino Nano pin 27 `+5V` directly; do NOT connect `VIN`). With Nano + AD9833 + 1 LED (~35-45 mA), L78M05 dissipates ~0.8-1.0 W -> **use a small clip-on TO-220 heatsink**.
- Removed vs rev 1 (30 V): LM2596HV buck, L7824, IRF4905 + gate network, P6KE36A TVS, choke, DPDT switch/bleeder, SB560 diodes, 2200 uF cap. Also removed standalone ATmega328P support parts (ISP header, RESET pull-up, L1/AVCC filter, extra decoupling caps) now handled on the Nano. Assumes a regulated 28 V adapter that stays <= 30 V unloaded (capacitors on `+VS` are 50 V, diodes are 60 V SB160).
- Old 30 V versions are not in git history; copies are in the session files folder (`gen_schematic_30V_linear.js`, etc.).

## 4. OPA547 facts (verified against TI SBOS056F)
- 7-pin TO-220 (`OPA547T` = staggered leads matching footprint; `OPA547T-1` = straight leads): 1 VIN+, 2 VIN-, 3 ILIM, 4 V-, 5 V+, 6 VO, 7 E/S. Tab = V-. Supply 8-60 V. 500 mA cont / 750 mA peak.
- Swing: at 0.1 A `V+ -1.5 V / V- +0.8 V` typ (`-1.8 V / +1.2 V` worst case); at 0.5 A `V+ -1.9 V / V- +1.3 V` typ (`-2.2 V / +1.6 V` worst case). Gives ~16.4 Vrms worst-case at 0.5 A (~17.3 Vrms typ at 0.2 A) clean BTL from 28 V.
- Quiescent current (normal): 10 mA typ / 15 mA max per amp (E/S open).
- Current limit = 23750 / (31600 + Rcl). Rcl 15k gives about 0.51 A. E/S open = enabled (1 nF on it).
- SB160 (60 V, 1 A) Schottky clamp diodes on each output (to +VS and GND) and 10R + 100 nF Zobel.
- Estimated dissipation ~2.0-2.8 W total at 28 V (~1.0-1.4 W per amp); one shared heatsink <=10 K/W (~6-8 K/W preferred; tabs at GND, no insulator). Target heatsink <= about 55 C.

## 5. Open concerns / unverified
- Real motor current and voltage: measure with the stock adapter (unregulated 16 VAC may read higher than 16 V unloaded). Motor behaviour at 67.5 Hz and 16 Vrms.
- Actual amp dissipation and OPA547 saturation swing at 0.2 A peak (verify on bench).
- U5 input-current abs max (through `R23`) unverified.
- AD9833 module (`J2`): **confirmed** 7-pin blue module (`1: VCC, 2: DGND, 3: SDATA, 4: SCLK, 5: FSYNC, 6: AGND, 7: OUT`; 25 MHz crystal, ~0.60–0.65 Vpp sine output, ~0.093 Hz DDS step). Oscillator ppm still unverified (trimmed out by encoder).
- Footprints: all off-board wiring (`J1`, `SW1`, `SW2`, `SW3`, `J3` = 2-pin; `ENC1` = 3-pin) uses 5.08 mm Phoenix screw terminals; `U2` uses `Module:Arduino_Nano` (2x15 female headers); `U4`/`U5` (`OPA547T`) use local `Library:TO-220-7_P2.54x3.7mm_StaggerOdd_Lead3.8mm_Vertical` (do not change); `C1` (470u/50V) is `D12.5/P5.00` and `C22`/`C25` (100u/50V) are `D8.0/P3.50`. The 2.2 uF film cap footprint (7.2 x 5.5 mm) is probably too small; check when the part is chosen.
- Schematic layout never visually reviewed. No PCB yet.
- Class-D (TPA3116D2) and TDA2030A were considered and rejected (idle power / gain rule / swing).

## 6. Files
| File | Purpose |
|---|---|
| `gen_schematic.js` | **Source of truth.** Node generator for the schematic, BOM and nets. Run `node gen_schematic.js`. |
| `speedbox.kicad_sch` | Generated KiCad schematic, 71 parts, 38 nets. |
| `speedbox.kicad_pro`, `speedbox.kicad_prl` | Project files (`.kicad_prl` is old, not regenerated). |
| `speedbox_bom.csv`, `speedbox_nets.txt` | Generated BOM and net report (single-pin nets: none). |
| `speedbox-design.md` | The design document: concept, key numbers, THT substitutions, stages, budget, firmware outline, priced BOM (about EUR 115), build notes. |
| `HANDOFF.md` | This file. |

Do not hand-edit the `.kicad_sch`; edit the generator and regenerate. Designators are assigned by the generator and renumber when parts are added or removed (add new parts at the end of the last section); `speedbox_bom.csv` is the authority.

## 7. Tooling and generator quirks
- Node v24 available. KiCad 10 at `C:\Program Files\KiCad\10.0\bin\` (`kicad-cli.exe`).
- Validate: `kicad-cli sch erc speedbox.kicad_sch -o erc.rpt`. Status: 0 errors, 147 warnings (symbol library not configured; expected, symbols are embedded). Delete `erc.rpt` afterwards.
- All IC pins are typed passive; unused pins are `no_connect`. Power nets (GND, +VS, +5V, VMID) use power symbols with PWR_FLAGs; others use local labels.

## 8. Suggested next steps
1. Visually review the schematic in KiCad and tidy the layout.
2. Write the Arduino Nano V3 firmware (outline in `speedbox-design.md`).
3. Design the PCB (star ground at C1, heatsink for the OPA547s, clip-on heatsink for L78M05, ventilation).
4. Bench-check motor voltage/current at 50 and 67.5 Hz, the clipping level, and sync at start-up.
