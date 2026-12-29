/**
 * Lightweight Zero-Sample iPad Audition Synthesizer (WebAudio API)
 * Lets you hear BACK vs LEAD kits, 1-16 bar phrase cuts, tension triggers, Inessa harmonic voice-leading,
 * and all 4 polyphonic DSP macros (POCKET<->AIR, DARK<->BITE, WARP) away from the booth on iPad Safari.
 * Can be muted in 1 tap at the booth so 100% pure MIDI drives the DJS-1000.
 */

function midiToHz(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export class AuditionSynth {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.unlocked = false;
    this.noiseBuffer = null;
    this.masterGain = null;
    this.filterBus = null;
    this.driveNode = null;
    this.macros = { pocketAir: 0.48, darkBite: 0.50, warp: 0.18 };
  }

  ensureContext() {
    if (!this.enabled || typeof window === 'undefined') return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;

    if (!this.ctx) {
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.78;

      this.filterBus = this.ctx.createBiquadFilter();
      this.filterBus.type = 'lowpass';
      this.filterBus.frequency.value = 11000;
      this.filterBus.Q.value = 1.2;

      this.driveNode = this.ctx.createWaveShaper();
      this.driveNode.curve = this.makeDriveCurve(15);

      this.filterBus.connect(this.driveNode);
      this.driveNode.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);

      // 1.5s white noise buffer for hats, shakers, snares, and risers
      const len = Math.floor(this.ctx.sampleRate * 1.5);
      this.noiseBuffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = this.noiseBuffer.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      this.applyMacros(this.macros);
    }

    if (this.ctx.state === 'suspended') {
      this.ctx.resume().then(() => {
        this.unlocked = true;
      }).catch(() => {});
    } else {
      this.unlocked = true;
    }
    return this.ctx;
  }

  unlockFromGesture() {
    const ctx = this.ensureContext();
    if (!ctx) return false;
    // Play a silent 1-frame buffer to satisfy iPadOS Safari WebKit audio unlock policy
    try {
      const src = ctx.createBufferSource();
      src.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
      src.connect(ctx.destination);
      src.start(0);
      this.unlocked = true;
    } catch {}
    return this.unlocked;
  }

  setEnabled(on) {
    this.enabled = Boolean(on);
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.enabled ? 0.78 : 0.0, this.ctx.currentTime, 0.015);
    }
  }

  makeDriveCurve(amount) {
    const k = Math.max(1, amount);
    const n = 256;
    const curve = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / n - 1;
      curve[i] = ((3 + k) * x * 20 * (Math.PI / 180)) / (Math.PI + k * Math.abs(x));
    }
    return curve;
  }

  applyMacros(macros) {
    this.macros = { ...this.macros, ...macros };
    if (!this.ctx || !this.filterBus || !this.driveNode) return;
    const now = this.ctx.currentTime;
    const db = this.macros.darkBite ?? 0.5;
    if (db < 0.48) {
      // DARK: Low-pass sweep down to 420 Hz
      const norm = db / 0.48;
      this.filterBus.type = 'lowpass';
      this.filterBus.frequency.setTargetAtTime(380 + Math.pow(norm, 2.1) * 13500, now, 0.02);
      this.filterBus.Q.setTargetAtTime(1.4 + (1 - norm) * 4.0, now, 0.02);
      this.driveNode.curve = this.makeDriveCurve(8);
    } else if (db > 0.54) {
      // BITE: High-pass + grit/drive boost
      const norm = (db - 0.54) / 0.46;
      this.filterBus.type = 'highpass';
      this.filterBus.frequency.setTargetAtTime(30 + Math.pow(norm, 1.8) * 1150, now, 0.02);
      this.filterBus.Q.setTargetAtTime(1.2 + norm * 3.5, now, 0.02);
      this.driveNode.curve = this.makeDriveCurve(14 + norm * 75);
    } else {
      this.filterBus.type = 'lowpass';
      this.filterBus.frequency.setTargetAtTime(16500, now, 0.02);
      this.filterBus.Q.setTargetAtTime(0.8, now, 0.02);
      this.driveNode.curve = this.makeDriveCurve(12);
    }
  }

  triggerVoice({ synth = 'rim', note = 48, velocity = 96, targetPerfMs }) {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    const perfNow = performance.now();
    const delaySec = Math.max(0, ((targetPerfMs ?? perfNow) - perfNow) / 1000);
    const t0 = ctx.currentTime + delaySec;
    const gainNorm = Math.pow(Math.max(1, Math.min(127, velocity)) / 127, 1.35);

    // POCKET <-> AIR stretches non-kick decay from tight 0.45x to airy 2.3x
    const airScale = 0.45 + (this.macros.pocketAir ?? 0.48) * 1.85;
    const warp = this.macros.warp ?? 0;
    // Root Note 48 = C3 (130.81 Hz); scale voices relative to Note 48
    const pitchRatio = Math.pow(2, (note - 48) / 12);

    if (synth === 'kick') {
      // Kick bypasses the non-kick filterBus so LEAD kick stays massive!
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(148 * pitchRatio, t0);
      osc.frequency.exponentialRampToValueAtTime(44 * pitchRatio, t0 + 0.055);
      osc.frequency.exponentialRampToValueAtTime(34, t0 + 0.24);
      g.gain.setValueAtTime(gainNorm * 0.95, t0);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.26);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t0);
      osc.stop(t0 + 0.28);
      return;
    }

    if (synth === 'sub') {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      const hz = midiToHz(note - 12); // C2 sub octave
      osc.frequency.setValueAtTime(hz, t0);
      g.gain.setValueAtTime(0.001, t0);
      g.gain.linearRampToValueAtTime(gainNorm * 0.58, t0 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.19);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t0);
      osc.stop(t0 + 0.21);
      return;
    }

    if (synth === 'chat' || synth === 'ohat' || synth === 'shaker') {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = synth === 'shaker' ? 'bandpass' : 'highpass';
      bp.frequency.setValueAtTime((synth === 'shaker' ? 5800 : 7600) * pitchRatio, t0);
      bp.Q.value = synth === 'shaker' ? 2.4 : 1.1;

      const g = ctx.createGain();
      const baseDecay = synth === 'ohat' ? 0.16 : synth === 'shaker' ? 0.065 : 0.038;
      const decay = Math.min(0.45, baseDecay * airScale);
      g.gain.setValueAtTime(gainNorm * (synth === 'ohat' ? 0.36 : 0.28), t0);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + decay);

      src.connect(bp);
      bp.connect(g);
      g.connect(this.filterBus);
      src.start(t0, warp * 0.4);
      src.stop(t0 + decay + 0.02);
      return;
    }

    if (synth === 'snare' || synth === 'rim') {
      const osc = ctx.createOscillator();
      const gOsc = ctx.createGain();
      osc.type = 'triangle';
      const baseHz = (synth === 'rim' ? 420 : 210) * pitchRatio;
      osc.frequency.setValueAtTime(baseHz, t0);
      osc.frequency.exponentialRampToValueAtTime(baseHz * 0.52, t0 + 0.045);
      gOsc.gain.setValueAtTime(gainNorm * 0.45, t0);
      gOsc.gain.exponentialRampToValueAtTime(0.001, t0 + 0.065 * airScale);
      osc.connect(gOsc);
      gOsc.connect(this.filterBus);
      osc.start(t0);
      osc.stop(t0 + 0.09 * airScale + 0.02);

      if (synth === 'snare') {
        const noise = ctx.createBufferSource();
        noise.buffer = this.noiseBuffer;
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = 1800;
        const gN = ctx.createGain();
        const snrDecay = Math.min(0.38, 0.11 * airScale);
        gN.gain.setValueAtTime(gainNorm * 0.42, t0);
        gN.gain.exponentialRampToValueAtTime(0.001, t0 + snrDecay);
        noise.connect(hp);
        hp.connect(gN);
        gN.connect(this.filterBus);
        noise.start(t0);
        noise.stop(t0 + snrDecay + 0.02);
      }
      return;
    }

    if (synth === 'conga' || synth === 'tom' || synth === 'wood') {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = synth === 'wood' ? 'sine' : 'triangle';
      const startHz = (synth === 'wood' ? 680 : synth === 'conga' ? 255 : 145) * pitchRatio * (1 + warp * 0.25);
      osc.frequency.setValueAtTime(startHz, t0);
      osc.frequency.exponentialRampToValueAtTime(startHz * 0.64, t0 + 0.09);
      const decay = Math.min(0.35, (synth === 'wood' ? 0.055 : 0.13) * airScale);
      g.gain.setValueAtTime(gainNorm * 0.52, t0);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + decay);
      osc.connect(g);
      g.connect(this.filterBus);
      osc.start(t0);
      osc.stop(t0 + decay + 0.02);
      return;
    }

    if (synth === 'stab' || synth === 'pluck') {
      // Minor dub/warehouse triad stab or harmonic pluck following Inessa note!
      const intervals = synth === 'stab' ? [0, 3, 7] : [0, 12];
      const decay = Math.min(0.55, (synth === 'stab' ? 0.22 : 0.14) * airScale);
      for (const semi of intervals) {
        const osc = ctx.createOscillator();
        osc.type = synth === 'stab' ? 'sawtooth' : 'triangle';
        osc.frequency.setValueAtTime(midiToHz(note + 12 + semi) * (1 + warp * 0.015), t0);
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(2600 + warp * 2400, t0);
        lp.frequency.exponentialRampToValueAtTime(420, t0 + decay);
        const g = ctx.createGain();
        g.gain.setValueAtTime((gainNorm * 0.22) / intervals.length, t0);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + decay);
        osc.connect(lp);
        lp.connect(g);
        g.connect(this.filterBus);
        osc.start(t0);
        osc.stop(t0 + decay + 0.03);
      }
      return;
    }

    // 'grain' or 'riser'
    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime((synth === 'riser' ? 1400 : 1900) * pitchRatio * (1 + warp * 0.9), t0);
    bp.Q.value = synth === 'riser' ? 4.5 : 6.0;
    const g = ctx.createGain();
    const decay = synth === 'riser' ? 0.16 : Math.max(0.025, (0.09 - warp * 0.055) * airScale);
    g.gain.setValueAtTime(gainNorm * 0.34, t0);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + decay);
    noise.connect(bp);
    bp.connect(g);
    g.connect(this.filterBus);
    noise.start(t0, warp * 0.7);
    noise.stop(t0 + decay + 0.02);
  }

  silenceNow() {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setValueAtTime(0, now);
    if (this.enabled) {
      this.masterGain.gain.setTargetAtTime(0.78, now + 0.06, 0.02);
    }
  }
}
