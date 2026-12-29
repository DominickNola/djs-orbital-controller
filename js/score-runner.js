/**
 * Deterministic Offline & Hybrid Track Score Runner (DJS-1000 + Roland TB-03 + ASM Hydrasynth Deluxe)
 * - Drives multi-chapter full-track arrangements (Bar 1..N) across all 3 hardware boxes + Inessa harmony
 * - Executes "AI-Only" 17-channel coordination: Physical Envelope Air-Lock Chokes, Groove Gravity Shifts,
 *   1-Sample Stereo Ghost Ping-Pong (CC 10 + CC 21), and per-voice 0xA0 Polyphonic Aftertouch swells
 * - Supports elastic HOLD CHAPTER vamping, 1-tap Chapter Jumps, and "Human Hand Always Wins" touch overrides
 * - Exports frame-accurate MM:SS.mmm MP4 / prolink-stage visual cue sheets
 */

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function lerp(a, b, t) {
  return a + (b - a) * clamp(t, 0, 1);
}

export function formatTimecode(ms) {
  const totalMs = Math.max(0, Math.round(ms));
  const mins = Math.floor(totalMs / 60000);
  const secs = Math.floor((totalMs % 60000) / 1000);
  const remMs = totalMs % 1000;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(remMs).padStart(3, '0')}`;
}

/**
 * Built-in Experiment #001: "AIR-LOCK PROTOCOL" (127.0 BPM · 144 Bars · 04:32.126 · F Minor)
 * Grizzly sub-growl 303 + dark-jazz Inessa Hydrasynth Poly-Aftertouch + DJS-1000 vacuum micro-envelope choke.
 */
export const EXPERIMENT_001_SCORE = {
  schemaVersion: '2.3',
  scoreId: 'exp_001_airlock_protocol',
  title: 'EXP #001 // AIR-LOCK PROTOCOL',
  bpm: 127.0,
  key: 'Fm',
  totalBars: 144,
  chapters: [
    {
      id: 'ch1_sneak',
      code: 'I',
      name: 'SNEAK POCKET',
      startBar: 1,
      endBar: 16,
      role: 'back',
      stereoGrainPingPong: true,
      djs:   { bankId: 'organic_02',      energy: 'drive' },
      tb03:  { enabled: false, bankId: 'tb_bubble_01',   energy: 'light' },
      hydra: { enabled: true,  bankId: 'hy_dub_pulse_01', energy: 'light' },
      chords: [
        { barOffset: 0, label: 'Fm9 (i)',     tonicPc: 5, tonicName: 'F', mode: 'minor', voicingPcs: [5, 8, 0, 3],  voicingMidi: [53, 60, 63, 67] },
        { barOffset: 8, label: 'DbMaj9 (VI)', tonicPc: 5, tonicName: 'F', mode: 'minor', voicingPcs: [1, 5, 8, 0],  voicingMidi: [49, 56, 60, 63] }
      ],
      ramps: {
        grooveGravityOffset: [0.15, 0.12],
        djs:   { pocketAir: [0.34, 0.48], darkBite: [0.42, 0.50], swing: [0.58, 0.58] },
        hydra: { waveScan: [0.22, 0.36], mutantGrit: [0.18, 0.28], cloudSpace: [0.38, 0.50], phazBite: [0.24, 0.32] }
      },
      cues: [
        { bar: 15, beat: 1, action: 'ghost_fill', visualType: 'PERC_PICKUP' }
      ]
    },
    {
      id: 'ch2_grizzly',
      code: 'II',
      name: 'GRIZZLY SUB-303',
      startBar: 17,
      endBar: 48,
      role: 'back',
      stereoGrainPingPong: true,
      djs:   { bankId: 'wood_skin_03',     energy: 'drive' },
      tb03:  { enabled: true, bankId: 'tb_bubble_01',     energy: 'drive' },
      hydra: { enabled: true, bankId: 'hy_breath_pad_02', energy: 'drive' },
      chords: [
        { barOffset: 0,  label: 'Fm9 (i)',     tonicPc: 5, tonicName: 'F', mode: 'minor', voicingPcs: [5, 8, 0, 3],  voicingMidi: [53, 60, 63, 67] },
        { barOffset: 8,  label: 'DbMaj7 (VI)', tonicPc: 5, tonicName: 'F', mode: 'minor', voicingPcs: [1, 5, 8, 0],  voicingMidi: [49, 56, 60, 65] },
        { barOffset: 16, label: 'Dm7b5 (vi°)', tonicPc: 5, tonicName: 'F', mode: 'minor', voicingPcs: [2, 5, 8, 0],  voicingMidi: [50, 56, 60, 65] },
        { barOffset: 24, label: 'C7alt (V7)',  tonicPc: 5, tonicName: 'F', mode: 'minor', voicingPcs: [0, 4, 8, 10], voicingMidi: [48, 56, 62, 64] }
      ],
      ramps: {
        grooveGravityOffset: [0.13, 0.10],
        djs:   { pocketAir: [0.46, 0.56], darkBite: [0.48, 0.56], swing: [0.58, 0.59] },
        tb03:  { cutoff: [0.22, 0.38], resonance: [0.54, 0.66], rubberScream: [0.64, 0.76], tightEcho: [0.20, 0.34] },
        hydra: { waveScan: [0.28, 0.46], mutantGrit: [0.32, 0.52], cloudSpace: [0.52, 0.62], phazBite: [0.28, 0.44] }
      },
      cues: [
        { bar: 31, beat: 1, action: 'ghost_fill', visualType: 'PERC_PICKUP' },
        { bar: 47, beat: 1, action: 'ghost_fill', visualType: 'PERC_PICKUP' }
      ]
    },
    {
      id: 'ch3_airlock',
      code: 'III',
      name: 'AIR-LOCK CHOKE',
      startBar: 49,
      endBar: 64,
      role: 'back',
      stereoGrainPingPong: true,
      djs:   { bankId: 'modular_04',    energy: 'heavy' },
      tb03:  { enabled: true, bankId: 'tb_chord_05',   energy: 'heavy' },
      hydra: { enabled: true, bankId: 'hy_airlock_14', energy: 'heavy' },
      chords: [
        { barOffset: 0,  label: 'Dm7b5 (vi°)', tonicPc: 5, tonicName: 'F', mode: 'minor', voicingPcs: [2, 5, 8, 0],  voicingMidi: [50, 56, 60, 65] },
        { barOffset: 4,  label: 'DbMaj9 (VI)', tonicPc: 5, tonicName: 'F', mode: 'minor', voicingPcs: [1, 5, 8, 0],  voicingMidi: [49, 56, 60, 63] },
        { barOffset: 8,  label: 'Bbm9 (iv)',   tonicPc: 5, tonicName: 'F', mode: 'minor', voicingPcs: [10, 1, 5, 8], voicingMidi: [46, 53, 56, 60] },
        { barOffset: 12, label: 'C7alt (V7)',  tonicPc: 5, tonicName: 'F', mode: 'minor', voicingPcs: [0, 4, 8, 10], voicingMidi: [48, 56, 62, 67] }
      ],
      ramps: {
        // AI-Only Double Sleight-of-Hand: Choke physical drum envelopes down to 4% pinpricks
        // while pulling Groove Gravity from +0.16 lazy drag -> -0.07 urgent cliff-lean!
        grooveGravityOffset: [0.16, -0.07],
        djs:   { pocketAir: [0.58, 0.04], darkBite: [0.50, 0.86], warp: [0.15, 0.82], swing: [0.59, 0.52] },
        tb03:  { cutoff: [0.30, 0.74], resonance: [0.64, 0.88], rubberScream: [0.70, 0.90], tightEcho: [0.36, 0.68] },
        hydra: { waveScan: [0.38, 0.84], mutantGrit: [0.44, 0.88], cloudSpace: [0.60, 0.86], phazBite: [0.42, 0.82] }
      },
      cues: [
        { bar: 61, beat: 1, action: 'riser_4b',  visualType: 'RISER_BUILD_4B' },
        { bar: 64, beat: 3, action: 'vacuum_2b', visualType: 'BLACKOUT_VACUUM_2B' }
      ]
    },
    {
      id: 'ch4_drop',
      code: 'IV',
      name: 'VACUUM DROP',
      startBar: 65,
      endBar: 96,
      role: 'lead',
      stereoGrainPingPong: false,
      djs:   { bankId: 'full_techno_11',  energy: 'heavy' },
      tb03:  { enabled: true, bankId: 'tb_warehouse_12',  energy: 'heavy' },
      hydra: { enabled: true, bankId: 'hy_phaz_storm_13', energy: 'drive' },
      chords: [
        { barOffset: 0,  label: 'Fm9 (i)',     tonicPc: 5, tonicName: 'F', mode: 'minor', voicingPcs: [5, 8, 0, 3],  voicingMidi: [53, 60, 63, 67] },
        { barOffset: 16, label: 'DbMaj7 (VI)', tonicPc: 5, tonicName: 'F', mode: 'minor', voicingPcs: [1, 5, 8, 0],  voicingMidi: [49, 56, 60, 65] },
        { barOffset: 24, label: 'C7alt (V7)',  tonicPc: 5, tonicName: 'F', mode: 'minor', voicingPcs: [0, 4, 8, 10], voicingMidi: [48, 56, 62, 64] }
      ],
      ramps: {
        grooveGravityOffset: [0.09, 0.09],
        djs:   { pocketAir: [0.58, 0.66], darkBite: [0.54, 0.66], warp: [0.18, 0.36], swing: [0.57, 0.57] },
        tb03:  { cutoff: [0.54, 0.72], resonance: [0.76, 0.84], rubberScream: [0.78, 0.86], tightEcho: [0.32, 0.44] },
        hydra: { waveScan: [0.64, 0.76], mutantGrit: [0.66, 0.78], cloudSpace: [0.54, 0.64], phazBite: [0.68, 0.78] }
      },
      cues: [
        { bar: 93, beat: 1, action: 'riser_4b',  visualType: 'RISER_BUILD_4B' },
        { bar: 96, beat: 3, action: 'vacuum_2b', visualType: 'BLACKOUT_VACUUM_2B' }
      ]
    },
    {
      id: 'ch5_climax',
      code: 'V',
      name: 'POLY-AT CLIMAX',
      startBar: 97,
      endBar: 128,
      role: 'lead',
      stereoGrainPingPong: true,
      djs:   { bankId: 'peak_anthem_15', energy: 'peak' },
      tb03:  { enabled: true, bankId: 'tb_screamer_15', energy: 'peak' },
      hydra: { enabled: true, bankId: 'hy_climax_15',   energy: 'peak' },
      chords: [
        { barOffset: 0,  label: 'Fm9 (i)',     tonicPc: 5, tonicName: 'F', mode: 'minor', voicingPcs: [5, 8, 0, 3],  voicingMidi: [53, 60, 63, 67] },
        { barOffset: 8,  label: 'AbMaj9 (III)',tonicPc: 5, tonicName: 'F', mode: 'minor', voicingPcs: [8, 0, 3, 7],  voicingMidi: [56, 63, 67, 70] },
        { barOffset: 16, label: 'DbMaj9 (VI)', tonicPc: 5, tonicName: 'F', mode: 'minor', voicingPcs: [1, 5, 8, 0],  voicingMidi: [49, 56, 60, 65] },
        { barOffset: 24, label: 'Dm7b5 (vi°)', tonicPc: 5, tonicName: 'F', mode: 'minor', voicingPcs: [2, 5, 8, 0],  voicingMidi: [50, 56, 60, 65] },
        { barOffset: 28, label: 'C7alt (V7)',  tonicPc: 5, tonicName: 'F', mode: 'minor', voicingPcs: [0, 4, 8, 10], voicingMidi: [48, 56, 62, 67] }
      ],
      ramps: {
        grooveGravityOffset: [0.08, 0.06],
        djs:   { pocketAir: [0.68, 0.78], darkBite: [0.64, 0.78], warp: [0.30, 0.58], swing: [0.56, 0.56] },
        tb03:  { cutoff: [0.72, 0.88], resonance: [0.84, 0.92], rubberScream: [0.84, 0.94], tightEcho: [0.46, 0.62] },
        hydra: { waveScan: [0.78, 0.92], mutantGrit: [0.76, 0.90], cloudSpace: [0.76, 0.88], phazBite: [0.72, 0.86] }
      },
      cues: [
        { bar: 127, beat: 1, action: 'ghost_fill', visualType: 'PERC_PICKUP' }
      ]
    },
    {
      id: 'ch6_mixout',
      code: 'VI',
      name: 'DJ MIX-OUT',
      startBar: 129,
      endBar: 144,
      role: 'back',
      stereoGrainPingPong: false,
      djs:   { bankId: 'warehouse_01',   energy: 'drive' },
      tb03:  { enabled: true, bankId: 'tb_ghost_03',    energy: 'light' },
      hydra: { enabled: true, bankId: 'hy_dub_pulse_01',energy: 'light' },
      chords: [
        { barOffset: 0, label: 'Fm9 (i)', tonicPc: 5, tonicName: 'F', mode: 'minor', voicingPcs: [5, 8, 0, 3], voicingMidi: [53, 60, 63, 67] }
      ],
      ramps: {
        grooveGravityOffset: [0.08, 0.04],
        djs:   { pocketAir: [0.48, 0.28], darkBite: [0.50, 0.36], warp: [0.10, 0.0], swing: [0.55, 0.54] },
        tb03:  { cutoff: [0.42, 0.20], resonance: [0.58, 0.44], rubberScream: [0.36, 0.18], tightEcho: [0.48, 0.24] },
        hydra: { waveScan: [0.42, 0.18], mutantGrit: [0.32, 0.14], cloudSpace: [0.64, 0.28], phazBite: [0.36, 0.16] }
      },
      cues: []
    }
  ]
};

export class OrbitalScoreRunner {
  constructor(stateMachine, { onChange } = {}) {
    this.sm = stateMachine;
    this.onChange = onChange || (() => {});
    this.score = structuredClone(EXPERIMENT_001_SCORE);

    this.running = false;
    this.holdChapter = false;
    this.scoreBar = 1;
    this.beatInBar = 1;
    this.activeChapterIdx = 0;
    this.queuedChapterIdx = null;
    this.firedCueKeys = new Set();

    // "Human Hand Always Wins": tracks bar expiration per deck when human touches macros
    this.humanOverrideUntilBar = { djs: -1, tb03: -1, hydra: -1 };
  }

  loadScore(scoreObj) {
    if (!scoreObj || !Array.isArray(scoreObj.chapters) || scoreObj.chapters.length === 0) {
      return { ok: false, reason: 'INVALID_SCORE' };
    }
    this.stop();
    this.score = structuredClone(scoreObj);
    this.scoreBar = this.score.chapters[0].startBar || 1;
    this.activeChapterIdx = 0;
    this.notify();
    return { ok: true, title: this.score.title, totalBars: this.score.totalBars };
  }

  getStatus() {
    const ch = this.score.chapters[this.activeChapterIdx] || this.score.chapters[0];
    const bpm = this.score.bpm || 127;
    const barMs = (60000 / bpm) * 4;
    const elapsedBars = Math.max(0, this.scoreBar - 1 + (this.beatInBar - 1) / 4);
    return {
      running: this.running,
      holdChapter: this.holdChapter,
      title: this.score.title,
      bpm,
      totalBars: this.score.totalBars,
      scoreBar: this.scoreBar,
      activeChapterIdx: this.activeChapterIdx,
      queuedChapterIdx: this.queuedChapterIdx,
      chapter: ch,
      elapsedTimecode: formatTimecode(elapsedBars * barMs),
      totalTimecode: formatTimecode(this.score.totalBars * barMs)
    };
  }

  notify() {
    this.onChange(this.getStatus());
  }

  notifyHumanTouch(deck = 'djs') {
    if (!this.running) return;
    this.humanOverrideUntilBar[deck] = this.scoreBar + 2;
  }

  setHoldChapter(held) {
    this.holdChapter = Boolean(held);
    this.notify();
    return this.holdChapter;
  }

  start(fromChapterIdx = 0) {
    const idx = clamp(fromChapterIdx, 0, this.score.chapters.length - 1);
    const ch = this.score.chapters[idx];
    this.running = true;
    this.activeChapterIdx = idx;
    this.queuedChapterIdx = null;
    this.scoreBar = ch.startBar;
    this.beatInBar = 1;
    this.firedCueKeys.clear();
    this.humanOverrideUntilBar = { djs: -1, tb03: -1, hydra: -1 };

    this.applyChapterEntry(ch);
    this.applyBarInterpolation(ch, this.scoreBar);
    this.notify();
    return this.getStatus();
  }

  stop() {
    if (!this.running) return;
    this.running = false;
    this.queuedChapterIdx = null;
    this.sm.setScoreMod({ grooveGravityOffset: 0, stereoGrainPingPong: false });
    this.notify();
  }

  jumpToChapter(chapterIdx) {
    const idx = clamp(chapterIdx, 0, this.score.chapters.length - 1);
    if (!this.running) {
      return this.start(idx);
    }
    this.queuedChapterIdx = idx;
    this.notify();
    return this.getStatus();
  }

  /**
   * Called on every Bar Downbeat (stepInBar === 0) while clock is running.
   */
  onBarDownbeat() {
    if (!this.running) return;

    if (this.queuedChapterIdx !== null) {
      this.activeChapterIdx = this.queuedChapterIdx;
      this.queuedChapterIdx = null;
      const targetCh = this.score.chapters[this.activeChapterIdx];
      this.scoreBar = targetCh.startBar;
      this.firedCueKeys.clear();
      this.applyChapterEntry(targetCh);
    } else {
      const curCh = this.score.chapters[this.activeChapterIdx];
      if (this.scoreBar >= curCh.endBar) {
        if (this.holdChapter) {
          this.scoreBar = curCh.startBar;
          this.firedCueKeys.clear();
        } else if (this.activeChapterIdx + 1 < this.score.chapters.length) {
          this.activeChapterIdx += 1;
          const nextCh = this.score.chapters[this.activeChapterIdx];
          this.scoreBar = nextCh.startBar;
          this.applyChapterEntry(nextCh);
        } else {
          // Score completed cleanly at final bar!
          this.stop();
          return;
        }
      } else {
        this.scoreBar += 1;
      }
    }

    const activeCh = this.score.chapters[this.activeChapterIdx];
    this.applyBarInterpolation(activeCh, this.scoreBar);
    this.notify();
  }

  /**
   * Called on every 16th step to fire exact Beat-level tension cues (e.g. Bar 64 Beat 3 2B VACUUM).
   */
  onStepTick({ stepInBar, absBeat }) {
    if (!this.running) return;
    this.beatInBar = Math.floor(stepInBar / 4) + 1;
    const ch = this.score.chapters[this.activeChapterIdx];
    if (!ch || !Array.isArray(ch.cues)) return;

    for (const cue of ch.cues) {
      const targetStep = ((cue.beat || 1) - 1) * 4;
      if (cue.bar === this.scoreBar && stepInBar === targetStep) {
        const key = `${this.scoreBar}:${stepInBar}:${cue.action}`;
        if (this.firedCueKeys.has(key)) continue;
        this.firedCueKeys.add(key);

        if (cue.action === 'ghost_fill') this.sm.triggerGhostFill(absBeat);
        else if (cue.action === 'vacuum_2b') this.sm.triggerVacuum2B(absBeat);
        else if (cue.action === 'riser_4b') this.sm.triggerPitchRiser4B(absBeat);
      }
    }
  }

  applyChapterEntry(ch) {
    const wantsLead = ch.role === 'lead';
    this.sm.setLeadArmed(wantsLead);
    this.sm.setPhraseSpan(1, 16);
    this.sm.setScoreMod({ stereoGrainPingPong: Boolean(ch.stereoGrainPingPong) });

    if (ch.djs?.bankId) {
      this.sm.queueBank(ch.djs.bankId, { energy: ch.djs.energy || 'drive', commitAt: 'next_bar' });
    }
    if (ch.tb03) {
      if (typeof ch.tb03.enabled === 'boolean') this.sm.setTb03Enabled(ch.tb03.enabled);
      if (ch.tb03.bankId) {
        this.sm.queueTb03Bank(ch.tb03.bankId, { energy: ch.tb03.energy || 'drive', commitAt: 'next_bar' });
      }
    }
    if (ch.hydra) {
      if (typeof ch.hydra.enabled === 'boolean') this.sm.setHydraEnabled(ch.hydra.enabled);
      if (ch.hydra.bankId) {
        this.sm.queueHydraBank(ch.hydra.bankId, { energy: ch.hydra.energy || 'drive', commitAt: 'next_bar' });
      }
    }
    this.sm.promoteQueued();
  }

  applyBarInterpolation(ch, barNum) {
    const span = Math.max(1, ch.endBar - ch.startBar);
    const t = clamp((barNum - ch.startBar) / span, 0, 1);
    const localOffset = barNum - ch.startBar;

    // 1. Inessa Harmonic Progression Shift
    if (Array.isArray(ch.chords) && ch.chords.length > 0) {
      let activeChord = ch.chords[0];
      for (const c of ch.chords) {
        if (localOffset >= (c.barOffset || 0)) activeChord = c;
      }
      this.sm.applyInessaHarmony(activeChord);
    }

    // 2. Continuous Multi-Channel Ramps (Yields smoothly whenever Human Hand touches a deck!)
    const r = ch.ramps || {};
    if (Array.isArray(r.grooveGravityOffset)) {
      this.sm.setScoreMod({
        grooveGravityOffset: Number(lerp(r.grooveGravityOffset[0], r.grooveGravityOffset[1], t).toFixed(3))
      });
    }

    if (r.djs && barNum >= this.humanOverrideUntilBar.djs) {
      for (const [k, pair] of Object.entries(r.djs)) {
        if (Array.isArray(pair)) this.sm.setMacro(k, lerp(pair[0], pair[1], t));
      }
    }
    if (r.tb03 && barNum >= this.humanOverrideUntilBar.tb03) {
      for (const [k, pair] of Object.entries(r.tb03)) {
        if (Array.isArray(pair)) this.sm.setMacro(k, lerp(pair[0], pair[1], t));
      }
    }
    if (r.hydra && barNum >= this.humanOverrideUntilBar.hydra) {
      for (const [k, pair] of Object.entries(r.hydra)) {
        if (Array.isArray(pair)) this.sm.setMacro(k, lerp(pair[0], pair[1], t));
      }
    }
  }

  /**
   * Generates a frame-accurate MP4 / prolink-stage visual cue sheet with exact millisecond
   * and MM:SS.mmm timestamps for every drop, vacuum blackout, 4B riser, and Inessa chord shift.
   */
  generateProlinkCueSheet(score = this.score) {
    const bpm = score.bpm || 127.0;
    const beatMs = 60000 / bpm;
    const barMs = beatMs * 4;
    const toMs = (bar, beat = 1) => Math.round(((bar - 1) * 4 + (beat - 1)) * beatMs);

    const markers = [];
    for (const ch of score.chapters) {
      const startMs = toMs(ch.startBar, 1);
      markers.push({
        timecode: formatTimecode(startMs),
        timeMs: startMs,
        bar: ch.startBar,
        beat: 1,
        visualType: ch.role === 'lead' ? 'DROP_TAKEOVER' : 'CHAPTER_START',
        label: `${ch.code}. ${ch.name} (${ch.role.toUpperCase()})`,
        djsBank: ch.djs?.bankId || null,
        tb03Bank: ch.tb03?.enabled === false ? 'MUTED' : ch.tb03?.bankId || null,
        hydraBank: ch.hydra?.enabled === false ? 'MUTED' : ch.hydra?.bankId || null
      });

      for (const chord of ch.chords || []) {
        const cBar = ch.startBar + (chord.barOffset || 0);
        const cMs = toMs(cBar, 1);
        markers.push({
          timecode: formatTimecode(cMs),
          timeMs: cMs,
          bar: cBar,
          beat: 1,
          visualType: 'HARMONIC_SHIFT',
          label: `INESSA -> ${chord.label}`,
          voicingMidi: chord.voicingMidi || null
        });
      }

      for (const cue of ch.cues || []) {
        const qMs = toMs(cue.bar, cue.beat || 1);
        markers.push({
          timecode: formatTimecode(qMs),
          timeMs: qMs,
          bar: cue.bar,
          beat: cue.beat || 1,
          visualType: cue.visualType || cue.action.toUpperCase(),
          label: `TENSION -> ${cue.action.toUpperCase()}`
        });
      }
    }

    markers.sort((a, b) => a.timeMs - b.timeMs);

    return {
      schema: 'prolink-stage-cues/1.0',
      scoreId: score.scoreId,
      title: score.title,
      bpm,
      key: score.key || 'Fm',
      totalBars: score.totalBars,
      durationMs: Math.round(score.totalBars * barMs),
      durationTimecode: formatTimecode(score.totalBars * barMs),
      markers
    };
  }
}
