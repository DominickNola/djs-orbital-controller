# DJS-1000 ORBITAL PHRASE CONTROLLER `// V2.0`

Lightweight, single-screen dark-mode touchscreen console (`index.html` + `banks.json`) that turns a **Pioneer DJS-1000** into a **CDJ-3000 Pro DJ Link-synced** MIDI phrase arranger, **16-channel polyphonic DSP macro sculptor**, and **Inessa** harmonic partner.

- **Live iPad / Away-From-Desk Preview (GitHub Pages):** `https://dominicknola.github.io/djs-orbital-controller/`
  *(Includes a zero-sample WebAudio iPad Audition Synth so you can hear `BACK` vs. `LEAD` kits, phrase loop cuts, tension fills, Inessa chord voice-leading, and polyphonic macros anywhere—and mute it in 1 tap at the DJ booth.)*

---

## Core Architecture

1. **Strict `BACK` vs. `LEAD` Safety Gate:**
   - **`BACK` Banks (`Scenes 01–10`):** Dry accompaniment pockets, wood/skin, rolling 909 tops, and dub stabs designed to ride cleanly underneath live CDJ-3000 tracks. **1-tap phrase/bar-quantized switching.**
   - **`LEAD` Takeover (`Scenes 11–16`):** Full kick + rumble sub + stab stems for soloing the DJS-1000 while resetting CDJ decks. Protected behind the **`ARM LEAD`** safety latch (and auto-relocks when returning to `BACK`).
2. **Hardware-Verified 16-Channel DJS-1000 MIDI Protocol (Manual pp. 52–56):**
   - **Per-Track Chromatic Addressing:** `MIDI Ch 1–16` = `Tracks 1–16` (`Notes 24–72`, **`Note 48` / `C3` = `±0 st` root pitch**).
   - **35ms Pre-Commit `CC 0` Scene Guard:** Fires `CC 0` (`0–15` for `SCENE 1–16`) `35ms` ahead of Beat 1 so Pioneer's scene-switch blackout window never swallows Beat 1 attacks.
   - **Polyphonic Macro Fan-Out (One Finger -> 16 DSP Channels):**
     - **Left Arc (`POCKET ↔ AIR`):** `CC 27` Attack · `CC 28` Hold · `CC 29` Release across percussion/top channels.
     - **Right Arc (`DARK ↔ BITE`):** Bipolar center-detent (`0.00`) sweeping per-track `INSERT FX1` Cutoff/Res/Drive (`CC 46–48`) + Aux Send (`CC 17`) while protecting `LEAD` Kick/Sub (`Tracks 1–2`).
     - **Core X-Y Hub (`WARP × SWING`):** Scrubs `CC 21` Sample Start, `CC 23` Grain Length, and `CC 61` Synced LFO Depth + real-time 16th-note Swing (`50%–68%`) in `SPRING` or `LATCH` mode.
     - **Lower Tension Row:** `GHOST FILL` · `2B VACUUM` · `PITCH RISER 4B` (`Note 48 → 60` auto-drop) · `RATCHET 1/16 → 1/32` (hold & slide right to engage native `CC 55/56` hardware buzz-rolls).
3. **16-Bar Multi-Touch Phrase Span Strip (`BAR 01–16`):**
   - **Single-Tap Bar `N`:** Sets phrase length `01 → N` (`1`, `2`, `4`, `8`, `16` bars).
   - **2-Finger Chord or Drag (`Bar A` + `Bar B`):** Traps any custom turnaround loop `[A .. B]` (e.g. `[13 .. 16]`), mirrored live on the 16-segment center radial ring.
   - **`COMMIT: PHRASE | NEXT BAR`:** Instant override when a CDJ track throws an unexpected bridge.
4. **Inessa Harmonic Workstation Sync (`BroadcastChannel('inessa-state')`):**
   - Listens passively to **Inessa** (`CHORD` · `TONIC` · `FIXED`) and folds semitone offsets into `[-5..+6 st]` around `Note 48` so `Tracks 15–16` (and `Track 2` Sub) voice-lead in key without chipmunking.
5. **AI + Human Deterministic Parity (`window.ORBITAL_API`):**
   - Human touches and programmatic AI calls drive the exact same double-buffered state machine (`active` / `queued`) serialized in `banks.json`.

---

## One-Time DJS-1000 Booth Setup

1. **Pro DJ Link Ethernet:** Plug DJS-1000 into your booth Ethernet switch with **`BEAT SYNC: ON`** (locks internal DJS DSP, `TIME STRETCH`, and synced `LFO`s to CDJ-3000 Master at `0.01 BPM` precision).
2. **USB-B MIDI (`UTILITY → PROJECT SETTING → MIDI IN`):**
   - `MIDI I/F SELECT`: **`USB MIDI`**
   - `CLOCK`: **`DISABLE`** *(prevents USB clock jitter from fighting Pro DJ Link)*
   - `START / STOP / CONTINUE`: **`DISABLE`**
   - `NOTE / CC`: **`ENABLE`**
   - `CHANNEL MAPPING`: **`RESET`** (`TRACK 1..16` = `CH 1..16`)

---

## Local Booth Quick Start & Tests

```bash
npm test
npm start
```

Opens at `http://localhost:8095` (and prints your Mac mini's LAN URL for iPad booth Wi-Fi). Passively connects to `ws://localhost:8090` (`~/cdj-monitor`) when active, or runs on the internal precision simulator away from the decks.
