# DJS-1000 + TB-03 ORBITAL PHRASE CONTROLLER `// V2.2`

Lean, zero-audio-bloat, single-screen dark-mode touchscreen MIDI console (`index.html` + `banks.json`) that drives a **Pioneer DJS-1000** and a **Roland Boutique TB-03** in sub-millisecond lockstep from **CDJ-3000 Pro DJ Link** telemetry and **Inessa** harmony.

- **Live Preview (GitHub Pages):** `https://dominicknola.github.io/djs-orbital-controller/`
- **Single job:** Fast MIDI phrase firing, `BACK` vs. `LEAD` bank switching, polyphonic DSP macro sculpting, and harmonic acid control. Zero audio hosting, zero piano rolls, zero sample editors.

---

## Core Architecture

1. **1-Tap `[DJS-1000 | TB-03 ACID]` Deck Flip (Single Clock Brain):**
   - One lookahead PLL clock drives independent WebMIDI output ports for the **DJS-1000** (`Ch 1–16`) and **Roland TB-03** (`Ch 2`), with persistent **`303: ON/MUTE`**, **`COUPLE`** (links DJS `DARK ↔ BITE` to TB-03 `CUTOFF + OVERDRIVE`), **`2B VACUUM`**, and **`KILL ALL`** across both boxes simultaneously.
2. **Strict `BACK` vs. `LEAD` Safety Gate:**
   - **`BACK` (`01–05`):** Tucked percussion & sub-cutoff acid pockets designed to sit cleanly underneath live CDJ-3000 tracks. **1-tap phrase/bar-quantized switching.**
   - **`LEAD` (`11–15`):** Full kick/sub stems (DJS) and wide-open screaming 303 leads (TB-03). Protected behind the **`ARM LEAD`** safety latch (auto-relocks on return to `BACK`).
3. **Pioneer DJS-1000 16-Channel Protocol (Manual pp. 52–56):**
   - `Ch 1–16` = `Tracks 1–16` (`Notes 24–72`, **`Note 48` = `±0 st` root**), **`35ms` Pre-Commit `CC 0` Scene Guard**, Left Arc **`POCKET ↔ AIR`** (`CC 27–29`), Right Arc **`DARK ↔ BITE`** (`CC 46–48` + `CC 17`, protecting `LEAD` kick), and Core X-Y **`WARP × SWING`** (`CC 21/23/61`).
4. **Roland TB-03 Acid Protocol (Official Roland MIDI Chart):**
   - **External Phrase Authority:** Solves the TB-03's lack of MIDI `Program Change` by firing harmonic-degree patterns directly on `Ch 2`.
   - **Authentic `ACCENT` & `SLIDE`:** `Velocity >= 100` triggers hardware ACB Accent; Slide steps fire **`CC 102` (`SLIDE STATUS = 127`)** + overlapping legato gate ties.
   - **Full CC Macro Sculpting:** Core X-Y **`CUTOFF (CC 74)` × `RESONANCE (CC 71)`**, Left Arc **`RUBBER ↔ SCREAM`** (`CC 12 Env Mod` + `CC 16 Accent` + `CC 17 Overdrive`), Right Arc **`TIGHT ↔ DUB ECHO`** (`CC 75 Decay` + `CC 18/19 Delay`), plus **16-Step Radial Ring Pips** (tap any segment on the ring to cycle `DEFAULT → ACCENT → SLIDE → MUTE`).
5. **16-Bar Multi-Touch Phrase Span (`BAR 01–16`) & Inessa Harmonic Sync:**
   - Single-tap `N` for `01 → N` length; 2-finger chord or drag `[A .. B]` to trap turnaround loops; passive `BroadcastChannel('inessa-state')` listener keeps both DJS tonal stabs and TB-03 acid riffs locked to Inessa's live chord voicing.
6. **External Crate Receiver & Loopmasters Sub-Step Nuance (`v2.2`):**
   - Hot-loads external `<name>.orbital.json` crates via the **`CRATE`** header button, browser drag-and-drop, or live `BroadcastChannel('orbital-crate')` push from the standalone **Loopmasters Crate Miner** app—preserving multi-bar `barSpan` phrases and sub-step `microOffset` pocket timing (`-0.45 .. +0.45` 16th) while automatically locking `ARM LEAD` off.
   - Companion app contract & extraction spec: [`CRATE_MINER_HANDOFF.md`](./CRATE_MINER_HANDOFF.md).

---

## Local Booth Quick Start & Tests

```bash
npm test
npm start
```
