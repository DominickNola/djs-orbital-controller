# DJS-1000 + TB-03 + HYDRASYNTH // ORBITAL CONSOLE `V2.3`
<img width="2160" height="1309" alt="IMG_3327" src="https://github.com/user-attachments/assets/42772d15-2827-41a8-a132-8b5cbd3d77a3" />

Lean, zero-audio-bloat, single-screen dark-mode touchscreen MIDI hub (`index.html` + `banks.json`) that drives a **Pioneer DJS-1000**, a **Roland Boutique TB-03**, and an **ASM Hydrasynth Deluxe** in sub-millisecond lockstep from **CDJ-3000 Pro DJ Link** telemetry and **Inessa** 4-voice harmony.

- **Live Preview (GitHub Pages):** `https://dominicknola.github.io/djs-orbital-controller/`
- **Single job:** Fast MIDI phrase firing, `BACK` vs. `LEAD` bank switching, polyphonic DSP macro sculpting, and deterministic hardware track scoring. Zero audio hosting, zero piano rolls, zero sample editors.

---

## Core Architecture

1. **1-Tap `[ DJS-1000 | TB-03 ACID | HYDRA ]` 3-Way Deck Flip (Single Clock Brain):**
   - One lookahead PLL clock drives independent WebMIDI output ports for the **DJS-1000** (`Ch 1–16`), **Roland TB-03** (`Ch 2`), and **ASM Hydrasynth Deluxe** (`Ch 3 LOWER` + `Ch 4 UPPER`), with persistent **`303: ON/MUTE`**, **`HYD: ON/MUTE`**, **`UPR: SEQ/LIVE KEYS`**, **`COUPLE`** (links DJS `DARK ↔ BITE` across all 3 machines), **`2B VACUUM`**, and **`KILL ALL`**.
2. **Strict `BACK` vs. `LEAD` Safety Gate:**
   - **`BACK` (`01–05`):** Tucked percussion, sub-cutoff acid pockets, and `LOWER`-only `Inessa` dub chords/pads designed to sit cleanly underneath live CDJ-3000 tracks. **1-tap phrase/bar-quantized switching.**
   - **`LEAD` (`11–15`):** Full kick/sub stems (DJS), wide-open screaming 303 leads (TB-03), and 16-voice bi-timbral Hydrasynth swells + Mutant FM hooks. Protected behind the **`ARM LEAD`** safety latch.
3. **Pioneer DJS-1000 16-Channel Protocol (Manual pp. 52–56):**
   - `Ch 1–16` = `Tracks 1–16` (`Notes 24–72`, **`Note 48` = `±0 st` root**), **`35ms` Pre-Commit `CC 0` Scene Guard**, Left Arc **`POCKET ↔ AIR`** (`CC 27–29`), Right Arc **`DARK ↔ BITE`** (`CC 46–48` + `CC 17`, protecting `LEAD` kick), and Core X-Y **`WARP × SWING`** (`CC 21/23/61`).
4. **Roland TB-03 Acid Protocol (Official Roland MIDI Chart):**
   - `Velocity >= 100` hardware Accent, **`CC 102` (`SLIDE STATUS = 127`)** + overlapping legato gate ties, Core X-Y **`CUTOFF (CC 74)` × `RESONANCE (CC 71)`**, Arcs **`RUBBER ↔ SCREAM`** (`CC 12/16/17`) & **`TIGHT ↔ DUB ECHO`** (`CC 75/18/19`), and **16-Step Radial Ring Pips** (`DEFAULT → ACCENT → SLIDE → MUTE`).
5. **ASM Hydrasynth Deluxe Bi-Timbral & `0xA0` Polyphonic Aftertouch Engine (`v2.3`):**
   - Voices `Inessa`'s true 4-note chord inversions (`[Bass, Tenor, Alto, Soprano]`) across `LOWER` (`Ch 3`) and `UPPER` (`Ch 4`, with 1-tap `UPR: LIVE KEYS` split so you can solo on the 73-key PolyTouch bed + 26" Ribbon).
   - Drives universal Hydrasynth **`Macros 1–8` (`CC 16–23`)** via the Orbital ring and pulses per-note **MIDI 1.0 Polyphonic Key Pressure (`0xA0`)** on individual upper chord extensions (`3rd/7th/9th`) via the 16-segment radial ring (`DEFAULT → POLY-AT → STAB → MUTE`).
6. **Collapsible Offline Track Score Runner (`Experiment #001`) & `prolink-stage` `.mp4` Cue Exporter (`v2.3`):**
   - Tap **`SCORE ▾`** to open the zero-DAW Chapter Strip (`EXP #001 // AIR-LOCK PROTOCOL` built in), featuring physical micro-envelope chokes, Groove Gravity sub-step shifts, 1-sample stereo ghost ping-pong (`CC 10` + `CC 21`), **`HOLD`** chapter vamping, human-wins touch overrides, and **`MP4 CUES ↓`** (`MM:SS.mmm` visual cue JSON for `prolink-stage`).
7. **External Crate Receiver & Loopmasters Sub-Step Nuance:**
   - Hot-loads `<name>.orbital.json` crates (or `.orbital-score.json` scores) via **`CRATE`**, drag-and-drop, or `BroadcastChannel('orbital-crate')`. Companion app spec: [`CRATE_MINER_HANDOFF.md`](./CRATE_MINER_HANDOFF.md).

---

## Local Booth Quick Start & Tests

```bash
npm test
npm start
```
