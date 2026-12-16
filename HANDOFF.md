# Pro-Ject RPM 5.1 custom Speed Box: agent handoff

> **RULE FOR AGENTS: the KiCad files (`speedbox_layout-v2.kicad_sch` and `speedbox_layout-v2.kicad_pcb`, plus `.kicad_pro`/`.kicad_prl`) are always the master.** The user edits them manually in KiCad. **Never modify, regenerate, patch or overwrite them without asking the user first and getting explicit permission.** If KiCad and the docs/generator disagree, KiCad wins: update the docs/generator to match, and propose (don't make) any KiCad changes.

## 1. Goal
Custom Pro-Ject Speed Box for a Pro-Ject RPM 5.1 turntable. Motor label: **Pro-Ject Synchronmotor M400, 16 V AC, 2 VA**, 8.2 uF phase capacitor (inside the turntable) for both 50 and 60 Hz, 300 rpm at 50 Hz / 360 rpm at 60 Hz, two windings, two supply terminals (single-phase feed). The stock adapter is 16 V AC, 500 mA, 8 VA (its capacity, not the motor's draw; the motor draws about 0.125 A). Features:
- 33 / 45 rpm momentary push button (chassis-mounted), rotary encoder fine-tune with push-to-reset (independent 33/45 trims + last speed saved in EEPROM), panel-mounted **TinyTronics TM1637-RED4MINI** 4-digit red 7-segment display (`J4`).
- Priorities: precise and stable rpm, cool running (small plastic enclosure), **simpler beats slightly noisier**.
- Powered from a **28 V regulated DC wall-wart** (user's decision; no mains wiring in the box; gives clean ≥ 16 Vrms BTL headroom).
- **Through-hole parts only.** The AD9833 and TM1637 display are plug-in/off-board modules.
- EU use. 33 rpm = **50.000 Hz**, 45 rpm = **67.500 Hz** (belt stays on the same pulley step).

## 2. Architecture (rev 2.1)
`AD9833 module -> DC block -> 2nd-order Sallen-Key LPF (~330 Hz) -> OPA2604AP gain stage (level trimmer) -> OPA547 A (gain ~7) -> OPA547 B (unity inverter)`, bridge-tied load between OUT_A and OUT_B. Do not ground either motor lead.
- **Arduino Nano V3** (`U2`, snaps into 2x15 2.54 mm female pin headers, footprint `Module:Arduino_Nano`) sets the DDS frequency over hardware SPI mode 2 (`D10` FSYNC, `D11` SDATA, `D13` SCLK). Momentary 33/45 button on `D2` (`SW2`), rotary encoder A/B on `A0`/`A1` + push-to-reset switch on `A2` (one on-board Alps EC11E153440D, `ENC1`), panel-mount Catalex **TM1637-RED4MINI** display on `D3` (`DISP_CLK`) / `D4` (`DISP_DIO`) via JST EH 4-pin vertical header `J4` (`B4B-EH-A`, `1:CLK, 2:DIO, 3:+5V, 4:GND` — same order as the module header; cable = JST EH `EHR-4` housing to 2.54 mm DuPont female, wired 1-to-1; local `C29` 100 nF + `C30` 10 uF/50 V decoupling). Last speed and per-speed fine-tune offsets are stored in EEPROM. Unplug Nano from socket before connecting USB to flash.
- Vmid = +VS/2 (2x10k 0.1% divider + 470 uF/35 V + 100 nF) ≈ 13.8 V; settles in about 7 s, so firmware waits 5 s before enabling the DDS.
- OPA547 B's VIN+ goes to Vmid through `R23` (10k), net `VMID_B`, so +VS collapsing at power-off cannot back-feed the input clamps.
- Gain stage: Rf = 10k 0.1% + RV1 (50k trimmer), Rg = 10k -> gain 2.0-7.0 (~6-9 Vrms min up to ~16.8-17.3 Vrms max clean BTL at 28 V); set the trimmer by scope to what the motor needs without clipping.

## 3. Power chain
DC jack J1 (off-board, 2-pin 5.08 mm terminal) -> F1 (T500mA slow) -> SW1 (off-board SPST >=36 V DC, 2-pin 5.08 mm terminal) -> D1 SB160 (60 V, 1 A) reverse protection -> `+VS` (C1 470 uF/50 V, 100 nF, 10 uF/50 V).
- OPA2604AP (`U3`, ±25 V / 50 V abs max, 48 V operating; inputs (V-)-1 V to (V+)+1 V) and both OPA547 (60 V max) run directly from +VS (~27.6 V on 28 V, up to ~31.3 V on a 30 V +5 % adapter). U3 was changed from OPA2134PA (36 V abs max, too little margin on 30 V) to OPA2604AP: same DIP-8 pinout, so only the Value/Datasheet fields changed; the schematic symbol is still `speedbox:OPA2134` (pin-identical).
- Logic: `+VS` -> L78M05CV (35 V abs max) -> `+5V` (feeds Arduino Nano pin 27 `+5V` directly; do NOT connect `VIN`). With Nano (~25-30 mA) + AD9833 (~5-10 mA) + dimmed TM1637-RED4MINI (~25-30 mA at level 2-3/8) ≈ 65-75 mA, L78M05 dissipates ~1.5-1.7 W -> fitted with PCB-mount **AAVID 531002B02500G** 11 K/W heatsink (`HS1`, grounded, ~17-19 C rise).
- Removed vs rev 1 (30 V): LM2596HV buck, L7824, IRF4905 + gate network, P6KE36A TVS, choke, DPDT switch/bleeder, SB560 diodes, 2200 uF cap. Also removed standalone ATmega328P support parts (ISP header, RESET pull-up, L1/AVCC filter, extra decoupling caps) now handled on the Nano, and replaced PCB indicator LEDs (`D2`, `D3`, `R7`, `R8` retired) with `J4` + `C29`/`C30` for the TM1637-RED4MINI display. Assumes a regulated 28 V adapter that stays <= 30 V unloaded (capacitors on `+VS` are 50 V, diodes are 60 V SB160).
- Old 30 V versions are not in git history; copies are in the session files folder (`gen_schematic_30V_linear.js`, etc.).

## 4. OPA547 facts (verified against TI SBOS056F)
- 7-pin TO-220 (`OPA547T` = staggered leads matching footprint; `OPA547T-1` = straight leads): 1 VIN+, 2 VIN-, 3 ILIM, 4 V-, 5 V+, 6 VO, 7 E/S. Tab = V-. Supply 8-60 V. 500 mA cont / 750 mA peak.
- Swing: at 0.1 A `V+ -1.5 V / V- +0.8 V` typ (`-1.8 V / +1.2 V` worst case); at 0.5 A `V+ -1.9 V / V- +1.3 V` typ (`-2.2 V / +1.6 V` worst case). Gives ~16.4 Vrms worst-case at 0.5 A (~17.3 Vrms typ at 0.2 A) clean BTL from 28 V.
- Quiescent current (normal): 10 mA typ / 15 mA max per amp (E/S open).
- Current limit = 23750 / (31600 + Rcl). Rcl 15k gives about 0.51 A. E/S open = enabled (1 nF on it).
- SB160 (60 V, 1 A) Schottky clamp diodes on each output (to +VS and GND) and 10R + 100 nF Zobel.
- Estimated dissipation ~1.0-1.2 W each typical (~2.0-2.4 W total), up to ~2.0 W each worst case; each OPA547 gets its own PCB-mount **AAVID 531002B02500G** 11 K/W heatsink (`HS2` for `U4`, `HS3` for `U5`, tabs at GND, no insulator needed -> ~12 C rise normal, ~22 C rise worst case).

## 5. Open concerns / unverified
- Real motor current and voltage: measure with the stock adapter (unregulated 16 VAC may read higher than 16 V unloaded). Motor behaviour at 67.5 Hz and 16 Vrms.
- Actual amp dissipation and OPA547 saturation swing at 0.2 A peak (verify on bench).
- U5 input-current abs max (through `R23`) unverified.
- AD9833 module (`J2`): **confirmed** 7-pin blue module (`1: VCC, 2: DGND, 3: SDATA, 4: SCLK, 5: FSYNC, 6: AGND, 7: OUT`; 25 MHz crystal, ~0.60–0.65 Vpp sine output, ~0.093 Hz DDS step). Oscillator ppm still unverified (trimmed out by encoder).
- `TM1637-RED4MINI` (`J4`): **confirmed** Catalex 02/10/2014 board (`1:CLK, 2:DIO, 3:VCC, 4:GND` [square pad], onboard 10 kΩ pull-ups `R1`/`R2` and filter caps `C3`/`C4`). Use ~100 us bit-delay in firmware (Catalex `C3`/`C4` are often 10 nF) and dim brightness (~level 2-3 of 8) to keep `U1` cool and mux noise low.
- Footprints: off-board power/control wiring (`J1`, `SW1`, `SW2`, `J3` = 2-pin) uses 5.08 mm Phoenix screw terminals; `ENC1` (Alps EC11E153440D, on-board, 15 P / 30 detents, pins `A`/`C`/`B` + switch `S1`/`S2` + mounting tabs `MP` to GND) uses `Rotary_Encoder:RotaryEncoder_Alps_EC11E-Switch_Vertical_H20mm`; `J4` (TM1637 display) uses `Connector_JST:JST_EH_B4B-EH-A_1x04_P2.50mm_Vertical`; `J2` (AD9833 module) uses `Connector_PinSocket_2.54mm:PinSocket_1x07_P2.54mm_Vertical`; `F1` uses `Fuse:Fuseholder_Clip-5x20mm_Littelfuse_100_Inline_P20.50x4.60mm_D1.30mm_Horizontal`; `U2` uses `Module:Arduino_Nano` (2x15 female headers); `U4`/`U5` (`OPA547T`) use local `Library:TO-220-7_P2.54x3.7mm_StaggerOdd_Lead3.8mm_Vertical` (do not change); `HS1`/`HS2`/`HS3` (for `U1`, `U4`, `U5`, 11 K/W each, grounded) all use `Heatsink:Heatsink_AAVID_Extruded_531002B02500G_34.9x12.7mm_H25.4mm`; `C1` (470u/50V) is `D10.0/P5.00` (buy a 10 mm diameter part; many 470 uF/50 V caps are 12.5 mm); `C22`/`C25` (100u/50V) are `D8.0/P5.00`; `C15`/`C19` (2.2u film) use `C_Rect_L10.3mm_W5.7mm_P7.50mm_MKS4`; `C28` (10u film in `U4` `Rg` leg to `VMID`, DC gain = 1, fc ≈ 4.8 Hz) uses `C_Rect_L31.5mm_W11.0mm_P27.50mm_MKS4` (`MKS4C051006B00KSSD`).
- Schematic layout never visually reviewed. PCB layout routed (`speedbox_layout-v2.kicad_pcb`, 2-layer, B.Cu GND pour): 4x M3 mounting holes (`MountingHole_3.2mm_M3`, PCB-only). DRC: 0 errors, 0 unconnected, 0 schematic parity issues; 3 warnings (HS1-HS3 heatsink footprints differ from the library copy; harmless).
- Class-D (TPA3116D2) and TDA2030A were considered and rejected (idle power / gain rule / swing).

## 6. Files
| File | Purpose |
|---|---|
| `gen_schematic.js` | Node generator, kept in sync with `speedbox_layout-v2.kicad_sch` (same parts, footprints and nets). Use it to regenerate `speedbox_bom.csv` / `speedbox_nets.txt` (see below). |
| `speedbox_layout-v2.kicad_sch` | KiCad schematic, 73 parts, 37 nets. |
| `speedbox_layout-v2.kicad_pcb` | Routed PCB layout. |
| `Library.pretty`, `fp-lib-table` | Project footprint library `Library`: `TO-220-7_P2.54x3.7mm_StaggerOdd_Lead3.8mm_Vertical` (used by `U4`/`U5`) and a copy of the EC11E footprint (not used; `ENC1` uses the stock `Rotary_Encoder:` one). |
| `gen_pcb.js` | Historical: generated the first PCB from `speedbox.kicad_sch`. Do not run; the PCB is now hand-routed. |
| `speedbox_layout-v2.kicad_pro`, `speedbox_layout-v2.kicad_prl` | Project files (`.kicad_pro` is guarded against overwrite; `.kicad_prl` is not regenerated). |
| `speedbox_bom.csv`, `speedbox_bom.txt`, `speedbox_nets.txt` | Generated BOM CSV, human-readable shopping list, and net report (single-pin nets: none). |
| `speedbox-design.md` | The design document: concept, key numbers, THT substitutions, stages, budget, firmware outline, priced BOM, build notes. |
| `HANDOFF.md` | This file. |

**Workflow:** the KiCad schematic and PCB are the master and are edited only by the user in KiCad (see the rule at the top; never change them without explicit permission). Never write the generator output over them: the generator writes `speedbox.kicad_sch` with fresh random UUIDs, which would break the schematic-PCB links. Mirror any schematic change in `gen_schematic.js`, run it in a temp copy (it writes into its own folder) and copy back only `speedbox_bom.csv` / `speedbox_nets.txt`; then update `speedbox_bom.txt`, `speedbox-design.md` and this file by hand. Retired designators (`R7`, `R8`, `D2`, `D3`, `SW3`) are skipped via `skipRef` and newer parts use explicit `ref` (`J4`, `C29`, `C30`) so they are never reused.

## 7. Tooling and generator quirks
- Node v24 available. KiCad 10 at `%LOCALAPPDATA%\Programs\KiCad\10.0\bin\` (`kicad-cli.exe`, not on PATH). PCB check: `kicad-cli pcb drc --schematic-parity -o drc.rpt speedbox_layout-v2.kicad_pcb`.
- Validate: `kicad-cli sch erc speedbox_layout-v2.kicad_sch -o erc.rpt`. Status: 0 errors, 156 warnings (symbol library not configured; expected, symbols are embedded). Delete `erc.rpt` afterwards.
- All IC pins are typed passive; unused pins are `no_connect`. Power nets (GND, +VS, +5V, VMID) use power symbols with PWR_FLAGs; others use local labels.

## 8. Suggested next steps
1. In the PCB editor, run **Update PCB from Schematic (`F8`)** to carry `U3` = `OPA2604AP` to the board (the `.kicad_pcb` still says `OPA2134PA`). Fix the HS1-HS3 heatsink link first: the PCB heatsinks lost their references (parity DRC: 3 missing + 3 extra footprints), and the schematic (`531102B00000G`, no pins) and PCB (`531102B02100G`, pins) disagree.
2. In KiCad, change `J4`'s Value to `TM1637-RED4MINI 4-digit red display (Catalex, off-board, JST EH 4-pin B4B-EH-A: CLK DIO VCC GND)` (it still says "1x4 2.54mm male header"; `gen_schematic.js`/BOM already use the new text), then `F8`.
3. Write the Arduino Nano V3 firmware (outline in `speedbox-design.md`, using `avishorp/TM1637` with ~100 us bit delay).
4. Bench-check motor voltage/current at 50 and 67.5 Hz, the clipping level, and sync at start-up.
