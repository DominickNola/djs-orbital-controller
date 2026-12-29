# Handoff Specification: Orbital Loopmasters Crate Miner (`v2.2` Companion App)

> **Purpose of this Document:** Self-contained architectural & wire-contract handoff for building the standalone **Orbital Loopmasters Crate Miner** browser GUI app in a dedicated conversation. Everything required to scan an untouched Loopmasters library and feed **DJS-1000 + Roland TB-03 Orbital Phrase Controller (`v2.2`)** is specified below.

---

## 1. Executive Summary & Architectural Boundary

**Yes — making the Crate Miner a separate standalone browser GUI app is the exact right architecture:**
1. **Orbital stays a pure, zero-bloat live instrument:** [`djs-orbital-controller`](https://github.com/DominickNola/djs-orbital-controller) remains a single-screen, sub-millisecond performance console (`index.html` + `banks.json`) with zero file-parsing bloat, zero audio hosting, and zero extra tabs.
2. **Dual Source Library Support (Read-Only):**
   - **Untouched Loopmasters Sample Packs:** Opens the single parent Loopmasters directory **read-only** (`window.showDirectoryPicker()`) — mining `.mid` files, `.wav` top/perc loops, and `.wav` one-shots without altering a single file on disk.
   - **Standalone MIDI Drum & Acid Data Libraries:** Also scans pure `.mid` groove/drum/303 collections (GM drum libraries, MPC/house/techno MIDI folders with zero `.wav` files required) directly into playable Orbital crates that drive whatever Scene kit is currently loaded on the DJS-1000.
3. **Zero AI, 100% deterministic DSP & MIDI extraction:** Every groove, ghost-note micro-timing offset, 4-stage energy curve (`LIGHT → DRIVE → HEAVY → PEAK`), Inessa harmonic degree, and TB-03 `ACCENT`/`SLIDE` flag is extracted deterministically from `.mid` and `.wav` files.
4. **Instant bridge to Orbital `v2.2` + Clean DJS-1000 USB Timbre Kits:**
   - **Live Zero-File Push** over `BroadcastChannel('orbital-crate')` when both apps are open on the Mac mini M2 (`localhost`).
   - **1-Tap File Load / Drag-and-Drop** of exported `<crate-name>.orbital.json` files via Orbital's header **`CRATE:`** button (works on iPad Safari, GitHub Pages, and offline).
   - **1-Click DJS-1000 USB Scene Kit Builder:** When you want to swap hardware timbres on the DJS-1000, exports clean, DJS-compliant `24-bit / 44.1 kHz` 16-pad `.wav` Scene folders ready for your DJS-1000 USB stick / Pioneer **DJS-TSP Project Creator**.

```mermaid
flowchart LR
  LM["Loopmasters Root Folder\n(Untouched Packs: MIDI + WAV)"] -->|"Read-Only Scan"| MINER["Orbital Crate Miner\n(Standalone Browser GUI)"]
  MIDI["MIDI Drum & 303 Library\n(Pure .mid Groove Folders)"] -->|"Read-Only Scan"| MINER
  MINER -->|"Live Push:\nBroadcastChannel('orbital-crate')"| ORB["Orbital Console v2.2\n(DJS-1000 + Roland TB-03)"]
  MINER -->|"Export File:\n<crate>.orbital.json"| ORB
  MINER -->|"Timbre Kit Export:\n24-bit 44.1kHz 16-Pad WAVs"| USB["DJS-1000 USB Drive\n(/ORBITAL_SCENES/SCENE_01..15)"]
```

---

## 2. Communication Protocol (`Miner ↔ Orbital v2.2`)

Orbital `v2.2` listens passively on `new BroadcastChannel('orbital-crate')` at startup and broadcasts its readiness.

### 2.1 `BroadcastChannel('orbital-crate')` Message Contract

```ts
// 1. Sent by Crate Miner on boot (or when checking connection status)
type PingOrbitalMsg = {
  kind: 'PING_ORBITAL';
};

// 2. Sent by Orbital on boot and in reply to PING_ORBITAL
//    (Turns Orbital's header CRATE dot green)
type OrbitalReadyMsg = {
  kind: 'ORBITAL_READY';
  schemaVersion: '2.2';
  activeCrate: string; // e.g. "FACTORY V2.2" or "LM TECH HOUSE VOL 4"
};

// 3. Sent by Crate Miner when user clicks "BEAM TO ORBITAL"
type LoadCrateMsg = {
  kind: 'LOAD_CRATE';
  crate: OrbitalCrateV2_2;
};

// 4. Sent by Orbital immediately after validating & hot-queuing the crate
type CrateLoadedAckMsg = {
  kind: 'CRATE_LOADED';
  ok: boolean;
  crateName?: string;  // Uppercase, truncated to 28 chars
  djsBanks?: number;   // Count of loaded DJS-1000 banks
  tb03Banks?: number;  // Count of loaded TB-03 banks
  reason?: 'INVALID_JSON' | 'NO_BANKS_IN_CRATE';
};
```

### 2.2 Live Booth Safety Guarantee (Already Enforced in Orbital `v2.2`)
When Orbital receives `LOAD_CRATE` (or a dropped/picked `.orbital.json` file):
- It **immediately forces `leadArmed = false`** so a full `LEAD` kick can never fire accidentally.
- It keeps the current bar playing glitch-free and **queues the first `role: "back"` bank** in the new crate to promote cleanly on the next bar/phrase boundary (`commitPolicy`).
- If the first `back` bank specifies `"swing": 0.50..0.68`, Orbital adopts that extracted Loopmasters pocket swing automatically.

---

## 3. Exact JSON Contract: `<name>.orbital.json` (`schemaVersion: "2.3"`, `2.2` backward-compatible)

A crate file may supply `banks` (DJS-1000), `tb03.banks` (Roland TB-03), `hydra.banks` (ASM Hydrasynth Deluxe bi-timbral `LOWER` Ch 3 + `UPPER` Ch 4), or **any combination**. Orbital's Left & Right Wings use **5 `back` slots (`01–05`)** and **5 `lead` slots (`11–15`)** per deck.

### 3.1 TypeScript Schema Definition

```ts
export interface OrbitalCrateV2_3 {
  schemaVersion: '2.3' | '2.2';
  crateName: string; // Displayed in Orbital top bar (<= 28 chars recommended, e.g. "LM DEEP TECH 04")
  sourcePack?: string;
  generatedAt?: string;

  /** DJS-1000 Phrase & Stem Banks (5 'back' + up to 5 'lead' recommended) */
  banks?: DjsBankV2_2[];

  /** Roland Boutique TB-03 Acid Banks (5 'back' + up to 5 'lead' recommended) */
  tb03?: {
    midiChannel?: number; // Default 2
    baseNote?: number;    // Default 36 (C2)
    banks: Tb03BankV2_2[];
  };

  /** Optional ASM Hydrasynth Deluxe Bi-Timbral Polyphonic Banks (mined from polyphonic Chord/Pad/Arp .mid files) */
  hydra?: {
    lowerChannel?: number; // Default 3 (8-voice LOWER engine: Inessa 4-voice chords/pads)
    upperChannel?: number; // Default 4 (8-voice UPPER engine: Mutant FM arps/plucks)
    baseNote?: number;     // Default 48 (C3)
    banks: Array<{
      bankId: string;
      code: string;        // "01".."05" (back) or "11".."15" (lead)
      name: string;
      role: 'back' | 'lead';
      barSpan?: 1 | 2 | 4;
      upperHandsFree?: boolean;
      macroPreset?: { waveScan: number; mutantGrit: number; cloudSpace: number; phazBite: number };
      steps: Array<{
        bar?: number;
        step: number;               // 0..15
        part?: 'lower' | 'upper';   // 'lower' = Ch 3, 'upper' = Ch 4
        mode?: 'chord' | 'arp' | 'poly_at'; // 'poly_at' pulses MIDI 0xA0 Polyphonic Key Pressure!
        voices?: Array<0 | 1 | 2 | 3>;      // Indexes Inessa's 4-note chord voicing [Bass, Tenor, Alto, Soprano]
        oct?: -1 | 0 | 1 | 2;
        vel?: number;
        pressure?: number;          // 1..127 for mode === 'poly_at'
        gateSteps?: number;         // Duration in 16th-note steps (e.g. 15.4 for 1-bar pad)
        microOffset?: number;
        tier?: 1 | 2 | 3;
      }>;
    }>;
  };
}

export interface DjsBankV2_2 {
  bankId: string;           // Unique slug, e.g. "lm_deeptech_back_01"
  code: string;             // 2-char badge shown on Orbital wing pad: "01".."05" (back) or "11".."15" (lead)
  name: string;             // Short uppercase title (<= 16 chars), e.g. "CONGA ROLLER"
  role: 'back' | 'lead';    // CRITICAL: 'back' MUST NOT trigger kick/sub (Tracks 1-2)!
  djsScene: number;         // 0..15 -> fires DJS-1000 CC 0 (0..4 for back Scenes 1-5; 10..14 for lead Scenes 11-15)
  palette?: string;         // Subtitle badge on wing button, e.g. "TRIBAL PERC"
  swing?: number;           // Extracted Loopmasters pocket swing: 0.50 (straight) .. 0.68 (heavy shuffle)
  barSpan?: 1 | 2 | 4;      // Default loop span in bars (can also be overridden per energy block)
  tracks: DjsTrackDef[];    // Up to 16 tracks following the Standardized 16-Track Stem Slot Map (Section 3.2)
  tensionMap?: {
    ghost_fill?:  { track: number };                                 // Default { track: 13 }
    pitch_riser?: { track: number; noteStart: number; noteEnd: number }; // Default { track: 14, noteStart: 48, noteEnd: 60 }
    ratchet_arc?: { track: number; rampPitch: number };              // Default { track: 13, rampPitch: 7 }
  };
  energies: {
    light: DjsEnergyBlock;
    drive: DjsEnergyBlock;
    heavy: DjsEnergyBlock;
    peak:  DjsEnergyBlock;
  };
}

export interface DjsTrackDef {
  track: number; // 1..16 (maps 1:1 to MIDI Channels 1..16 on DJS-1000)
  label: string;
  group: 'kick' | 'perc' | 'tops' | 'texture' | 'tonal';
  /**
   * MIDI Note 48 (C3) plays a DJS-1000 sample at +-0 st original pitch.
   * For tonal one-shots labeled in another key (e.g. "_Fm"), calibrate rootNote
   * using Section 4.5 so Inessa harmonic transposition plays in concert tune!
   */
  rootNote: number;      // 24..72 (48 = unpitched / C-calibrated root)
  gateMode?: boolean;    // True for risers/sustained loops (Track 14)
  voiceSlot?: 0 | 1 | 2 | 3; // Only on 'tonal' tracks (15-16): indexes Inessa's 4-note chord voicing [Bass, Tenor, Alto, Soprano]
  sampleFile?: string;   // Optional relative path in Loopmasters pack for USB Scene WAV staging
}

export interface DjsEnergyBlock {
  barSpan?: 1 | 2 | 4; // Multi-bar loop length (1, 2, or 4 bars)
  macroPreset?: {
    pocketAir: number; // 0.0 .. 1.0 (0.48 neutral)
    darkBite: number;  // 0.0 .. 1.0 (0.50 neutral filter bypass detent)
  };
  steps: DjsStepEvent[];
}

export interface DjsStepEvent {
  track: number;        // 1..16
  bar?: number;         // 1..barSpan (omit if step repeats every bar; set 1..4 for multi-bar fills/turnarounds)
  barMod?: number;      // Optional modulo trigger (e.g. 2 = every 2nd phrase bar, 4 = every 4th phrase bar)
  step: number;         // 0..15 (16th-note index within the bar)
  /**
   * Sub-step groove nuance in fractions of a 16th note (-0.45 .. +0.45).
   * Preserves real Loopmasters human/MPC pocket without destroying BPM sync!
   */
  microOffset?: number;
  vel: number;          // 1..127
  tier: 1 | 2 | 3;      // Density tier: 1 = core skeleton, 2 = main groove, 3 = ghost/busy syncopation
  gateMs?: number;      // Optional explicit note duration in ms (defaults to 85ms or 110ms if gateMode)
  pitchOffset?: number; // Optional semitone offset relative to track.rootNote
}

export interface Tb03BankV2_2 {
  bankId: string;        // e.g. "lm_acid_back_01"
  code: string;          // "01".."05" (back) or "11".."15" (lead)
  name: string;          // <= 16 chars, e.g. "ROLLING SUB 303"
  role: 'back' | 'lead'; // 'back' = tucked low-cutoff pocket; 'lead' = open acid scream
  palette?: string;      // e.g. "HYPNOTIC 16TH"
  barSpan?: 1 | 2 | 4;   // Supports 1-, 2-, or 4-bar acid phrases
  macroPreset?: {
    cutoff: number;       // 0..1 -> CC 74 ('back' ~ 0.24..0.42, 'lead' ~ 0.58..0.82)
    resonance: number;    // 0..1 -> CC 71
    rubberScream: number; // 0..1 -> CC 12 EnvMod + CC 16 Accent + CC 17 Overdrive ('back' <= 0.45, 'lead' >= 0.65)
    tightEcho: number;    // 0..1 -> CC 75 Decay + CC 18/19 Delay
  };
  steps: Tb03StepEvent[];
}

export interface Tb03StepEvent {
  bar?: number;         // 1..barSpan (omit for 1-bar repeat)
  step: number;         // 0..15
  microOffset?: number; // -0.45 .. +0.45 fraction of a 16th step
  /**
   * Harmonic index into Inessa's live 4-note chord voicing [0, 1, 2, 3]
   * (or minor/major triad+7th degrees [0, 3, 7, 10] when Inessa is offline).
   * Never hardcode raw MIDI pitches here so the 303 always follows live key changes!
   */
  degree: 0 | 1 | 2 | 3;
  oct: -1 | 0 | 1;      // Octave shift around C2 (36)
  accent: boolean;      // True -> Orbital fires Velocity 116 (>= 100 triggers TB-03 hardware Accent)
  slide: boolean;       // True -> Orbital fires CC 102 = 127 + overlapping legato gate tie
  tier: 1 | 2 | 3;      // 1 = LIGHT anchor notes, 2 = DRIVE riff, 3 = HEAVY/PEAK 16th fills
  gateMs?: number;      // Optional non-slide gate length in ms
}
```

### 3.2 Mandatory DJS-1000 16-Track Stem Slot Convention

Every DJS bank produced by the Crate Miner **must** assign instruments to these standardized track slots so Orbital's polyphonic macro arcs (`POCKET ↔ AIR`, `DARK ↔ BITE`, `WARP`) and bottom stem mutes (`KICK/SUB`, `PERC`, `TOPS`, `TONAL`) behave identically across every pack:

| Track / MIDI Ch | `group` | Instrument Role | `BACK` vs. `LEAD` Rule |
| :--- | :--- | :--- | :--- |
| **Track 1** | `kick` | Main Kick Drum | **`LEAD` ONLY.** Never emit Track 1 steps in `role: "back"` banks! |
| **Track 2** | `kick` | Sub / Tom / Low Rumble | **`LEAD` ONLY.** Never emit Track 2 steps in `role: "back"` banks! |
| **Tracks 3–6** | `perc` | Rimshot (`3`), Clap/Snare (`4`), Low Conga/Wood (`5`), High Perc/Clave (`6`) | Active in both `BACK` & `LEAD` |
| **Tracks 7–10** | `tops` | Closed Hat (`7`), Shaker/Cabasa (`8`), Open Hat (`9`), Ride/Crash (`10`) | Active in both `BACK` & `LEAD` |
| **Tracks 11–12** | `texture` | Foley / Vinyl / Air Bed (`11`), Percussive Texture (`12`) | Targeted by Core Y-Axis `WARP` (`CC 21/23/61`) |
| **Track 13** | `perc` | Ghost Snare / Roll Hit | Dedicated target for `GHOST FILL` & `RATCHET` |
| **Track 14** | `tonal` | 4-Bar Noise / Synth Riser (`gateMode: true`) | Dedicated target for `4B PITCH RISER` |
| **Tracks 15–16** | `tonal` | Chord Stab / Pluck (`15`: `voiceSlot: 0` or `1`, `16`: `voiceSlot: 2` or `3`) | Transposed live by Inessa (`BroadcastChannel('inessa-state')`) |

---

## 4. Deterministic (Zero-AI) Loopmasters Extraction Pipeline

Loopmasters packs follow highly consistent folder and filename conventions (e.g., `126_Gm_Synth_Bass_02.mid`, `LM_TH_125_Top_Loop_04.wav`, `Perc_Loops`, `Drum_Hits`, `MIDI`). Build the Crate Miner around these six pure-algorithm stages:

### 4.1 Read-Only Recursive Pack Scanner
1. Open the user's parent Loopmasters directory via `window.showDirectoryPicker({ mode: 'read' })` (with `<input type="file" webkitdirectory>` fallback for Safari/non-Chromium).
2. Group discovered files by top-level pack folder.
3. Classify files purely by path & filename regexes:
   - **BPM Token:** `/(?:^|[_\-\s])(1[0-5]\d|[89]\d)(?:bpm)?(?:[_\-\s.]|$)/i`
   - **Key Token:** `/(?:^|[_\-\s])([A-G](?:#|b)?)\s*(m|min|maj|minor|major)?(?:[_\-\s.]|$)/i`
   - **Category:**
     - `.mid` / `.midi`: classify by parent folder / name into `drum_midi`, `bass_midi`, or `chord_midi` (if unclassified, inspect polyphony & GM channel/note distribution after parsing).
     - `.wav`: classify into `top_loop`, `perc_loop`, `full_drum_loop`, `bass_loop`, or `one_shot` (`Hits`, `Shots`, `Single`, or duration `< 1.4s`).

### 4.2 Binary SMF `.mid` Parser (`Format 0 & 1`, Arbitrary `PPQ`)
Write a zero-dependency `DataView` SMF parser (`MThd` + `MTrk` variable-length delta-time ticks, running status, `Note On`/`Note Off`):
- **Step & `microOffset` Quantization:**
  - `ticksPer16th = ppq / 4`
  - `floatStep = tick / ticksPer16th`
  - `nearestStep = Math.round(floatStep)`
  - `microOffset = clamp(Number((floatStep - nearestStep).toFixed(3)), -0.45, 0.45)`
  - `bar = Math.floor(nearestStep / 16) + 1` (wrap within `barSpan` of `1`, `2`, or `4` bars), `step = ((nearestStep % 16) + 16) % 16`.
- **Routing Rules:**
  1. **Drum MIDI (`Ch 10` or unpitched percussion hits):**
     - Map GM notes to Orbital's 16 tracks: `35/36 → Tr 1`, `41/43/45 → Tr 2`, `37 → Tr 3`, `38/39/40 → Tr 4`, `60..64 → Tr 5/6`, `42/44 → Tr 7`, `69/70/82 → Tr 8`, `46 → Tr 9`, `49/51/53 → Tr 10`.
     - **Automatic `BACK` Pocket Extraction:** Whenever a full drum MIDI loop contains `Tr 1/2` kicks, emit **both** a `LEAD` candidate (keeping `Tr 1–16`) **and** a `BACK` accompaniment candidate (stripping `Tr 1–2`) so full-kit Loopmasters MIDI grooves automatically yield clean CDJ-safe percussion pockets.
  2. **Monophonic Bass / Acid MIDI (`maxSimultaneousVoices === 1`, median pitch `< 60`):**
     - Route to **`tb03.banks`**.
     - **Root & Harmonic Degree Normalization:** Score pitch classes `0..11` (`weight = noteDurationTicks * (isOnBeat1 ? 2.5 : 1.0)`) to detect the riff's root `rootPc` (cross-checked against filename key token if present). Map each note's interval `rel = ((note - rootPc) % 12 + 12) % 12` to the nearest Orbital harmonic degree:
       - `0, 1, 2 → degree: 0` (Root)
       - `3, 4, 5 → degree: 1` (3rd / 4th)
       - `6, 7, 8 → degree: 2` (5th / b6)
       - `9, 10, 11 → degree: 3` (7th)
       - `oct = clamp(Math.round((note - (36 + rootPc)) / 12), -1, 1)`
     - **Authentic TB-03 `ACCENT` & `SLIDE` Detection:**
       - `accent`: `vel >= 100` (if all notes in the `.mid` file share a flat DAW default velocity like `80` or `96`, fall back to marking beat/offbeat peaks or top-quartile velocities only when velocity variance `> 0`).
       - `slide`: `true` whenever `noteOffTick >= nextNoteOnTick - ticksPer16th * 0.04` (legato overlap) **or** `gateTicks >= ticksPer16th * 0.95`.
  3. **Polyphonic Chord / Stab MIDI (`>= 2` simultaneous notes):**
     - Extract rhythmic stab triggers onto DJS **`Tracks 15–16`** (`voiceSlot: 0` and `voiceSlot: 2`) so Orbital fires the exact Loopmasters chord rhythm while Inessa supplies the live harmonic pitches.

### 4.3 Non-AI PCM `.wav` Groove & Pocket Extractor (Audio-Only Top/Perc Loops)
Many Loopmasters packs have incredible `Top Loops` and `Percussion Loops` as `.wav` without matching `.mid` files. Extract their exact rhythmic DNA without AI:
1. Parse `RIFF/WAVE` PCM (`16-bit`, `24-bit`, or `32-bit float`) directly in JS/WebWorker.
2. Determine loop bar count `bars = round((numSamples / sampleRate) * (bpm / 60) / 4)` (clamp to `1 | 2 | 4`).
3. Run three lightweight single-pole / biquad band envelopes (`256`-sample hop):
   - **Low (`< 160 Hz`):** Kick detector (if heavy 4-on-the-floor low-band transients exist, tag loop as `LEAD`-only unless low band is ignored for top/perc extraction).
   - **Mid-Perc (`220 – 2400 Hz`):** Spectral-flux onset peaks → map by centroid to `Track 3` (Rim/Click), `Track 4` (Clap/Snare), `Track 5` (Low Perc/Conga), `Track 6` (High Wood).
   - **High-Tops (`> 3800 Hz`):** Onset peaks → map short decay (`< 75ms`) to `Track 7` (Closed Hat) / `Track 8` (Shaker), and long decay (`>= 95ms`) to `Track 9` (Open Hat).
4. Convert each detected onset time `tSec` into `floatStep = (tSec / sixteenDurSec)`, capturing:
   - `step = Math.round(floatStep) % 16`
   - `microOffset = clamp(floatStep - Math.round(floatStep), -0.45, 0.45)`
   - `vel = clamp(Math.round(48 + Math.sqrt(normPeakRms) * 76), 45, 125)`
   - **Pack Swing Estimate:** Average `microOffset` across odd 16th steps (`1, 3, 5, ..., 15`): `swing = clamp(0.50 + meanOddMicroOffset * 0.25, 0.50, 0.66)`.

### 4.4 Automatic 4-Energy Tier Decomposition (`LIGHT → DRIVE → HEAVY → PEAK`)
Assign each extracted step a deterministic `tier` (`1`, `2`, or `3`) and populate all four `energies` blocks:
- **`tier: 1` (Core Skeleton):** Quarter-note/offbeat anchors (`step % 4 === 2` hats, backbeat `step === 4 || 12` rim/clap, downbeat `step === 0` kicks in `LEAD`).
- **`tier: 2` (Main Groove):** 8th-note & primary syncopated conga/perc/stab hits (`vel >= medianVel`).
- **`tier: 3` (Peak Ghost Layer):** Off-grid 16th ghost notes, shakers, and lower-velocity turnaround fills.
- Populate `energies`:
  - `light`: `tier === 1` steps (`macroPreset: { pocketAir: 0.34, darkBite: 0.44 }`)
  - `drive`: `tier <= 2` steps (`macroPreset: { pocketAir: 0.48, darkBite: 0.50 }`)
  - `heavy`: `tier <= 3` steps at `95%` velocity (`macroPreset: { pocketAir: 0.62, darkBite: 0.58 }`)
  - `peak`: `tier <= 3` steps + full velocity + ride/offbeat reinforcement (`macroPreset: { pocketAir: 0.78, darkBite: 0.66 }`)

### 4.5 Loopmasters One-Shot Key Calibration (`rootNote` Formula)
Orbital transposes `tonal` tracks (`Tracks 15–16`) relative to **Concert C (`tonicPc = 0` at `Note 48`)** using `foldSemitoneOffset`:

```js
function foldSemitoneOffset(semitones) {
  const mod = ((semitones % 12) + 12) % 12;
  return mod > 6 ? mod - 12 : mod; // [-5 .. +6]
}
```

When a Loopmasters chord stab or synth one-shot filename specifies a key (e.g., `LM_Stab_03_Fm.wav` → `sampleKeyPc = 5`), set:

```js
track.rootNote = 48 - foldSemitoneOffset(sampleKeyPc);
// Example: Fm (pc = 5) -> rootNote = 48 - 5 = 43.
// When Inessa broadcasts Fm (voicingPc = 5), Orbital computes 43 + 5 = Note 48 (+-0 st original sample pitch)!
// When Inessa moves to Cm (voicingPc = 0), Orbital computes 43 + 0 = Note 43 (-5 st = exact Concert Cm)!
```

### 4.6 16-Step Bitmask Deduplication
Loopmasters packs frequently include stem variations of the same loop (`Full`, `NoKick`, `Top`, `Perc`). Represent each candidate bank's active steps as a 16-bit integer bitmask per track group and compute Jaccard similarity (`popcount(A & B) / popcount(A | B)`). Collapse candidates with `similarity > 0.88` so all 5 `BACK` slots (`01–05`) and 5 `LEAD` slots (`11–15`) in a crate are musically distinct.

---

## 5. Minimal Valid `.orbital.json` Payload Example

```json
{
  "schemaVersion": "2.2",
  "crateName": "LM DEEP TECH VOL 4",
  "banks": [
    {
      "bankId": "lm_dt4_back_01",
      "code": "01",
      "name": "SHAKER RIM POCKET",
      "role": "back",
      "djsScene": 0,
      "palette": "DEEP PERC",
      "swing": 0.57,
      "tracks": [
        { "track": 3, "label": "Dry Rim", "group": "perc", "rootNote": 48 },
        { "track": 5, "label": "Low Conga", "group": "perc", "rootNote": 48 },
        { "track": 7, "label": "Closed Hat", "group": "tops", "rootNote": 48 },
        { "track": 9, "label": "Open Hat", "group": "tops", "rootNote": 48 },
        { "track": 13, "label": "Ghost Snare", "group": "perc", "rootNote": 48 },
        { "track": 14, "label": "4B Air Riser", "group": "tonal", "rootNote": 48, "gateMode": true },
        { "track": 15, "label": "Fm Dub Chord", "group": "tonal", "rootNote": 43, "voiceSlot": 0 }
      ],
      "tensionMap": {
        "ghost_fill": { "track": 13 },
        "pitch_riser": { "track": 14, "noteStart": 48, "noteEnd": 60 },
        "ratchet_arc": { "track": 13, "rampPitch": 7 }
      },
      "energies": {
        "light": {
          "barSpan": 1,
          "macroPreset": { "pocketAir": 0.36, "darkBite": 0.46 },
          "steps": [
            { "track": 7, "step": 2, "microOffset": 0.08, "vel": 84, "tier": 1 },
            { "track": 7, "step": 6, "microOffset": 0.09, "vel": 86, "tier": 1 },
            { "track": 7, "step": 10, "microOffset": 0.07, "vel": 84, "tier": 1 },
            { "track": 7, "step": 14, "microOffset": 0.10, "vel": 88, "tier": 1 }
          ]
        },
        "drive": {
          "barSpan": 2,
          "macroPreset": { "pocketAir": 0.48, "darkBite": 0.50 },
          "steps": [
            { "track": 9, "step": 2, "vel": 94, "tier": 1 },
            { "track": 3, "step": 4, "vel": 92, "tier": 1 },
            { "track": 9, "step": 6, "vel": 96, "tier": 1 },
            { "track": 5, "bar": 1, "step": 7, "microOffset": 0.14, "vel": 82, "tier": 2 },
            { "track": 9, "step": 10, "vel": 94, "tier": 1 },
            { "track": 3, "step": 12, "vel": 95, "tier": 1 },
            { "track": 15, "bar": 2, "step": 14, "microOffset": 0.11, "vel": 88, "tier": 2 }
          ]
        },
        "heavy": { "barSpan": 2, "steps": [] },
        "peak":  { "barSpan": 2, "steps": [] }
      }
    }
  ],
  "tb03": {
    "midiChannel": 2,
    "baseNote": 36,
    "banks": [
      {
        "bankId": "lm_dt4_tb_01",
        "code": "01",
        "name": "SUB ROLLER 303",
        "role": "back",
        "palette": "TUCKED ACID",
        "barSpan": 2,
        "macroPreset": { "cutoff": 0.30, "resonance": 0.58, "rubberScream": 0.34, "tightEcho": 0.24 },
        "steps": [
          { "step": 0, "degree": 0, "oct": 0, "accent": false, "slide": false, "tier": 1 },
          { "step": 3, "microOffset": 0.09, "degree": 0, "oct": 0, "accent": true, "slide": true, "tier": 1 },
          { "step": 4, "degree": 1, "oct": 0, "accent": false, "slide": false, "tier": 2 },
          { "bar": 2, "step": 14, "degree": 3, "oct": 1, "accent": true, "slide": true, "tier": 2 }
        ]
      }
    ]
  }
}
```

---

## 6. DJS-1000 USB Timbre Kit Exporter (`16-Pad Scene WAV Stager`)

When mining a Loopmasters sample pack (as opposed to a pure `.mid`-only drum library), the Crate Miner must also make **swapping hardware timbres on the DJS-1000 effortless**:

1. **Automatic 16-Pad One-Shot Matching:**
   - Select the cleanest one-shot `.wav` hit per slot from the pack's `Drum Hits` / `One Shots` / `Synth Shots` subfolders matching Orbital's **16-Track Stem Slot Convention** (Section 3.2):
     - `01_Kick.wav`, `02_SubTom.wav` *(populated only for `LEAD` Scenes `11–15`; omitted in `BACK` Scenes `01–05`)*
     - `03_Rimshot.wav`, `04_ClapSnare.wav`, `05_LowPerc.wav`, `06_HighWood.wav`
     - `07_ClosedHat.wav`, `08_Shaker.wav`, `09_OpenHat.wav`, `10_Ride.wav`
     - `11_TextureAir.wav`, `12_FoleyGrain.wav`
     - `13_GhostRollSnare.wav`, `14_Riser4Bar.wav`
     - `15_ChordStabLow.wav`, `16_ChordStabHigh.wav` *(with `track.rootNote` calibrated from the filename key via Section 4.5!)*
2. **Critical Pioneer DJS-1000 WAV Format Compliance (`16/24-bit, 44.1 kHz PCM`):**
   - The DJS-1000 hardware strictly requires **uncompressed `16-bit` or `24-bit` PCM `.wav` (`44.1 kHz` native)** — it **rejects `32-bit float` WAVs** (`"Unsupported File Format"`), which are common in newer Loopmasters packs.
   - During USB Kit Export, inspect every selected `.wav` header (`audioFormat === 3` IEEE float, `bitsPerSample > 24`, or `sampleRate !== 44100`) and **automatically transcode/resample non-compliant hits to clean `24-bit / 44.1 kHz` PCM `.wav`** (with leading silence trimmed to `< 1.5ms` so hits fire tight on Beat 1).
3. **Direct USB Folder Write (or `.zip` Bundle):**
   - Write `/ORBITAL_SCENES/SCENE_01_<PACK>/03_Rimshot.wav ... 16_ChordStabHigh.wav` directly to a user-picked output directory / DJS-1000 USB drive via `showDirectoryPicker({ mode: 'readwrite' })` (with single-file `.zip` download fallback) ready to drop straight into Pioneer's **DJS-TSP Project Creator** or assign on the DJS-1000 touchscreen.

---

## 7. Recommended Companion GUI UX (Keep It Focused)

1. **Dark Matte Booth Aesthetic:** Match Orbital's palette (`#0e1013` chassis, `#f0a33a` Amber, `#3bc4f2` Cyan, `#e8cf4c` Acid Yellow) so the two apps feel like sibling hardware tools.
2. **3-Column Layout:**
   - **Left Pane — Source Library (`LOOPMASTERS PACKS` + `MIDI DRUM LIBRARIES`):** Buttons to mount the untouched Loopmasters root folder and/or any standalone MIDI drum/acid folder → lists packs/collections with `MIDI`, `Loop WAV`, and `One-Shot WAV` badges and 1-click `MINE CRATE`.
   - **Center Pane — Crate Slot Matrix (`BACK 01–05` / `LEAD 11–15`):** Visual 16/32-step groove lane preview showing `microOffset` pocket timing ticks, swing percentage, matched 16-pad sample names, and `[DJS-1000 | TB-03]` view toggle so you can curate or swap mined patterns across slots `01–05` and `11–15`.
   - **Right Pane — Orbital Bridge & DJS-1000 Timbre Kit Export:**
     - Live `ORBITAL LINK` status indicator (`PING_ORBITAL` / `ORBITAL_READY`).
     - **`BEAM CRATE TO ORBITAL`** (fires `LOAD_CRATE` over `BroadcastChannel('orbital-crate')` for instant rhythm/acid swaps using whatever kit is currently on the DJS).
     - **`EXPORT .ORBITAL.JSON`** (downloads `<crate>.orbital.json` for iPad / GitHub Pages / set archiving).
     - **`EXPORT DJS-1000 USB SCENE KITS`** (stages `24-bit / 44.1 kHz`-verified 16-pad `.wav` Scene folders when you want to load fresh pack timbres onto your DJS-1000 USB stick).

