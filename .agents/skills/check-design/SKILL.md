---
name: check-design
description: >-
  Performs a thorough pre-fabrication senior hardware engineering design review
  directly on raw KiCad files (.kicad_sch and .kicad_pcb). Use when the user
  asks to "check design", review, audit, or inspect a KiCad schematic or PCB
  before fabrication for electrical, pinout, power, bus, thermal, signal-integrity,
  and DFM/DFA defects beyond standard ERC/DRC.
---

# Check Design — Pre-Fabrication KiCad Hardware Review

Act as a senior hardware engineer performing a thorough pre-fabrication design review directly on raw KiCad S-expression files (`.kicad_sch` and `.kicad_pcb`). Combine deterministic S-expression parsing with engineering judgment to detect electrical, pinout, thermal, signal-integrity, and manufacturing defects that standard ERC/DRC miss.

## Workflow

### Step 1 — Locate Target Files (Never Overwrite User Files)
1. Identify the active `.kicad_sch` and `.kicad_pcb` files in the workspace (check `.kicad_pro` base name or ask if multiple unrelated boards exist).
2. Never modify the user's `.kicad_sch` or `.kicad_pcb` files during a review. If running `kicad-cli` with `--refill-zones`, run it on a temporary copy in the scratch directory.

### Step 2 — Run Deterministic S-Expression Analysis
Run the bundled zero-dependency parser script ([analyze_kicad.js](./scripts/analyze_kicad.js)) against the project files:

```powershell
node ".agents/skills/check-design/scripts/analyze_kicad.js" --pcb "<path/to/board.kicad_pcb>" --sch "<path/to/board.kicad_sch>"
```
*(Pass only `--sch` or `--pcb` if the other file does not exist yet.)*

The script handles **both KiCad 7/8/9 `(net <id> "<name>")` and KiCad 10 `(net "<name>")`** formats, extracts exact millimeter geometry, maps `.kicad_sch` `(lib_symbols ...)` pin names & electrical types to `.kicad_pcb` world-transformed pad coordinates, and computes exact Euclidean distances, clearances, trace widths, via annular rings, and zone stats.

### Step 3 — Run KiCad CLI Verification (If Available)
If `kicad-cli` is installed, also run read-only checks to catch baseline ERC/DRC/parity issues and inspect 3D renders for mechanical/thermal interference:
- `kicad-cli sch erc --severity-all -o <scratch>/erc.rpt <file.kicad_sch>`
- `kicad-cli pcb drc --schematic-parity --severity-all -o <scratch>/drc_parity.rpt <file.kicad_pcb>`
- `kicad-cli pcb drc --refill-zones --severity-all -o <scratch>/drc_refill.rpt <scratch>/copy.kicad_pcb`
- Optionally render top & bottom 3D views (`kicad-cli pcb render --side top|bottom`) to visually verify silkscreen, connector orientation, heatsinks, and mechanical clearances.

### Step 4 — Deep Engineering Review Checklist
Cross-reference the script report with targeted reads of the raw `.kicad_sch` and `.kicad_pcb` files across all five domains below. Do **not** blindly repeat script output—interpret every anomaly as a hardware engineer and filter false positives.

#### 0. Parsing Strategy & Assumptions
- **Use `.kicad_pcb` for connectivity** when present (every pad, segment, via, and zone already carries its resolved net). Only trace `(wire (pts ...))` coordinates in `.kicad_sch` if `.kicad_pcb` is missing.
- **Use `.kicad_sch` `(lib_symbols ...)` for meaning** (human-readable pin names like `TX`, `GATE`, `EN`, `VCC` and pin electrical types: `input`, `output`, `power_in`, `passive`, `no_connect`).
- **Units & stackup:** All KiCad dimensions are in millimeters (`mm`). Read `(setup (stackup ...))` in `.kicad_pcb` for copper thickness; if absent, explicitly assume **`0.035 mm` (1 oz Cu)**.

#### 1. Power & Ground Architecture
- **Net & Rail Audit:** List all power and ground rails (`+VS`, `+5V`, `+3V3`, `VBUS`, `VMID`, `GND`, `AGND`, etc.) and verify supply topology.
- **Voltage Domain Mismatches:** Cross-reference every IC's `Value` and datasheet operating range with the rails connected to its power and I/O pads. Flag out-of-spec supply voltages (including unloaded wall-wart/absolute-max margin) or logic pins crossing voltage domains without level shifting.
- **Decoupling Capacitor Placement (Geometry Check):** Verify Euclidean pad-to-pad distance from each IC's power/ground pins to its local bypass caps (`C*`). Flag decoupling caps further than ~`3–5 mm` (or ~`8–10 mm` for large THT parts) or routed through long, thin traces.
- **Floating Control Pins:** Inspect control/enable pins (`EN`, `RESET`, `RST`, `BOOT`, `PG`, `SHDN`, `CE`, `OE`, `WP`, `STBY`, `E/S`). Flag any pin with no net / `(net 0 "")` unless intentionally floating per datasheet (e.g., internal pull-up/pull-down) or explicitly marked `no_connect` with rationale.

#### 2. Component Pinouts, Footprints & Ratings
- **Symbol-to-Footprint Pinout Verification:** Compare `(pin ... (name "...") (number "..."))` in `(lib_symbols ...)` against physical `(pad "<num>" ...)` positions in `.kicad_pcb`—especially for MOSFETs (`Q*`), BJTs, diodes (`D*`), LEDs, regulators/op-amps (`U*`), and connectors (`J*`).
- **Common Pinout Traps:** Check for SOT-23 pin 1/2/3 swaps (`G-S-D` vs `B-E-C`), diode anode/cathode reversals (`1/2` vs `A/K`), TO-220 tab potential vs heatsink grounding, and mirrored/back-mounted connectors on `(layer "B.Cu")`.
- **Passive Ratings & Values:** Check capacitor voltage ratings (`Value` / properties) against rail voltage (flag `< 1.5×–2×` rail voltage, especially electrolytics & DC-biased MLCCs). Flag small-package resistors (`0402`/`0603`) in series with high-current power nets or suspiciously low LED current-limiting resistors.

#### 3. Communication Buses & Clocks
- **UART (`TX`/`RX`):** Flag if two devices' `TX` pins share a net or two `RX` pins share a net.
- **I²C (`SDA`/`SCL`):** Verify pull-up resistors (`R*`, typically `2.2 kΩ–10 kΩ`) to the matching logic rail—unless verified to be populated on an attached breakout module.
- **USB-C & Differential Pairs:** For USB-C receptacles, verify `CC1` and `CC2` each have a **separate** `5.1 kΩ` resistor to `GND` (never tied together to one resistor). Check `D+`/`D-` polarity and compare total segment lengths.
- **Crystals (`Y*` / `X*`):** Check physical distance between crystal, load capacitors, and MCU oscillator pads. Flag unrelated signal traces passing directly beneath the crystal on the same or adjacent layer.

#### 4. PCB Layout, Trace Widths & Thermal Management
- **Trace Width vs. Current:** Check minimum widths on power, motor, and high-current ground nets against assumed current and copper weight (`IPC-2152`/`IPC-2221`). Flag narrow traces (`≤ 0.25 mm`) on power/high-current nets.
- **Via Current & Stitching:** Flag high-current nets transitioning layers through a single small via (`drill ≤ 0.3 mm`) instead of enlarged or multiple stitched vias.
- **Ground Plane & Return Paths:** Verify a solid ground zone exists on 2+ layer boards, check for fragmented islands, and flag high-speed or sensitive analog traces crossing slots/splits in the reference plane.
- **Thermal Pads, Heatsinks & Sensitive Nodes:** Check exposed thermal pads (`EP` or high-numbered pads) for thermal vias inside the pad bbox connecting to a copper pour. For PCB-mount grounded heatsinks (`HS*`), flag non-GND `F.Cu` traces routed underneath the aluminum base/fins. Flag long high-impedance op-amp inverting/summing nodes (`-IN`).

#### 5. Mechanical & Manufacturing (DFM/DFA)
- **Board Edge Clearance:** Parse `Edge.Cuts` bounding box; flag pads or copper tracks `< 0.3–0.5 mm` from the board edge (unless intentionally edge-mounted connectors).
- **Extreme DFM Limits:** Flag tracks `< 0.127 mm` (`5 mil`), via drills `< 0.20 mm`, or annular rings `(size - drill) / 2 < 0.10 mm` unless an HDI process is specified.
- **Copper Clearances & Unconnected Pads:** Review tightest track-to-track, track-to-pad, and high-voltage clearances. Scan non-mechanical (`smd`/`thru_hole`) pads with missing/empty nets and cross-check against `.kicad_sch` `no_connect` markers.
- **Mechanical/Assembly Ergonomics:** Check mounting-hole screw-head clearances, polarized connector silkscreen (`+`/`-` on power jacks, pin-1 markers), trimmer/knob/USB accessibility, and electrolytic capacitor proximity to hot heatsinks.

---

## Output Format (Mandatory)

Group all findings strictly by severity:

1. **Critical (Will fail or cause damage):** Pinout mismatches, shorts, voltage-domain errors, missing USB-C CC resistors, severely undersized power traces, uninsulated high-voltage copper under grounded metal.
2. **Warning (Instability or reliability risk):** Distant decoupling caps, missing I²C pull-ups, single-via power transitions, thermal bottlenecks, long high-Z analog nodes, tight edge clearances.
3. **Suggestion (DFM / Best practices):** Extra stitching vias, test points, silkscreen/polarity markers, uniform drill/via sizes.

For **every** finding, include all four fields:
- **Reference Designator & Pad/Pin** (e.g., `U2 Pin 4 / Pad 4`)
- **Net Name** (e.g., `+3V3`, `Net-(U2-EN)`)
- **Exact Evidence from File** (e.g., `segment width 0.20 mm`, `distance 14.2 mm from U2.27`, `F.Cu trace passes under HS1 base`)
- **Concrete Fix**

Always end with an **Assumptions & Scope** section stating copper weight (from `(stackup ...)` or `1 oz` default), assumed rail/load currents, whether datasheets or off-board module schematics were verified, and any missing/truncated files—never guess silently.
