# Pro-Ject RPM 5.1 custom Speed Box: agent handoff

## 1. Goal
Custom Pro-Ject Speed Box for a Pro-Ject RPM 5.1 turntable (single-phase synchronous motor, 16 V AC / 500 mA, phase capacitor assumed inside the turntable). Features:
- 33 / 45 rpm switch, fine-tune knob, 2 LEDs showing the selected speed.
- Priorities: precise and stable rpm, clean power, minimal noise and ripple.
- Powered from a **30 V DC wall-wart** (user's decision; no mains wiring in the box). The user's turntable is currently powered by a standard 16 V wall-wart (assumed AC with a 2-conductor plug).
- **Through-hole parts only (user requirement).** No SMD anywhere in the BOM; the AD9833 is a breakout module, since the chip is MSOP-10 only.
- EU use. The belt stays on the same pulley step: 33 rpm = **50.000 Hz**, 45 rpm = **67.500 Hz** (belt on the 33⅓-at-50 Hz step).

## 2. Architecture (current)
`AD9833 module (on-board oscillator) -> DC block -> 2nd-order Sallen-Key LPF (~330 Hz) -> OPA2134PA gain stage (level trimmer, on a regulated +24 V rail from L7824CV) -> OPA548 A (gain ~7) -> OPA548 B (unity inverter)`.
- The motor is driven bridge-tied-load between OUT_A and OUT_B. Do not ground either motor lead.
- ATmega328P-PU (DIP-28, internal 8 MHz) sets the DDS frequency over SPI mode 2 (AD9833). Firmware FREQ word uses the module's actual oscillator frequency (typ. 25 MHz, verify).
- The pot (fine-tune) is read on ADC (PC0) with AVCC as the reference. The switch (PD2) selects 33/45. LEDs on PD3/PD4.
- Vmid = +VS/2 (2x10k 0.1% divider + 470 uF/25 V + 100 nF, no buffer; the OPA445 buffer was removed on user request). 15 V at 30 V. Settles in about 7 s, so firmware waits 5 s before enabling the DDS.
- Level: Vrms is about 2.996 x stage gain. Stage gain Rf = 33k + RV2 (20k trimmer), Rg = 10k -> gain 4.3-6.3 -> about 13-19 Vrms. The OPA548 limits at about 17 Vrms on 30 V. Target is 16 Vrms.

## 3. Power chain
DC jack -> SW1 power switch (DPDT ON-ON; pole 1 in series with the jack's + lead, pole 2 connects +VS to GND through R1 100 R 2 W when off so the reservoir and LEDs drop out quickly) -> IRF4905 P-MOSFET reverse protection (TO-220) -> 5x20 T2A fuse + holder -> TVS P6KE36A -> 10 uH radial choke -> `+VS` (C1 2200 uF/50 V, 100 nF, 10 uF/50 V).
- Op-amp rail: `+VS` -> L7824CV -> `+24V` -> OPA2134PA only (36 V max part, so it is kept off +VS).
- Logic: `+VS` -> **LM2596HV buck module (adjustable, set to 6.5 V before fitting, 4-pin header J2)** -> `+6V5` -> L78M05CV -> `+5V` -> 10 uH -> `AVCC`. The input ferrite bead, its 100 nF cap and the 47 uF cap on +5V were removed on user request.
- The buck replaces a linear drop of 25 V (about 0.75 W in the L78M05); the L78M05 now only drops about 1.5 V.
- Module IN-/OUT- both go to GND (non-isolated). Header pin order IN+, IN-, OUT+, OUT- is an assumption; check against the actual board.
- Check the module's input caps are rated >=50 V. Secure the trimmer after setting.
- Q1's TO-220 tab is the drain (= +VS input); keep it isolated.

## 4. OPA548 facts (verified against the TI datasheet SBOS070D)
- 7-pin TO-220: 1 VIN+, 2 VIN-, 3 ILIM, 4 V-, 5 V+, 6 VO, 7 E/S. Tab = V-. Supply 8-60 V.
- Swing at 0.6 A: V+ -2.4 V / V- +1.3 V worst case. Input common-mode max: V+ - 3 V.
- Current limit = 71250 / (13750 + Rcl). Rcl 33.2k gives about 1.5 A (ILIM to V-). E/S open = enabled (1 nF on it).
- Use Schottky clamp diodes (>=5 A, SB560 on each output to +VS and GND) and a 10R + 100 nF snubber.
- Dissipation is about 2.7 W per amp at 30 V. A shared heatsink at 8-10 K/W or better is fine (tabs are at GND potential).

## 5. Open concerns / unverified
- OPA2134PA runs from the regulated 24 V rail (36 V max part). The OPA2990 (SOIC only, 40 V) was dropped for the through-hole rule. Use a regulated adapter that stays at or under about 32 V.
- **AD9833 module:** pinout REF, VCC, GND, DAT, CLK, FNC, OUT (from the DeepBlueMbedded page; REF left open, single GND), 2.3-5.5 V supply and 0.6-0.9 Vpp output are taken from that page. The on-board oscillator frequency/ppm is unverified; it replaces the 2.5 ppm TCXO. Restoring the TCXO needs an SMD adapter, which the user ruled out.
- Unverified part values (from memory, check datasheets): IRF4905 Rds(on)/Vgs, P6KE36A (standoff about 30.8 V, clamp about 50 V), L7824CV dropout and current, Fastron 07P-class choke current rating, ATmega DIP-28 pin mapping (derived from the standard pinout).
- 100 nF ceramics on +VS should be rated >=50 V.
- Unverified: that the RPM 5.1 motor is single-phase with its capacitor inside the turntable; motor behaviour at 67.5 Hz on about 16 Vrms; the LM2596HV header pinout; the buck thermals; the class-D alternative (TPA3116D2) was never datasheet-checked. The footprint names were checked to exist in the KiCad 10 library, but the toggle switch (pin header) and DC jack are stand-ins.
- The schematic layout has not been visually reviewed (an Edge headless screenshot hung; KiCad was opened for the user, who may review it).
- No PCB has been designed yet.

## 6. Files (folder `C:\Users\LV6751\Documents\rpm-speedbox\`)
| File | Purpose |
|---|---|
| `gen_schematic.js` | **Source of truth.** Node generator for the KiCad schematic, BOM and net report. Run `node gen_schematic.js`. The circuit is defined in the `S('...', [...])` section blocks. IC symbols come from the `ic(...)` calls near the top. |
| `speedbox.kicad_sch` | Generated KiCad 8+ schematic (format 20231120), A0, 80 parts, 44 nets. |
| `speedbox.kicad_pro`, `speedbox.kicad_prl` | Generated project files. |
| `speedbox_bom.csv`, `speedbox_nets.txt` | Generated BOM (refs, values, THT footprints) and net report (single-pin nets: none). |
| `svg\speedbox.svg` | Earlier schematic export; stale (before the buck and THT changes). |
| `speedbox-design-dc.md` | Design write-up of the current DC/BTL through-hole version, with the SMD-to-THT substitution table and the priced BOM. |
| `speedbox-design.md` | Concept, key numbers, digital/DDS part and firmware outline. The old mains/toroid content was removed and now points to the DC doc. |
| `HANDOFF.md` | This file. |

Do not hand-edit the `.kicad_sch`; edit the generator and regenerate.

## 7. Tooling and generator quirks
- No Python or Go on this machine; Node v24 is available. KiCad 10.0.8 is installed at `%LOCALAPPDATA%\Programs\KiCad\10.0\bin\` (`kicad.exe`, `kicad-cli.exe`).
- Validate with `kicad-cli sch erc speedbox.kicad_sch -o erc.rpt`. Current status: 0 errors, about 200 warnings, all symbol-library-not-configured (symbol library `speedbox`). These are expected: the symbols are embedded. No footprint-link warnings remain (all footprint names exist in the KiCad 10 libraries under `%LOCALAPPDATA%\Programs\KiCad\10.0\share\kicad\footprints`).
- Export the netlist with kicad-cli to confirm nets match `speedbox_nets.txt`.
- All IC pins are typed passive; unused pins are `no_connect`. Power nets (GND, +VS, +24V, +5V, VMID, AVCC) use power symbols with PWR_FLAGs; other nets use local labels (including `+6V5`).
- Delete temp files (`erc.rpt`, `kicad.net`) after use.

## 8. Suggested next steps
1. Visually review the schematic in KiCad and tidy the layout.
2. Check the AD9833 module's silkscreen and oscillator frequency, and the LM2596HV board pinout; update `gen_schematic.js` if they differ.
3. Write the ATmega328P-PU firmware (outline is in `speedbox-design.md`): AD9833 SPI mode 2, MCLK = module oscillator, FREQ word = f x 2^28 / MCLK, 50.000 / 67.500 Hz plus a fine trim from the ADC; the LEDs show the selection.
4. Design the PCB (star ground at C1, a heatsink for the OPA548s, keep the buck away from the analog front end and the DDS module).
5. Bench-check the motor voltage (target 16 Vrms), the current limit, and sync at start-up and at 45 rpm.
