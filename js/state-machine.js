/**
 * Deterministic Double-Buffered Phrase & Macro State Machine (DJS-1000 + Roland TB-03)
 * Shared identically by human touchscreen gestures, AI JSON commands, and Node tests.
 * Zero DOM dependencies, zero audio synthesis bloat, zero randomness in the clock loop.
 */

export const ENERGIES = ['light', 'drive', 'heavy', 'peak'];

export const INESSA_DEMO_CHORDS = [
  { label: 'Cm9 (i)',     tonicPc: 0, tonicName: 'C', mode: 'minor', voicingPcs: [0, 3, 7, 10] },
  { label: 'AbMaj7 (VI)', tonicPc: 0, tonicName: 'C', mode: 'minor', voicingPcs: [8, 0, 3, 7]  },
  { label: 'Fm9 (iv)',    tonicPc: 0, tonicName: 'C', mode: 'minor', voicingPcs: [5, 8, 0, 3]  },
  { label: 'G7alt (V7)',  tonicPc: 0, tonicName: 'C', mode: 'minor', voicingPcs: [7, 11, 2, 5] },
  { label: 'Dm7b5 (ii°)', tonicPc: 2, tonicName: 'D', mode: 'minor', voicingPcs: [2, 5, 8, 0]  },
  { label: 'Gm9 (i)',     tonicPc: 7, tonicName: 'G', mode: 'minor', voicingPcs: [7, 10, 2, 5] }
];

const MINOR_DEGREES = [0, 3, 7, 10];
const MAJOR_DEGREES = [0, 4, 7, 11];

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

/**
 * Folds a semitone offset into [-5 .. +6] around rootNote (48)
 * so DJS-1000 samples stay thick and never "chipmunk".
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

    const tbCfg = this.contract.tb03 || { midiChannel: 2, baseNote: 36, banks: [], state: {} };
    this.tb03Channel = clamp((tbCfg.midiChannel || 2) - 1, 0, 15);
    this.tb03BaseNote = tbCfg.baseNote || 36;
    this.tb03BankMap = new Map((tbCfg.banks || []).map((b) => [b.bankId, b]));

    const hyCfg = this.contract.hydra || { lowerChannel: 3, upperChannel: 4, baseNote: 48, banks: [], state: {} };
    this.hydraLowerCh = clamp((hyCfg.lowerChannel || 3) - 1, 0, 15);
    this.hydraUpperCh = clamp((hyCfg.upperChannel || 4) - 1, 0, 15);
    this.hydraBaseNote = hyCfg.baseNote || 48;
    this.hydraBankMap = new Map((hyCfg.banks || []).map((b) => [b.bankId, b]));

    const s = this.contract.state;
    const tbs = tbCfg.state || {};
    const hys = hyCfg.state || {};
    const firstTbBank = tbCfg.banks?.[0]?.bankId || 'tb_bubble_01';
    const firstHyBank = hyCfg.banks?.[0]?.bankId || 'hy_dub_pulse_01';

    this.state = {
      crateName: this.contract.crateName || 'FACTORY V2.3',
      crateRevision: 1,
      viewDeck: 'djs', // 'djs' | 'tb03' | 'hydra'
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
      tb03: {
        enabled: tbs.enabled ?? true,
        coupledToDjs: Boolean(tbs.coupledToDjs),
        active: {
          role: tbs.active?.role || 'back',
          bankId: tbs.active?.bankId || firstTbBank,
          energy: tbs.active?.energy || 'drive',
          mutationIdx: 0
        },
        queued: tbs.queued
          ? {
              role: tbs.queued.role || 'back',
              bankId: tbs.queued.bankId,
              energy: tbs.queued.energy || 'heavy',
              commitAt: tbs.queued.commitAt || 'next_phrase',
              mutationIdx: 0
            }
          : null,
        macros: structuredClone(
          tbs.macros || {
            rubberScream: 0.36,
            tightEcho: 0.28,
            cutoff: 0.38,
            resonance: 0.56,
            mode: 'spring'
          }
        ),
        homeMacros: {
          rubberScream: tbs.macros?.rubberScream ?? 0.36,
          tightEcho: tbs.macros?.tightEcho ?? 0.28,
          cutoff: tbs.macros?.cutoff ?? 0.38,
          resonance: tbs.macros?.resonance ?? 0.56
        },
        // 16-step live ring expression overrides: null | 'accent' | 'slide' | 'mute'
        stepMods: Array(16).fill(null)
      },
      hydra: {
        enabled: hys.enabled ?? true,
        upperHandsFree: Boolean(hys.upperHandsFree),
        active: {
          role: hys.active?.role || 'back',
          bankId: hys.active?.bankId || firstHyBank,
          energy: hys.active?.energy || 'drive',
          mutationIdx: 0
        },
        queued: hys.queued
          ? {
              role: hys.queued.role || 'back',
              bankId: hys.queued.bankId,
              energy: hys.queued.energy || 'heavy',
              commitAt: hys.queued.commitAt || 'next_phrase',
              mutationIdx: 0
            }
          : null,
        macros: structuredClone(
          hys.macros || {
            waveScan: 0.36,
            mutantGrit: 0.28,
            cloudSpace: 0.42,
            phazBite: 0.30,
            mode: 'spring'
          }
        ),
        homeMacros: {
          waveScan: hys.macros?.waveScan ?? 0.36,
          mutantGrit: hys.macros?.mutantGrit ?? 0.28,
          cloudSpace: hys.macros?.cloudSpace ?? 0.42,
          phazBite: hys.macros?.phazBite ?? 0.30
        },
        // 16-step live ring expression overrides: null | 'poly_at' | 'stab' | 'mute'
        stepMods: Array(16).fill(null)
      },
      scoreMod: {
        grooveGravityOffset: 0,    // -0.15 .. +0.20 dynamic sub-step drag/push on non-kick tracks
        stereoGrainPingPong: false // Alternates CC 10 Pan + CC 21 Sample Start on 16ths
      },
      leadArmed: Boolean(s.leadArmed),
      commitPolicy: s.queued?.commitAt || 'next_phrase',
      harmonicMode: s.harmonicMode || 'follow_chord',
      harmonicKey: structuredClone(
        s.harmonicKey || { tonicPc: 0, tonicName: 'C', mode: 'minor', voicingPcs: [0, 3, 7, 10], voicingMidi: null }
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
        ratchetIntensity: 0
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

  /**
   * Hot-loads an external Crate JSON from the Loopmasters Crate Miner app
   * (via File Picker, Drag & Drop, or BroadcastChannel('orbital-crate')).
   * Always forces leadArmed = false and selects/queues a safe BACK bank first.
   */
  loadCrate(crateData) {
    if (!crateData || typeof crateData !== 'object') {
      return { ok: false, reason: 'INVALID_JSON' };
    }
    const hasDjs = Array.isArray(crateData.banks) && crateData.banks.length > 0;
    const tbBanks = crateData.tb03?.banks || crateData.tb03Banks;
    const hasTb = Array.isArray(tbBanks) && tbBanks.length > 0;
    const hyBanks = crateData.hydra?.banks || crateData.hydraBanks;
    const hasHy = Array.isArray(hyBanks) && hyBanks.length > 0;
    if (!hasDjs && !hasTb && !hasHy) {
      return { ok: false, reason: 'NO_BANKS_IN_CRATE' };
    }

    const incoming = structuredClone(crateData);
    this.state.leadArmed = false;

    if (hasDjs) {
      this.contract.banks = incoming.banks;
      this.bankMap = new Map(this.contract.banks.map((b) => [b.bankId, b]));
      const safeBack = this.contract.banks.find((b) => b.role === 'back') || this.contract.banks[0];
      if (!this.bankMap.has(this.state.active.bankId)) {
        this.state.active.bankId = safeBack.bankId;
        this.state.active.role = safeBack.role;
      }
      this.state.queued = {
        role: safeBack.role,
        bankId: safeBack.bankId,
        energy: this.state.active.energy,
        phraseStartBar: this.state.active.phraseStartBar,
        phraseEndBar: this.state.active.phraseEndBar,
        commitAt: this.state.commitPolicy,
        mutationIdx: 0
      };
      if (typeof safeBack.swing === 'number') {
        this.state.homeMacros.swing = clamp(safeBack.swing, 0.5, 0.68);
        this.state.macros.swing = this.state.homeMacros.swing;
      }
    }

    if (hasTb) {
      if (!this.contract.tb03) this.contract.tb03 = { midiChannel: 2, baseNote: 36, banks: [] };
      this.contract.tb03.banks = tbBanks;
      this.tb03BankMap = new Map(tbBanks.map((b) => [b.bankId, b]));
      const safeTb = tbBanks.find((b) => b.role === 'back') || tbBanks[0];
      if (!this.tb03BankMap.has(this.state.tb03.active.bankId)) {
        this.state.tb03.active.bankId = safeTb.bankId;
        this.state.tb03.active.role = safeTb.role;
      }
      this.state.tb03.queued = {
        role: safeTb.role,
        bankId: safeTb.bankId,
        energy: this.state.tb03.active.energy,
        commitAt: this.state.commitPolicy,
        mutationIdx: 0
      };
    }

    if (hasHy) {
      if (!this.contract.hydra) this.contract.hydra = { lowerChannel: 3, upperChannel: 4, baseNote: 48, banks: [] };
      this.contract.hydra.banks = hyBanks;
      this.hydraBankMap = new Map(hyBanks.map((b) => [b.bankId, b]));
      const safeHy = hyBanks.find((b) => b.role === 'back') || hyBanks[0];
      if (!this.hydraBankMap.has(this.state.hydra.active.bankId)) {
        this.state.hydra.active.bankId = safeHy.bankId;
        this.state.hydra.active.role = safeHy.role;
      }
      this.state.hydra.queued = {
        role: safeHy.role,
        bankId: safeHy.bankId,
        energy: this.state.hydra.active.energy,
        commitAt: this.state.commitPolicy,
        mutationIdx: 0
      };
    }

    this.state.crateName = String(incoming.crateName || incoming.name || 'CUSTOM CRATE').slice(0, 28).toUpperCase();
    this.state.crateRevision += 1;
    this.emit();
    return {
      ok: true,
      crateName: this.state.crateName,
      djsBanks: hasDjs ? this.contract.banks.length : 0,
      tb03Banks: hasTb ? tbBanks.length : 0,
      hydraBanks: hasHy ? hyBanks.length : 0
    };
  }

  setViewDeck(deck) {
    if (deck !== 'djs' && deck !== 'tb03' && deck !== 'hydra') return;
    this.state.viewDeck = deck;
    this.emit();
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

  getTb03Bank(bankId) {
    return this.tb03BankMap.get(bankId) || this.contract.tb03?.banks?.[0] || null;
  }

  getActiveTb03Bank() {
    return this.getTb03Bank(this.state.tb03.active.bankId);
  }

  getQueuedTb03Bank() {
    return this.state.tb03.queued ? this.getTb03Bank(this.state.tb03.queued.bankId) : null;
  }

  getHydraBank(bankId) {
    return this.hydraBankMap.get(bankId) || this.contract.hydra?.banks?.[0] || null;
  }

  getActiveHydraBank() {
    return this.getHydraBank(this.state.hydra.active.bankId);
  }

  getQueuedHydraBank() {
    return this.state.hydra.queued ? this.getHydraBank(this.state.hydra.queued.bankId) : null;
  }

  setTb03Enabled(enabled) {
    this.state.tb03.enabled = Boolean(enabled);
    this.emit();
    return this.state.tb03.enabled;
  }

  setHydraEnabled(enabled) {
    this.state.hydra.enabled = Boolean(enabled);
    this.emit();
    return this.state.hydra.enabled;
  }

  setHydraUpperHandsFree(free) {
    this.state.hydra.upperHandsFree = Boolean(free);
    this.emit();
    return this.state.hydra.upperHandsFree;
  }

  setTb03Coupled(coupled) {
    this.state.tb03.coupledToDjs = Boolean(coupled);
    this.emit();
    return this.state.tb03.coupledToDjs;
  }

  setScoreMod({ grooveGravityOffset, stereoGrainPingPong } = {}) {
    if (typeof grooveGravityOffset === 'number') {
      this.state.scoreMod.grooveGravityOffset = clamp(grooveGravityOffset, -0.22, 0.24);
    }
    if (typeof stereoGrainPingPong === 'boolean') {
      this.state.scoreMod.stereoGrainPingPong = stereoGrainPingPong;
    }
    this.emit();
  }

  /**
   * Cycles a live 16-segment ring expression pip in TB-03 mode:
   * null (pattern default) -> 'accent' (Vel 116) -> 'slide' (CC 102 + tie + Vel 116) -> 'mute' -> null
   */
  cycleTb03StepMod(stepIdx) {
    if (stepIdx < 0 || stepIdx >= 16) return null;
    const order = [null, 'accent', 'slide', 'mute'];
    const cur = this.state.tb03.stepMods[stepIdx];
    const next = order[(order.indexOf(cur) + 1) % order.length];
    this.state.tb03.stepMods[stepIdx] = next;
    this.emit();
    return next;
  }

  clearTb03StepMods() {
    this.state.tb03.stepMods.fill(null);
    this.emit();
  }

  /**
   * Cycles a live 16-segment ring expression pip in HYDRA mode:
   * null (pattern default) -> 'poly_at' (0xA0 tension snarl) -> 'stab' (4-voice Inessa hit) -> 'mute' -> null
   */
  cycleHydraStepMod(stepIdx) {
    if (stepIdx < 0 || stepIdx >= 16) return null;
    const order = [null, 'poly_at', 'stab', 'mute'];
    const cur = this.state.hydra.stepMods[stepIdx];
    const next = order[(order.indexOf(cur) + 1) % order.length];
    this.state.hydra.stepMods[stepIdx] = next;
    this.emit();
    return next;
  }

  clearHydraStepMods() {
    this.state.hydra.stepMods.fill(null);
    this.emit();
  }

  /**
   * Safety gate toggle for entering LEAD full-deck takeover banks (DJS, TB-03 & HYDRA).
   */
  setLeadArmed(armed) {
    this.state.leadArmed = Boolean(armed);
    if (!this.state.leadArmed) {
      if (this.state.queued?.role === 'lead' && this.state.active.role === 'back') {
        this.state.queued = null;
      }
      if (this.state.tb03.queued?.role === 'lead' && this.state.tb03.active.role === 'back') {
        this.state.tb03.queued = null;
      }
      if (this.state.hydra.queued?.role === 'lead' && this.state.hydra.active.role === 'back') {
        this.state.hydra.queued = null;
      }
    }
    this.emit();
    return this.state.leadArmed;
  }

  /**
   * Queues a DJS-1000 bank switch while strictly enforcing the BACK -> LEAD safety gate.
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
   * Queues a TB-03 acid pattern switch using the exact same BACK -> LEAD safety gate.
   */
  queueTb03Bank(bankId, options = {}) {
    const bank = this.tb03BankMap.get(bankId);
    if (!bank) return { accepted: false, reason: 'UNKNOWN_TB03_BANK' };

    if (bank.role === 'lead' && this.state.tb03.active.role !== 'lead' && !this.state.leadArmed) {
      this.state.lastSafetyRejectionMs = Date.now();
      this.emit();
      return { accepted: false, reason: 'LEAD_LOCKED' };
    }

    const base = this.state.tb03.queued || this.state.tb03.active;
    const targetEnergy = options.energy || base.energy;
    const commitAt = options.commitAt || this.state.commitPolicy;

    if (
      bank.bankId === this.state.tb03.active.bankId &&
      targetEnergy === this.state.tb03.active.energy &&
      (options.mutationIdx ?? 0) === this.state.tb03.active.mutationIdx
    ) {
      this.state.tb03.queued = null;
      this.emit();
      return { accepted: true, clearedQueue: true };
    }

    this.state.tb03.queued = {
      role: bank.role,
      bankId: bank.bankId,
      energy: ENERGIES.includes(targetEnergy) ? targetEnergy : 'drive',
      commitAt,
      mutationIdx: options.mutationIdx ?? 0
    };
    this.emit();
    return { accepted: true, queued: structuredClone(this.state.tb03.queued) };
  }

  /**
   * Queues a Hydrasynth Deluxe bi-timbral harmonic bank switch with the BACK -> LEAD safety gate.
   */
  queueHydraBank(bankId, options = {}) {
    const bank = this.hydraBankMap.get(bankId);
    if (!bank) return { accepted: false, reason: 'UNKNOWN_HYDRA_BANK' };

    if (bank.role === 'lead' && this.state.hydra.active.role !== 'lead' && !this.state.leadArmed) {
      this.state.lastSafetyRejectionMs = Date.now();
      this.emit();
      return { accepted: false, reason: 'LEAD_LOCKED' };
    }

    const base = this.state.hydra.queued || this.state.hydra.active;
    const targetEnergy = options.energy || base.energy;
    const commitAt = options.commitAt || this.state.commitPolicy;

    if (
      bank.bankId === this.state.hydra.active.bankId &&
      targetEnergy === this.state.hydra.active.energy &&
      (options.mutationIdx ?? 0) === this.state.hydra.active.mutationIdx
    ) {
      this.state.hydra.queued = null;
      this.emit();
      return { accepted: true, clearedQueue: true };
    }

    this.state.hydra.queued = {
      role: bank.role,
      bankId: bank.bankId,
      energy: ENERGIES.includes(targetEnergy) ? targetEnergy : 'drive',
      commitAt,
      mutationIdx: options.mutationIdx ?? 0
    };
    this.emit();
    return { accepted: true, queued: structuredClone(this.state.hydra.queued) };
  }

  /**
   * Queues an energy shift on whichever deck is currently focused (or explicit deck).
   */
  queueEnergy(energy, deck = this.state.viewDeck) {
    if (!ENERGIES.includes(energy)) return { accepted: false, reason: 'INVALID_ENERGY' };
    if (deck === 'tb03') {
      const targetId = this.state.tb03.queued ? this.state.tb03.queued.bankId : this.state.tb03.active.bankId;
      const mut = this.state.tb03.queued ? this.state.tb03.queued.mutationIdx : this.state.tb03.active.mutationIdx;
      return this.queueTb03Bank(targetId, { energy, mutationIdx: mut });
    }
    if (deck === 'hydra') {
      const targetId = this.state.hydra.queued ? this.state.hydra.queued.bankId : this.state.hydra.active.bankId;
      const mut = this.state.hydra.queued ? this.state.hydra.queued.mutationIdx : this.state.hydra.active.mutationIdx;
      return this.queueHydraBank(targetId, { energy, mutationIdx: mut });
    }
    const targetBankId = this.state.queued ? this.state.queued.bankId : this.state.active.bankId;
    const mut = this.state.queued ? this.state.queued.mutationIdx : this.state.active.mutationIdx;
    return this.queueBank(targetBankId, { energy, mutationIdx: mut });
  }

  setCommitPolicy(policy) {
    if (policy !== 'next_phrase' && policy !== 'next_bar') return;
    this.state.commitPolicy = policy;
    if (this.state.queued) this.state.queued.commitAt = policy;
    if (this.state.tb03.queued) this.state.tb03.queued.commitAt = policy;
    if (this.state.hydra.queued) this.state.hydra.queued.commitAt = policy;
    this.emit();
  }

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
   * MUTATE NEXT: Deterministically mutates Buffer B on the active view deck.
   */
  mutateQueued(deck = this.state.viewDeck) {
    if (deck === 'tb03') {
      const ref = this.state.tb03.queued || this.state.tb03.active;
      const sameRole = (this.contract.tb03?.banks || []).filter((b) => b.role === ref.role);
      const idx = sameRole.findIndex((b) => b.bankId === ref.bankId);
      const nextMut = ((ref.mutationIdx || 0) + 1) % 4;
      let nextBank = sameRole[idx >= 0 ? idx : 0];
      if (nextMut % 2 === 0 && sameRole.length > 1) {
        nextBank = sameRole[(idx + 1) % sameRole.length];
      }
      this.state.tb03.queued = {
        role: nextBank.role,
        bankId: nextBank.bankId,
        energy: ref.energy,
        commitAt: this.state.commitPolicy,
        mutationIdx: nextMut === 0 ? 1 : nextMut
      };
      this.emit();
      return structuredClone(this.state.tb03.queued);
    }

    if (deck === 'hydra') {
      const ref = this.state.hydra.queued || this.state.hydra.active;
      const sameRole = (this.contract.hydra?.banks || []).filter((b) => b.role === ref.role);
      const idx = sameRole.findIndex((b) => b.bankId === ref.bankId);
      const nextMut = ((ref.mutationIdx || 0) + 1) % 4;
      let nextBank = sameRole[idx >= 0 ? idx : 0];
      if (nextMut % 2 === 0 && sameRole.length > 1) {
        nextBank = sameRole[(idx + 1) % sameRole.length];
      }
      this.state.hydra.queued = {
        role: nextBank.role,
        bankId: nextBank.bankId,
        energy: ref.energy,
        commitAt: this.state.commitPolicy,
        mutationIdx: nextMut === 0 ? 1 : nextMut
      };
      this.emit();
      return structuredClone(this.state.hydra.queued);
    }

    const ref = this.state.queued || this.state.active;
    const sameRoleBanks = this.contract.banks.filter((b) => b.role === ref.role);
    const idx = sameRoleBanks.findIndex((b) => b.bankId === ref.bankId);
    const nextMutation = ((ref.mutationIdx || 0) + 1) % 4;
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
   * Promotes any pending DJS, TB-03, and/or Hydrasynth Buffer B on a commit boundary.
   */
  promoteQueued() {
    let djsPromoted = false;
    let tbPromoted = false;
    let hydraPromoted = false;
    let sceneChanged = false;
    let djsScene = null;

    const wasAnyLead =
      this.state.active.role === 'lead' ||
      this.state.tb03.active.role === 'lead' ||
      this.state.hydra.active.role === 'lead';

    if (this.state.queued) {
      const prevBank = this.getActiveBank();
      const nextQueued = this.state.queued;
      const nextBank = this.getBank(nextQueued.bankId);
      sceneChanged = prevBank.djsScene !== nextBank.djsScene;
      djsScene = nextBank.djsScene;

      this.state.active = {
        role: nextQueued.role,
        bankId: nextQueued.bankId,
        energy: nextQueued.energy,
        phraseStartBar: nextQueued.phraseStartBar,
        phraseEndBar: nextQueued.phraseEndBar,
        mutationIdx: nextQueued.mutationIdx || 0
      };
      this.state.queued = null;
      djsPromoted = true;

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
    }

    if (this.state.tb03.queued) {
      const nextTbQ = this.state.tb03.queued;
      const nextTbBank = this.getTb03Bank(nextTbQ.bankId);
      this.state.tb03.active = {
        role: nextTbQ.role,
        bankId: nextTbQ.bankId,
        energy: nextTbQ.energy,
        mutationIdx: nextTbQ.mutationIdx || 0
      };
      this.state.tb03.queued = null;
      this.state.tb03.stepMods.fill(null);
      tbPromoted = true;

      const tbPreset = nextTbBank?.macroPreset;
      if (tbPreset) {
        this.state.tb03.homeMacros = {
          rubberScream: tbPreset.rubberScream ?? 0.36,
          tightEcho: tbPreset.tightEcho ?? 0.28,
          cutoff: tbPreset.cutoff ?? 0.38,
          resonance: tbPreset.resonance ?? 0.56
        };
        if (this.state.tb03.macros.mode === 'spring') {
          Object.assign(this.state.tb03.macros, this.state.tb03.homeMacros);
        }
      }
    }

    if (this.state.hydra.queued) {
      const nextHyQ = this.state.hydra.queued;
      const nextHyBank = this.getHydraBank(nextHyQ.bankId);
      this.state.hydra.active = {
        role: nextHyQ.role,
        bankId: nextHyQ.bankId,
        energy: nextHyQ.energy,
        mutationIdx: nextHyQ.mutationIdx || 0
      };
      this.state.hydra.queued = null;
      this.state.hydra.stepMods.fill(null);
      hydraPromoted = true;

      const hyPreset = nextHyBank?.macroPreset;
      if (hyPreset) {
        this.state.hydra.homeMacros = {
          waveScan: hyPreset.waveScan ?? 0.36,
          mutantGrit: hyPreset.mutantGrit ?? 0.28,
          cloudSpace: hyPreset.cloudSpace ?? 0.42,
          phazBite: hyPreset.phazBite ?? 0.30
        };
        if (this.state.hydra.macros.mode === 'spring') {
          Object.assign(this.state.hydra.macros, this.state.hydra.homeMacros);
        }
      }
    }

    const nowAllBack =
      this.state.active.role === 'back' &&
      this.state.tb03.active.role === 'back' &&
      this.state.hydra.active.role === 'back';
    if ((djsPromoted || tbPromoted || hydraPromoted) && wasAnyLead && nowAllBack) {
      this.state.leadArmed = false;
    }

    if (djsPromoted || tbPromoted || hydraPromoted) {
      this.emit();
    }

    return {
      promoted: djsPromoted || tbPromoted || hydraPromoted,
      djsPromoted,
      tbPromoted,
      hydraPromoted,
      sceneChanged,
      djsScene,
      active: structuredClone(this.state.active)
    };
  }

  shouldCommitOnBarBoundary(finishingPhraseBar) {
    const qDjs = this.state.queued;
    const qTb = this.state.tb03.queued;
    const qHy = this.state.hydra.queued;
    if (!qDjs && !qTb && !qHy) return false;
    const commitAt = qDjs?.commitAt || qTb?.commitAt || qHy?.commitAt || this.state.commitPolicy;
    if (commitAt === 'next_bar') return true;
    return finishingPhraseBar >= this.state.active.phraseEndBar;
  }

  toggleStemMute(group) {
    if (!(group in this.state.stemMutes)) return;
    this.state.stemMutes[group] = !this.state.stemMutes[group];
    this.emit();
    return this.state.stemMutes[group];
  }

  setMacro(key, value) {
    if (key in this.state.macros && key !== 'mode') {
      this.state.macros[key] = clamp(value, key === 'swing' ? 0.5 : 0, key === 'swing' ? 0.7 : 1);
      this.emit();
      return;
    }
    if (key in this.state.tb03.macros && key !== 'mode') {
      this.state.tb03.macros[key] = clamp(value, 0, 1);
      this.emit();
      return;
    }
    if (key in this.state.hydra.macros && key !== 'mode') {
      this.state.hydra.macros[key] = clamp(value, 0, 1);
      this.emit();
    }
  }

  setMacroMode(mode, deck = this.state.viewDeck) {
    if (mode !== 'spring' && mode !== 'latch') return;
    if (deck === 'tb03') {
      this.state.tb03.macros.mode = mode;
      if (mode === 'spring') this.releaseSpringMacros('tb03');
      else this.emit();
      return;
    }
    if (deck === 'hydra') {
      this.state.hydra.macros.mode = mode;
      if (mode === 'spring') this.releaseSpringMacros('hydra');
      else this.emit();
      return;
    }
    this.state.macros.mode = mode;
    if (mode === 'spring') this.releaseSpringMacros('djs');
    else this.emit();
  }

  releaseSpringMacros(deck = this.state.viewDeck) {
    if (deck === 'tb03') {
      if (this.state.tb03.macros.mode !== 'spring') return;
      this.state.tb03.macros.cutoff = this.state.tb03.homeMacros.cutoff;
      this.state.tb03.macros.resonance = this.state.tb03.homeMacros.resonance;
      this.emit();
      return;
    }
    if (deck === 'hydra') {
      if (this.state.hydra.macros.mode !== 'spring') return;
      this.state.hydra.macros.waveScan = this.state.hydra.homeMacros.waveScan;
      this.state.hydra.macros.mutantGrit = this.state.hydra.homeMacros.mutantGrit;
      this.emit();
      return;
    }
    if (this.state.macros.mode !== 'spring') return;
    this.state.macros.warp = 0;
    this.state.macros.swing = this.state.homeMacros.swing;
    this.emit();
  }

  resetMacrosToHome(deck = this.state.viewDeck) {
    if (deck === 'tb03') {
      const tbBank = this.getActiveTb03Bank();
      const p = tbBank?.macroPreset;
      this.state.tb03.macros.rubberScream = p?.rubberScream ?? 0.36;
      this.state.tb03.macros.tightEcho = p?.tightEcho ?? 0.28;
      this.state.tb03.macros.cutoff = p?.cutoff ?? 0.38;
      this.state.tb03.macros.resonance = p?.resonance ?? 0.56;
      this.state.tb03.stepMods.fill(null);
      this.emit();
      return;
    }
    if (deck === 'hydra') {
      const hyBank = this.getActiveHydraBank();
      const p = hyBank?.macroPreset;
      this.state.hydra.macros.waveScan = p?.waveScan ?? 0.36;
      this.state.hydra.macros.mutantGrit = p?.mutantGrit ?? 0.28;
      this.state.hydra.macros.cloudSpace = p?.cloudSpace ?? 0.42;
      this.state.hydra.macros.phazBite = p?.phazBite ?? 0.30;
      this.state.hydra.stepMods.fill(null);
      this.emit();
      return;
    }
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

  applyInessaHarmony({ tonicPc, tonicName, mode, voicingPcs, voicingMidi, label }) {
    if (typeof tonicPc === 'number') this.state.harmonicKey.tonicPc = ((tonicPc % 12) + 12) % 12;
    if (tonicName) this.state.harmonicKey.tonicName = tonicName;
    if (mode) this.state.harmonicKey.mode = mode;
    if (Array.isArray(voicingPcs) && voicingPcs.length > 0) {
      this.state.harmonicKey.voicingPcs = voicingPcs.map((n) => ((n % 12) + 12) % 12);
    }
    if (Array.isArray(voicingMidi) && voicingMidi.length > 0) {
      this.state.harmonicKey.voicingMidi = voicingMidi.map((m) => clamp(Math.round(m), 24, 96));
    } else if (Array.isArray(voicingPcs)) {
      this.state.harmonicKey.voicingMidi = null;
    }
    if (label) this.state.chordLabel = label;
    this.emit();
  }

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
      this.state.tension.riserStartBeat = -1;
      this.state.tension.riserEndBeat = -1;
    } else {
      this.state.tension.riserStartBeat = nextBarBeat;
      this.state.tension.riserEndBeat = nextBarBeat + 16;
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
   * Resolves a Roland TB-03 MIDI note (12..108, centered around C2 = 36)
   * from harmonic chord/scale degree + octave offset, locked to Inessa!
   */
  resolveTb03Note(degree = 0, octOffset = 0) {
    const scale = this.state.harmonicKey.mode === 'major' ? MAJOR_DEGREES : MINOR_DEGREES;
    let pitchClass = 0;
    if (this.state.harmonicMode === 'follow_chord') {
      const pcs = this.state.harmonicKey.voicingPcs;
      pitchClass = pcs[degree % pcs.length] ?? this.state.harmonicKey.tonicPc;
    } else if (this.state.harmonicMode === 'tonic') {
      pitchClass = (this.state.harmonicKey.tonicPc + scale[degree % scale.length]) % 12;
    } else {
      pitchClass = MINOR_DEGREES[degree % MINOR_DEGREES.length];
    }
    return clamp(this.tb03BaseNote + pitchClass + octOffset * 12, 24, 84);
  }

  /**
   * Resolves true polyphonic ASM Hydrasynth Deluxe chord/voice MIDI notes (24..96)
   * directly from Inessa's live 4-voice chord state ([Bass, Tenor, Alto, Soprano]).
   */
  resolveHydraVoicingMidi(voices = [0, 1, 2, 3], octOffset = 0) {
    const scale = this.state.harmonicKey.mode === 'major' ? MAJOR_DEGREES : MINOR_DEGREES;
    let baseFour = [];

    if (this.state.harmonicMode === 'follow_chord' && Array.isArray(this.state.harmonicKey.voicingMidi)) {
      baseFour = this.state.harmonicKey.voicingMidi.slice(0, 4);
    } else {
      let pcs;
      if (this.state.harmonicMode === 'follow_chord') {
        pcs = this.state.harmonicKey.voicingPcs;
      } else if (this.state.harmonicMode === 'tonic') {
        pcs = scale.map((d) => (this.state.harmonicKey.tonicPc + d) % 12);
      } else {
        pcs = MINOR_DEGREES;
      }

      // Build open, club-clean ascending 4-voice spread starting around C3 (48) so sub never muddies kick
      let prev = this.hydraBaseNote - 1;
      for (let i = 0; i < 4; i++) {
        const pc = pcs[i % pcs.length] ?? 0;
        let candidate = this.hydraBaseNote + pc;
        while (candidate <= prev) candidate += 12;
        // Open up voice 2/3 slightly if too tight in low-mid register
        if (i === 1 && candidate - baseFour[0] < 3) candidate += 12;
        baseFour.push(candidate);
        prev = candidate;
      }
    }

    const wanted = Array.isArray(voices) && voices.length > 0 ? voices : [0, 1, 2, 3];
    return wanted.map((vIdx) => {
      const base = baseFour[vIdx % baseFour.length] ?? this.hydraBaseNote;
      return clamp(Math.round(base + octOffset * 12), 24, 96);
    });
  }

  /**
   * Computes all DJS-1000 scheduled Note events for a 16th-note step (0..15).
   * Supports multi-bar patterns (barSpan + step.bar), sub-step microOffset (-0.45..+0.45),
   * Groove Gravity Shift (non-kick dynamic drag/push), and gateMs.
   */
  computeStepEvents(stepInBar, phraseBar, absBeat) {
    const t = this.state.tension;
    if (absBeat < t.vacuumActiveUntilBeat) return [];

    const bank = this.getActiveBank();
    const energyBlock = bank.energies?.[this.state.active.energy];
    if (!energyBlock) return [];

    const barSpan = Math.max(1, energyBlock.barSpan || bank.barSpan || 1);
    const localBar = ((phraseBar - 1) % barSpan) + 1;

    const trackById = new Map(bank.tracks.map((tr) => [tr.track, tr]));
    const events = [];
    const mut = this.state.active.mutationIdx || 0;
    const density = this.state.controls.densityScale;
    const ceiling = this.state.controls.velocityCeiling;
    const maxTier = density < 0.42 ? 1 : density < 0.78 ? 2 : 3;
    const gravity = this.state.scoreMod.grooveGravityOffset || 0;

    for (const s of energyBlock.steps) {
      if ((s.tier || 1) > maxTier) continue;
      if (typeof s.bar === 'number' && s.bar !== localBar) continue;
      if (s.barMod && phraseBar % s.barMod !== 0) continue;

      const tr = trackById.get(s.track);
      if (!tr) continue;

      let effectiveStep = s.step;
      if (mut > 0 && tr.group !== 'kick' && s.step % 4 !== 0) {
        const shift = mut === 1 ? 2 : mut === 2 ? -1 : 3;
        effectiveStep = (s.step + shift + 16) % 16;
      }
      if (effectiveStep !== stepInBar) continue;

      const muteGroup = tr.group === 'texture' ? 'tops' : tr.group;
      if (this.state.stemMutes[muteGroup]) continue;

      // Groove Gravity Shift pulls/pushes non-kick percussion while keeping kick bolted at 0.00!
      const rawMicro = (s.microOffset || 0) + (tr.group === 'kick' ? 0 : gravity);

      events.push({
        channel: tr.track - 1,
        track: tr.track,
        group: tr.group,
        note: this.resolveMidiNote(tr, s.pitchOffset || 0),
        velocity: clamp(Math.min(s.vel, ceiling), 1, 127),
        microOffset: clamp(rawMicro, -0.45, 0.45),
        durationMs: s.gateMs || (tr.gateMode ? 110 : 85)
      });
    }

    const fillTrackId = bank.tensionMap?.ghost_fill?.track || 13;
    const fillTrack = trackById.get(fillTrackId);
    if (fillTrack && !this.state.stemMutes.perc && absBeat < t.ghostFillActiveUntilBeat) {
      if (stepInBar % 2 === 1 || stepInBar >= 12) {
        const ramp = 72 + (stepInBar / 15) * 44;
        events.push({
          channel: fillTrack.track - 1,
          track: fillTrack.track,
          group: 'perc',
          note: this.resolveMidiNote(fillTrack, mut > 1 ? 2 : 0),
          velocity: clamp(Math.min(Math.round(ramp), ceiling), 1, 127),
          microOffset: 0,
          durationMs: 65
        });
      }
    }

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
          note,
          velocity: vel,
          microOffset: 0,
          durationMs: 140
        });
      }
    }

    if (t.ratchetHeld) {
      const ratCfg = bank.tensionMap?.ratchet_arc || { track: 13, rampPitch: 6 };
      const ratTr = trackById.get(ratCfg.track || 13);
      if (ratTr && !this.state.stemMutes.perc) {
        const pitchUp = Math.round(t.ratchetIntensity * (ratCfg.rampPitch || 6));
        events.push({
          channel: ratTr.track - 1,
          track: ratTr.track,
          group: 'perc',
          note: this.resolveMidiNote(ratTr, pitchUp),
          velocity: clamp(Math.min(Math.round(86 + t.ratchetIntensity * 38), ceiling), 1, 127),
          microOffset: 0,
          durationMs: 45,
          subRetrigger32: t.ratchetIntensity >= 0.52
        });
      }
    }

    return events;
  }

  /**
   * 1-Sample Stereo Ghost Ping-Pong (AI-Only Move):
   * Alternates CC 10 Pan (L 26 <-> R 102) and CC 21 Sample Start (0 transient <-> 66 woody tail)
   * on foley/perc tracks (Tracks 5 & 11) per 16th step when enabled by a Track Score!
   */
  computeScoreStepCCPackets(stepInBar) {
    if (!this.state.scoreMod.stereoGrainPingPong) return [];
    const odd = stepInBar % 2 === 1;
    const pan = odd ? 102 : 26;
    const startOffset = odd ? 66 : 0;
    return [
      { channel: 4,  track: 5,  cc: 10, value: pan, label: 'Ghost Pan' },
      { channel: 10, track: 11, cc: 10, value: odd ? 26 : 102, label: 'Foley Pan' },
      { channel: 10, track: 11, cc: 21, value: startOffset, label: 'Tail Scrub' }
    ];
  }

  /**
   * Computes the monophonic Roland TB-03 MIDI step event (if any) for stepInBar (0..15).
   * Supports multi-bar patterns (barSpan + step.bar), sub-step microOffset, Accent Vel >= 100, and Slide CC 102.
   */
  computeTb03StepEvent(stepInBar, phraseBar, absBeat, stepDurMs = 117) {
    if (!this.state.tb03.enabled) return null;
    const t = this.state.tension;
    if (absBeat < t.vacuumActiveUntilBeat) return null;

    const mod = this.state.tb03.stepMods[stepInBar];
    if (mod === 'mute') return null;

    const tbBank = this.getActiveTb03Bank();
    if (!tbBank) return null;

    if (t.ratchetHeld && this.state.viewDeck === 'tb03') {
      const oct = t.ratchetIntensity > 0.65 ? 1 : 0;
      return {
        channel: this.tb03Channel,
        note: this.resolveTb03Note(0, oct),
        velocity: 118,
        accent: true,
        slide: false,
        microOffset: 0,
        durationMs: Math.max(35, stepDurMs * 0.55)
      };
    }

    const barSpan = Math.max(1, tbBank.barSpan || 1);
    const localBar = ((phraseBar - 1) % barSpan) + 1;

    const energy = this.state.tb03.active.energy;
    const energyTier = energy === 'light' ? 1 : energy === 'drive' ? 2 : 3;
    const densityTier = this.state.controls.densityScale < 0.4 ? 1 : this.state.controls.densityScale < 0.75 ? 2 : 3;
    const maxTier = Math.min(3, Math.max(energyTier, densityTier));
    const mut = this.state.tb03.active.mutationIdx || 0;

    let matched = null;
    for (const s of tbBank.steps) {
      if ((s.tier || 1) > maxTier) continue;
      if (typeof s.bar === 'number' && s.bar !== localBar) continue;
      let effStep = s.step;
      if (mut > 0 && s.step % 4 !== 0) {
        const shift = mut === 1 ? 1 : mut === 2 ? -1 : 2;
        effStep = (s.step + shift + 16) % 16;
      }
      if (effStep === stepInBar) {
        matched = s;
        break;
      }
    }

    if (!matched && (mod === 'accent' || mod === 'slide')) {
      matched = { step: stepInBar, degree: 0, oct: 0, accent: true, slide: mod === 'slide', microOffset: 0 };
    }
    if (!matched) return null;

    const accent =
      mod === 'accent' || mod === 'slide' ? true : Boolean(matched.accent || (energy === 'peak' && stepInBar % 4 === 2));
    const slide = mod === 'slide' ? true : Boolean(matched.slide);
    let oct = matched.oct || 0;
    if (mut === 3 && stepInBar % 6 === 0) oct = clamp(oct + 1, -1, 1);

    if (t.riserEndBeat > t.riserStartBeat && absBeat >= t.riserStartBeat + 8 && absBeat < t.riserEndBeat) {
      oct = clamp(oct + 1, -1, 1);
    }

    return {
      channel: this.tb03Channel,
      note: this.resolveTb03Note(matched.degree || 0, oct),
      velocity: accent ? 116 : 72,
      accent,
      slide,
      microOffset: clamp(matched.microOffset || 0, -0.45, 0.45),
      durationMs: slide ? stepDurMs + 22 : matched.gateMs || Math.max(40, stepDurMs * 0.62)
    };
  }

  /**
   * Computes ASM Hydrasynth Deluxe Bi-Timbral Step Events (LOWER Ch 3 + UPPER Ch 4)
   * including true 4-voice Inessa chords, polyrhythmic Mutant FM arps, and per-note 0xA0 Polyphonic Aftertouch!
   */
  computeHydraStepEvents(stepInBar, phraseBar, absBeat, stepDurMs = 118) {
    if (!this.state.hydra.enabled) return [];
    const t = this.state.tension;
    if (absBeat < t.vacuumActiveUntilBeat) return [];

    const mod = this.state.hydra.stepMods[stepInBar];
    if (mod === 'mute') return [];

    const hyBank = this.getActiveHydraBank();
    if (!hyBank) return [];

    const handsFreeUpper = this.state.hydra.upperHandsFree || Boolean(hyBank.upperHandsFree);

    if (t.ratchetHeld && this.state.viewDeck === 'hydra') {
      const pressure = Math.round(78 + t.ratchetIntensity * 49);
      return [
        {
          kind: 'poly_at',
          part: 'lower',
          channel: this.hydraLowerCh,
          notes: this.resolveHydraVoicingMidi([2, 3], 0),
          pressure,
          microOffset: 0,
          durationMs: Math.max(40, stepDurMs * 0.72)
        }
      ];
    }

    const barSpan = Math.max(1, hyBank.barSpan || 1);
    const localBar = ((phraseBar - 1) % barSpan) + 1;
    const energy = this.state.hydra.active.energy;
    const energyTier = energy === 'light' ? 1 : energy === 'drive' ? 2 : 3;
    const densityTier = this.state.controls.densityScale < 0.4 ? 1 : this.state.controls.densityScale < 0.75 ? 2 : 3;
    const maxTier = Math.min(3, Math.max(energyTier, densityTier));
    const mut = this.state.hydra.active.mutationIdx || 0;
    const ceiling = this.state.controls.velocityCeiling;

    const events = [];
    for (const s of hyBank.steps || []) {
      if ((s.tier || 1) > maxTier) continue;
      if (typeof s.bar === 'number' && s.bar !== localBar) continue;
      const part = s.part === 'upper' ? 'upper' : 'lower';
      if (part === 'upper' && (handsFreeUpper || energy === 'light')) continue;

      let effStep = s.step;
      if (mut > 0 && s.mode !== 'chord' && s.step % 4 !== 0) {
        const shift = mut === 1 ? 1 : mut === 2 ? -1 : 2;
        effStep = (s.step + shift + 16) % 16;
      }
      if (effStep !== stepInBar) continue;

      const ch = part === 'upper' ? this.hydraUpperCh : this.hydraLowerCh;
      const notes = this.resolveHydraVoicingMidi(s.voices || [0, 1, 2, 3], s.oct || 0);

      if (s.mode === 'poly_at') {
        const boost = energy === 'peak' ? 14 : energy === 'heavy' ? 6 : 0;
        events.push({
          kind: 'poly_at',
          part,
          channel: ch,
          notes,
          pressure: clamp((s.pressure || 96) + boost, 1, 127),
          microOffset: clamp(s.microOffset || 0, -0.45, 0.45),
          durationMs: s.gateMs || Math.max(45, stepDurMs * 0.78)
        });
      } else {
        events.push({
          kind: s.mode || 'chord',
          part,
          channel: ch,
          notes,
          velocity: clamp(Math.min(s.vel || 88, ceiling), 1, 127),
          microOffset: clamp(s.microOffset || 0, -0.45, 0.45),
          durationMs: s.gateMs || Math.max(50, (s.gateSteps || 1.4) * stepDurMs)
        });
      }
    }

    if (mod === 'poly_at') {
      events.push({
        kind: 'poly_at',
        part: 'lower',
        channel: this.hydraLowerCh,
        notes: this.resolveHydraVoicingMidi([2, 3], 0),
        pressure: 120,
        microOffset: 0,
        durationMs: Math.max(45, stepDurMs * 0.8)
      });
    } else if (mod === 'stab') {
      events.push({
        kind: 'chord',
        part: 'lower',
        channel: this.hydraLowerCh,
        notes: this.resolveHydraVoicingMidi([0, 1, 2, 3], 0),
        velocity: clamp(Math.min(96, ceiling), 1, 127),
        microOffset: 0,
        durationMs: Math.max(60, stepDurMs * 1.25)
      });
    }

    return events;
  }

  /**
   * Computes 16-channel DJS-1000 polyphonic CC packets.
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
        if (norm <= 0.5) return Math.round(bind.min + (norm / 0.5) * (bind.neutral - bind.min));
        return Math.round(bind.neutral + ((norm - 0.5) / 0.5) * (bind.max - bind.neutral));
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

    const ratTrackId = bank.tensionMap?.ratchet_arc?.track || 13;
    const ratActive = this.state.tension.ratchetHeld && this.state.tension.ratchetIntensity >= 0.52;
    packets.push({ channel: ratTrackId - 1, track: ratTrackId, cc: 55, value: ratActive ? 2 : 1, label: 'Retrig Count' });
    packets.push({ channel: ratTrackId - 1, track: ratTrackId, cc: 56, value: ratActive ? 96 : 64, label: 'Retrig Speed' });

    return packets;
  }

  /**
   * Computes Roland TB-03 continuous MIDI CC packets (Cutoff CC 74, Reso CC 71,
   * Env Mod CC 12, Accent CC 16, Overdrive CC 17, Decay CC 75, Delay CC 18/19).
   */
  computeTb03MacroCCPackets() {
    const m = this.state.tb03.macros;
    const ch = this.tb03Channel;
    const binds = this.contract.tb03?.macroBindings || {};

    const coupleDelta = this.state.tb03.coupledToDjs ? (this.state.macros.darkBite - 0.5) * 0.75 : 0;
    const effCutoff = clamp(m.cutoff + coupleDelta, 0, 1);
    const effScream = clamp(m.rubberScream + Math.max(0, coupleDelta), 0, 1);

    const packets = [
      { channel: ch, cc: 74, value: Math.round(effCutoff * 127), label: '303 Cutoff' },
      { channel: ch, cc: 71, value: Math.round(clamp(m.resonance, 0, 1) * 127), label: '303 Reso' }
    ];

    for (const b of binds.rubberScream || []) {
      packets.push({
        channel: ch,
        cc: b.cc,
        value: clamp(Math.round(b.min + effScream * (b.max - b.min)), 0, 127),
        label: b.label
      });
    }
    for (const b of binds.tightEcho || []) {
      packets.push({
        channel: ch,
        cc: b.cc,
        value: clamp(Math.round(b.min + clamp(m.tightEcho, 0, 1) * (b.max - b.min)), 0, 127),
        label: b.label
      });
    }
    return packets;
  }

  /**
   * Computes ASM Hydrasynth Deluxe Macro 1-8 (CC 16-23) packets across LOWER (Ch 3)
   * and (unless Hands-Free Upper is active) UPPER (Ch 4).
   * When COUPLE is ON, DJS DARK <-> BITE sweeps Hydrasynth WaveScan + Mutant FM together!
   */
  computeHydraMacroCCPackets() {
    const m = this.state.hydra.macros;
    const binds = this.contract.hydra?.macroBindings || {};
    const hyBank = this.getActiveHydraBank();
    const handsFreeUpper = this.state.hydra.upperHandsFree || Boolean(hyBank?.upperHandsFree);
    const channels = handsFreeUpper ? [this.hydraLowerCh] : [this.hydraLowerCh, this.hydraUpperCh];

    const coupleDelta = this.state.tb03.coupledToDjs ? (this.state.macros.darkBite - 0.5) * 0.7 : 0;
    const eff = {
      waveScan: clamp(m.waveScan + coupleDelta, 0, 1),
      mutantGrit: clamp(m.mutantGrit + Math.max(0, coupleDelta), 0, 1),
      cloudSpace: clamp(m.cloudSpace, 0, 1),
      phazBite: clamp(m.phazBite + Math.max(0, coupleDelta * 0.8), 0, 1)
    };

    const packets = [];
    for (const axis of ['waveScan', 'mutantGrit', 'cloudSpace', 'phazBite']) {
      for (const b of binds[axis] || []) {
        const val = clamp(Math.round(b.min + eff[axis] * (b.max - b.min)), 0, 127);
        for (const ch of channels) {
          packets.push({
            channel: ch,
            cc: b.cc,
            value: val,
            label: b.label
          });
        }
      }
    }
    return packets;
  }
}

