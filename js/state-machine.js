/**
 * Deterministic Double-Buffered Phrase & Polyphonic Macro State Machine
 * Shared identically by human touchscreen gestures, AI JSON commands, and Node tests.
 * Zero DOM dependencies; zero randomness in the real-time clock loop.
 */

export const ENERGIES = ['light', 'drive', 'heavy', 'peak'];

export const INESSA_DEMO_CHORDS = [
  { label: 'Cm9 (i)',     tonicPc: 0, tonicName: 'C',  mode: 'minor', voicingPcs: [0, 3, 7, 10] },
  { label: 'AbMaj7 (VI)', tonicPc: 0, tonicName: 'C',  mode: 'minor', voicingPcs: [8, 0, 3, 7]  },
  { label: 'Fm9 (iv)',    tonicPc: 0, tonicName: 'C',  mode: 'minor', voicingPcs: [5, 8, 0, 3]  },
  { label: 'G7alt (V7)',  tonicPc: 0, tonicName: 'C',  mode: 'minor', voicingPcs: [7, 11, 2, 5] },
  { label: 'Dm7b5 (ii°)', tonicPc: 2, tonicName: 'D',  mode: 'minor', voicingPcs: [2, 5, 8, 0]  },
  { label: 'Gm9 (i)',     tonicPc: 7, tonicName: 'G',  mode: 'minor', voicingPcs: [7, 10, 2, 5] }
];

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

/**
 * Folds a semitone offset into [-5 .. +6] around rootNote (48)
 * so DJS-1000 samples stay fat and never "chipmunk".
 */
export function foldSemitoneOffset(semitones) {
  const mod = ((semitones % 12) + 12) % 12;
  return mod > 6 ? mod - 12 : mod;
}

export class OrbitalStateMachine {
  constructor(contract) {
    if (!contract || !Array.isArray(contract.banks) || contract.banks.length === 0) {
      throw new Error('Invalid banks.json contract: missing banks array');
    }
    this.contract = structuredClone(contract);
    this.bankMap = new Map(this.contract.banks.map((b) => [b.bankId, b]));

    const s = this.contract.state;
    this.state = {
      active: {
        role: s.active.role || 'back',
        bankId: s.active.bankId,
        energy: s.active.energy || 'drive',
        phraseStartBar: clamp(s.active.phraseStartBar || 1, 1, 16),
        phraseEndBar: clamp(s.active.phraseEndBar || 16, 1, 16),
        mutationIdx: 0
      },
      queued: s.queued
        ? {
            role: s.queued.role || 'back',
            bankId: s.queued.bankId,
            energy: s.queued.energy || 'heavy',
            phraseStartBar: clamp(s.queued.phraseStartBar || 1, 1, 16),
            phraseEndBar: clamp(s.queued.phraseEndBar || 16, 1, 16),
            commitAt: s.queued.commitAt || 'next_phrase',
            mutationIdx: 0
          }
        : null,
      leadArmed: Boolean(s.leadArmed),
      commitPolicy: s.queued?.commitAt || 'next_phrase', // 'next_phrase' | 'next_bar'
      harmonicMode: s.harmonicMode || 'follow_chord',    // 'fixed' | 'tonic' | 'follow_chord'
      harmonicKey: structuredClone(
        s.harmonicKey || { tonicPc: 0, tonicName: 'C', mode: 'minor', voicingPcs: [0, 3, 7, 10] }
      ),
       chordLabel: 'Cm9 (i)',
      stemMutes: structuredClone(
        s.stemMutes || { kick: false, perc: false, tops: false, tonal: false }
      ),
      controls: structuredClone(
        s.controls || { densityScale: 0.72, velocityCeiling: 114 }
      ),
      macros: structuredClone(
        s.macros || { pocketAir: 0.48, darkBite: 0.50, warp: 0.18, swing: 0.54, mode: 'spring' }
      ),
      homeMacros: {
        pocketAir: s.macros?.pocketAir ?? 0.48,
        darkBite: s.macros?.darkBite ?? 0.50,
        warp: 0,
        swing: s.macros?.swing ?? 0.54
      },
      tension: {
        ghostFillActiveUntilBeat: -1,
        vacuumActiveUntilBeat: -1,
        riserStartBeat: -1,
        riserEndBeat: -1,
        ratchetHeld: false,
        ratchetIntensity: 0 // 0.0 (1/16) -> 1.0 (1/32 + pitch ramp)
      },
      lastSafetyRejectionMs: 0
    };

    this.listeners = new Set();
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit() {
    for (const fn of this.listeners) fn(this.getSnapshot());
  }

  getSnapshot() {
    return this.state;
  }

  getBank(bankId) {
    return this.bankMap.get(bankId) || this.contract.banks[0];
  }

  getActiveBank() {
    return this.getBank(this.state.active.bankId);
  }

  getQueuedBank() {
    return this.state.queued ? this.getBank(this.state.queued.bankId) : null;
  }

  /**
   * Safety gate toggle for entering LEAD full-deck takeover banks.
   */
  setLeadArmed(armed) {
    this.state.leadArmed = Boolean(armed);
    if (!this.state.leadArmed && this.state.queued?.role === 'lead' && this.state.active.role === 'back') {
      // Disarming cancels any pending back -> lead takeover before it drops
      this.state.queued = null;
    }
    this.emit();
    return this.state.leadArmed;
  }

  /**
   * Queues a bank switch while strictly enforcing the BACK -> LEAD safety gate.
   */
  queueBank(bankId, options = {}) {
    const bank = this.bankMap.get(bankId);
    if (!bank) return { accepted: false, reason: 'UNKNOWN_BANK' };

    if (bank.role === 'lead' && this.state.active.role !== 'lead' && !this.state.leadArmed) {
      this.state.lastSafetyRejectionMs = Date.now();
      this.emit();
      return { accepted: false, reason: 'LEAD_LOCKED' };
    }

    const base = this.state.queued || this.state.active;
    const targetEnergy = options.energy || base.energy;
    const commitAt = options.commitAt || this.state.commitPolicy;

    // If tapping the exact bank+energy already playing with no mutation, clear redundant queue
    if (
      bank.bankId === this.state.active.bankId &&
      targetEnergy === this.state.active.energy &&
      (options.mutationIdx ?? 0) === this.state.active.mutationIdx
    ) {
      this.state.queued = null;
      this.emit();
      return { accepted: true, clearedQueue: true };
    }

    this.state.queued = {
      role: bank.role,
      bankId: bank.bankId,
      energy: ENERGIES.includes(targetEnergy) ? targetEnergy : 'drive',
      phraseStartBar: base.phraseStartBar,
      phraseEndBar: base.phraseEndBar,
      commitAt,
      mutationIdx: options.mutationIdx ?? 0
    };
    this.emit();
    return { accepted: true, queued: structuredClone(this.state.queued) };
  }

  /**
   * Queues an energy shift (LIGHT / DRIVE / HEAVY / PEAK) on the queued or active bank.
   */
  queueEnergy(energy) {
    if (!ENERGIES.includes(energy)) return { accepted: false, reason: 'INVALID_ENERGY' };
    const targetBankId = this.state.queued ? this.state.queued.bankId : this.state.active.bankId;
    const mut = this.state.queued ? this.state.queued.mutationIdx : this.state.active.mutationIdx;
    return this.queueBank(targetBankId, { energy, mutationIdx: mut });
  }

  setCommitPolicy(policy) {
    if (policy !== 'next_phrase' && policy !== 'next_bar') return;
    this.state.commitPolicy = policy;
    if (this.state.queued) {
      this.state.queued.commitAt = policy;
    }
    this.emit();
  }

  /**
   * Sets the active & queued phrase loop window [startBar .. endBar] (1..16).
   * Supports 1-tap length (1..N) and 2-finger / drag turnaround trap ([A..B]).
   */
  setPhraseSpan(barA, barB = 1) {
    const start = clamp(Math.min(barA, barB), 1, 16);
    const end = clamp(Math.max(barA, barB), 1, 16);
    this.state.active.phraseStartBar = start;
    this.state.active.phraseEndBar = end;
    if (this.state.queued) {
      this.state.queued.phraseStartBar = start;
      this.state.queued.phraseEndBar = end;
    }
    this.emit();
    return { phraseStartBar: start, phraseEndBar: end, lengthBars: end - start + 1 };
  }

  /**
   * MUTATE NEXT: Deterministically swaps or mutates Buffer B within the same role & energy palette.
   */
  mutateQueued() {
    const ref = this.state.queued || this.state.active;
    const sameRoleBanks = this.contract.banks.filter((b) => b.role === ref.role);
    const idx = sameRoleBanks.findIndex((b) => b.bankId === ref.bankId);
    const nextMutation = ((ref.mutationIdx || 0) + 1) % 4;

    // Every 2nd press shifts to a sibling palette bank; odd presses create rhythmic step variations
    let nextBank = sameRoleBanks[idx >= 0 ? idx : 0];
    if (nextMutation % 2 === 0 && sameRoleBanks.length > 1) {
      nextBank = sameRoleBanks[(idx + 1) % sameRoleBanks.length];
    }

    this.state.queued = {
      role: nextBank.role,
      bankId: nextBank.bankId,
      energy: ref.energy,
      phraseStartBar: this.state.active.phraseStartBar,
      phraseEndBar: this.state.active.phraseEndBar,
      commitAt: this.state.commitPolicy,
      mutationIdx: nextMutation === 0 ? 1 : nextMutation
    };
    this.emit();
    return structuredClone(this.state.queued);
  }

  /**
   * Promotes queued -> active on a bar/phrase commit boundary.
   * Returns { promoted, sceneChanged, djsScene } so the MIDI engine knows what fired.
   */
  promoteQueued() {
    if (!this.state.queued) return { promoted: false, sceneChanged: false, djsScene: null };

    const prevBank = this.getActiveBank();
    const nextQueued = this.state.queued;
    const nextBank = this.getBank(nextQueued.bankId);
    const sceneChanged = prevBank.djsScene !== nextBank.djsScene;

    const wasLead = this.state.active.role === 'lead';
    this.state.active = {
      role: nextQueued.role,
      bankId: nextQueued.bankId,
      energy: nextQueued.energy,
      phraseStartBar: nextQueued.phraseStartBar,
      phraseEndBar: nextQueued.phraseEndBar,
      mutationIdx: nextQueued.mutationIdx || 0
    };
    this.state.queued = null;

    // Returning from LEAD -> BACK automatically re-locks the safety gate!
    if (wasLead && this.state.active.role === 'back') {
      this.state.leadArmed = false;
    }

    // Apply the new bank+energy DSP macro snapshot when in SPRING mode
    const preset = nextBank.energies?.[this.state.active.energy]?.macroPreset;
    if (preset) {
      this.state.homeMacros.pocketAir = preset.pocketAir ?? this.state.homeMacros.pocketAir;
      this.state.homeMacros.darkBite = preset.darkBite ?? this.state.homeMacros.darkBite;
      if (this.state.macros.mode === 'spring') {
        this.state.macros.pocketAir = this.state.homeMacros.pocketAir;
        this.state.macros.darkBite = this.state.homeMacros.darkBite;
        this.state.macros.warp = 0;
      }
    }

    this.emit();
    return {
      promoted: true,
      sceneChanged,
      djsScene: nextBank.djsScene,
      active: structuredClone(this.state.active)
    };
  }

  /**
   * Checks whether a given 1-indexed phrase bar transition should promote Buffer B.
   */
  shouldCommitOnBarBoundary(finishingPhraseBar) {
    if (!this.state.queued) return false;
    if (this.state.queued.commitAt === 'next_bar') return true;
    return finishingPhraseBar >= this.state.active.phraseEndBar;
  }

  toggleStemMute(group) {
    if (!(group in this.state.stemMutes)) return;
    this.state.stemMutes[group] = !this.state.stemMutes[group];
    this.emit();
    return this.state.stemMutes[group];
  }

  setMacro(key, value) {
    if (!(key in this.state.macros) || key === 'mode') return;
    this.state.macros[key] = clamp(value, key === 'swing' ? 0.5 : 0, key === 'swing' ? 0.7 : 1);
    this.emit();
  }

  setMacroMode(mode) {
    if (mode !== 'spring' && mode !== 'latch') return;
    this.state.macros.mode = mode;
    if (mode === 'spring') {
      this.releaseSpringMacros();
    } else {
      this.emit();
    }
  }

  releaseSpringMacros() {
    if (this.state.macros.mode !== 'spring') return;
    this.state.macros.warp = 0;
    this.state.macros.swing = this.state.homeMacros.swing;
    this.emit();
  }

  resetMacrosToHome() {
    const bank = this.getActiveBank();
    const preset = bank.energies?.[this.state.active.energy]?.macroPreset;
    this.state.macros.pocketAir = preset?.pocketAir ?? 0.48;
    this.state.macros.darkBite = preset?.darkBite ?? 0.50;
    this.state.macros.warp = 0;
    this.state.macros.swing = 0.54;
    this.emit();
  }

  setControl(key, value) {
    if (key === 'densityScale') this.state.controls.densityScale = clamp(value, 0.1, 1.0);
    if (key === 'velocityCeiling') this.state.controls.velocityCeiling = Math.round(clamp(value, 40, 127));
    this.emit();
  }

  setHarmonicMode(mode) {
    if (!['fixed', 'tonic', 'follow_chord'].includes(mode)) return;
    this.state.harmonicMode = mode;
    this.emit();
  }

  applyInessaHarmony({ tonicPc, tonicName, mode, voicingPcs, label }) {
    if (typeof tonicPc === 'number') this.state.harmonicKey.tonicPc = ((tonicPc % 12) + 12) % 12;
    if (tonicName) this.state.harmonicKey.tonicName = tonicName;
    if (mode) this.state.harmonicKey.mode = mode;
    if (Array.isArray(voicingPcs) && voicingPcs.length > 0) {
      this.state.harmonicKey.voicingPcs = voicingPcs.map((n) => ((n % 12) + 12) % 12);
    }
    if (label) this.state.chordLabel = label;
    this.emit();
  }

  /**
   * Tension modifiers (GHOST FILL, 2B VACUUM, PITCH RISER 4B, RATCHET 1/16->1/32).
   */
  triggerGhostFill(currentAbsBeat) {
    const nextBeat = Math.ceil(currentAbsBeat + 0.05);
    this.state.tension.ghostFillActiveUntilBeat = nextBeat + 2;
    this.emit();
  }

  triggerVacuum2B(currentAbsBeat) {
    const start = Math.floor(currentAbsBeat);
    this.state.tension.vacuumActiveUntilBeat = start + 2;
    this.emit();
  }

  triggerPitchRiser4B(currentAbsBeat) {
    const nextBarBeat = Math.ceil((currentAbsBeat + 0.1) / 4) * 4;
    if (this.state.tension.riserEndBeat > currentAbsBeat) {
      // Tapping again cancels armed riser
      this.state.tension.riserStartBeat = -1;
      this.state.tension.riserEndBeat = -1;
    } else {
      this.state.tension.riserStartBeat = nextBarBeat;
      this.state.tension.riserEndBeat = nextBarBeat + 16; // 4 bars = 16 beats
    }
    this.emit();
  }

  setRatchet(held, intensity = 0) {
    this.state.tension.ratchetHeld = Boolean(held);
    this.state.tension.ratchetIntensity = clamp(intensity, 0, 1);
    this.emit();
  }

  clearAllTension() {
    this.state.tension.ghostFillActiveUntilBeat = -1;
    this.state.tension.vacuumActiveUntilBeat = -1;
    this.state.tension.riserStartBeat = -1;
    this.state.tension.riserEndBeat = -1;
    this.state.tension.ratchetHeld = false;
    this.state.tension.ratchetIntensity = 0;
    this.emit();
  }

  /**
   * Resolves the exact DJS-1000 MIDI Note (24..72, root = 48) for a track,
   * incorporating per-step pitchOffset AND Inessa harmonic mode.
   */
  resolveMidiNote(trackDef, stepPitchOffset = 0) {
    let note = (trackDef.rootNote || 48) + (stepPitchOffset || 0);
    if (typeof trackDef.voiceSlot === 'number' && this.state.harmonicMode !== 'fixed') {
      if (this.state.harmonicMode === 'tonic') {
        note += foldSemitoneOffset(this.state.harmonicKey.tonicPc);
      } else if (this.state.harmonicMode === 'follow_chord') {
        const pcs = this.state.harmonicKey.voicingPcs;
        const pc = pcs[trackDef.voiceSlot % pcs.length] ?? this.state.harmonicKey.tonicPc;
        note += foldSemitoneOffset(pc);
      }
    }
    return clamp(Math.round(note), 24, 72);
  }

  /**
   * Computes all scheduled Note events for a single 16th-note step (0..15) inside phraseBar (1..16).
   * Pure & deterministic for a given state snapshot.
   */
  computeStepEvents(stepInBar, phraseBar, absBeat) {
    const t = this.state.tension;
    if (absBeat < t.vacuumActiveUntilBeat) {
      return []; // 2-Beat Vacuum hard-gates all triggers
    }

    const bank = this.getActiveBank();
    const energyBlock = bank.energies?.[this.state.active.energy];
    if (!energyBlock) return [];

    const trackById = new Map(bank.tracks.map((tr) => [tr.track, tr]));
    const events = [];
    const mut = this.state.active.mutationIdx || 0;
    const density = this.state.controls.densityScale;
    const ceiling = this.state.controls.velocityCeiling;

    // Determine tier cutoff from live DENSITY slider
    const maxTier = density < 0.42 ? 1 : density < 0.78 ? 2 : 3;

    for (const s of energyBlock.steps) {
      if ((s.tier || 1) > maxTier) continue;
      if (s.barMod && phraseBar % s.barMod !== 0) continue;

      // Deterministic step rotation on non-kick tracks when MUTATE NEXT variation > 0
      const tr = trackById.get(s.track);
      if (!tr) continue;

      let effectiveStep = s.step;
      if (mut > 0 && tr.group !== 'kick') {
        const shift = mut === 1 ? 2 : mut === 2 ? -1 : 3;
        // Keep core backbeats anchored while shifting syncopated offbeats
        if (s.step % 4 !== 0) {
          effectiveStep = (s.step + shift + 16) % 16;
        }
      }

      if (effectiveStep !== stepInBar) continue;

      const muteGroup = tr.group === 'texture' ? 'tops' : tr.group;
      if (this.state.stemMutes[muteGroup]) continue;

      const note = this.resolveMidiNote(tr, s.pitchOffset || 0);
      const vel = clamp(Math.min(s.vel, ceiling), 1, 127);
      events.push({
        channel: tr.track - 1, // DJS-1000 Track 1..16 = MIDI Ch 0..15
        track: tr.track,
        group: tr.group,
        synth: tr.synth,
        note,
        velocity: vel,
        durationMs: tr.gateMode ? 110 : 85
      });
    }

    // GHOST FILL overlay: syncopated velocity-ramped pickup hits on Track 13
    const fillTrackId = bank.tensionMap?.ghost_fill?.track || 13;
    const fillTrack = trackById.get(fillTrackId);
    if (fillTrack && !this.state.stemMutes.perc && absBeat < t.ghostFillActiveUntilBeat) {
      if (stepInBar % 2 === 1 || stepInBar >= 12) {
        const ramp = 72 + (stepInBar / 15) * 44;
        events.push({
          channel: fillTrack.track - 1,
          track: fillTrack.track,
          group: 'perc',
          synth: fillTrack.synth || 'snare',
          note: this.resolveMidiNote(fillTrack, mut > 1 ? 2 : 0),
          velocity: clamp(Math.min(Math.round(ramp), ceiling), 1, 127),
          durationMs: 65
        });
      }
    }

    // 4-BAR PITCH RISER overlay: chromatic rise Note 48 -> 60 across 16 beats
    if (t.riserEndBeat > t.riserStartBeat && absBeat >= t.riserStartBeat && absBeat < t.riserEndBeat) {
      const riserCfg = bank.tensionMap?.pitch_riser || { track: 14, noteStart: 48, noteEnd: 60 };
      const riserTr = trackById.get(riserCfg.track || 14);
      if (riserTr && !this.state.stemMutes.tonal && stepInBar % 2 === 0) {
        const progress = clamp((absBeat - t.riserStartBeat) / (t.riserEndBeat - t.riserStartBeat), 0, 1);
        const note = Math.round(riserCfg.noteStart + progress * (riserCfg.noteEnd - riserCfg.noteStart));
        const vel = clamp(Math.min(Math.round(74 + progress * 48), ceiling), 1, 127);
        events.push({
          channel: riserTr.track - 1,
          track: riserTr.track,
          group: 'tonal',
          synth: 'riser',
          note,
          velocity: vel,
          durationMs: 140
        });
      }
    }

    // RATCHET 1/16 -> 1/32 momentary arc
    if (t.ratchetHeld) {
      const ratCfg = bank.tensionMap?.ratchet_arc || { track: 13, rampPitch: 6 };
      const ratTr = trackById.get(ratCfg.track || 13);
      if (ratTr && !this.state.stemMutes.perc) {
        const pitchUp = Math.round(t.ratchetIntensity * (ratCfg.rampPitch || 6));
        const baseNote = this.resolveMidiNote(ratTr, pitchUp);
        const vel = clamp(Math.min(Math.round(86 + t.ratchetIntensity * 38), ceiling), 1, 127);
        events.push({
          channel: ratTr.track - 1,
          track: ratTr.track,
          group: 'perc',
          synth: ratTr.synth || 'snare',
          note: baseNote,
          velocity: vel,
          durationMs: 45,
          subRetrigger32: t.ratchetIntensity >= 0.52 // Fires both 1/16 and mid-step 1/32 + DJS CC 55/56
        });
      }
    }

    return events;
  }

  /**
   * Fans out the 4 Orbital Macro Axes into concrete 16-channel DJS-1000 CC packets.
   * Respects target stem masks ('perc', 'tops', 'texture', 'tonal', 'nonKick', 'all').
   */
  computeMacroCCPackets() {
    const bank = this.getActiveBank();
    const bindings = this.contract.macroBindings || {};
    const m = this.state.macros;
    const packets = [];

    const matchesTarget = (tr, targetMask) => {
      if (targetMask === 'all') return true;
      if (targetMask === 'nonKick') return tr.group !== 'kick';
      return tr.group === targetMask;
    };

    const evalCurve = (bind, norm) => {
      if (typeof bind.neutral === 'number') {
        // Bipolar around 0.50 center detent
        if (norm <= 0.5) {
          const t = norm / 0.5;
          return Math.round(bind.min + t * (bind.neutral - bind.min));
        }
        const t = (norm - 0.5) / 0.5;
        return Math.round(bind.neutral + t * (bind.max - bind.neutral));
      }
      return Math.round(bind.min + norm * (bind.max - bind.min));
    };

    for (const axis of ['pocketAir', 'darkBite', 'warp']) {
      const axisBinds = bindings[axis] || [];
      const norm = clamp(m[axis] ?? 0, 0, 1);
      for (const bind of axisBinds) {
        const val = clamp(evalCurve(bind, norm), 0, 127);
        for (const tr of bank.tracks) {
          if (matchesTarget(tr, bind.targets)) {
            packets.push({
              channel: tr.track - 1,
              track: tr.track,
              cc: bind.cc,
              value: val,
              label: bind.label
            });
          }
        }
      }
    }

    // DJS-1000 Native Sub-Step Hardware Retrigger (CC 55 Count / CC 56 Speed) on Ratchet track
    const ratTrackId = bank.tensionMap?.ratchet_arc?.track || 13;
    const ratActive = this.state.tension.ratchetHeld && this.state.tension.ratchetIntensity >= 0.52;
    packets.push({
      channel: ratTrackId - 1,
      track: ratTrackId,
      cc: 55, // RETRIGGER CNT
      value: ratActive ? 2 : 1,
      label: 'Retrig Count'
    });
    packets.push({
      channel: ratTrackId - 1,
      track: ratTrackId,
      cc: 56, // RETRIGGER SPD (1/32)
      value: ratActive ? 96 : 64,
      label: 'Retrig Speed'
    });

    return packets;
  }
}
