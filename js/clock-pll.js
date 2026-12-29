/**
 * Passive Pro DJ Link WebSocket Slave (ws://localhost:8090) + Lookahead PLL Clock
 * - Passively tracks CDJ-3000 Master BPM, Bar, and Beat phase when ~/cdj-monitor is present
 * - Automatically falls back to rock-solid internal SIM CLOCK for iPad / away-from-desk prep
 * - Schedules 16th-note steps (with swing) and 35ms Pre-Commit Scene switches ahead of audio/MIDI
 */

export class ProlinkPllClock {
  constructor({
    wsUrl = 'ws://localhost:8090',
    bpm = 128.0,
    phaseOffsetMs = -4,
    scenePreCommitMs = 35,
    onStep,
    onPreCommitScene,
    onBarBoundary,
    onTelemetry
  }) {
    this.wsUrl = wsUrl;
    this.bpm = bpm;
    this.phaseOffsetMs = phaseOffsetMs;
    this.scenePreCommitMs = scenePreCommitMs;
    this.swing = 0.54; // 0.50 = straight 16ths, up to 0.68 MPC swing

    this.onStep = onStep || (() => {});
    this.onPreCommitScene = onPreCommitScene || (() => {});
    this.onBarBoundary = onBarBoundary || (() => {});
    this.onTelemetry = onTelemetry || (() => {});

    this.ws = null;
    this.linkConnected = false;
    this.lastLinkPacketMs = 0;

    this.playing = true;
    this.phraseStartBar = 1;
    this.phraseEndBar = 16;
    this.phraseBar = 1;      // 1..16
    this.stepInBar = 0;      // 0..15
    this.absStep = 0;

    this.nextStepPerfMs = 0;
    this.preCommitFiredForBar = -1;
    this.timerId = null;
    this.reconnectTimer = null;
  }

  start() {
    if (this.timerId !== null) return;
    this.nextStepPerfMs = performance.now() + 40;
    this.timerId = setInterval(() => this.schedulerTick(), 12);
    this.connectWebSocket();
  }

  stop() {
    if (this.timerId !== null) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try { this.ws.close(); } catch {}
      this.ws = null;
    }
  }

  setPlaying(playing) {
    this.playing = Boolean(playing);
    if (this.playing) {
      this.nextStepPerfMs = performance.now() + 25;
    }
    this.emitTelemetry();
  }

  resyncToBarOne() {
    this.phraseBar = this.phraseStartBar;
    this.stepInBar = 0;
    this.nextStepPerfMs = performance.now() + 20;
    this.preCommitFiredForBar = -1;
    this.emitTelemetry();
  }

  setBpm(bpm) {
    this.bpm = Math.max(60, Math.min(200, Number(bpm) || 128));
    this.emitTelemetry();
  }

  setPhaseOffsetMs(offsetMs) {
    this.phaseOffsetMs = Math.max(-40, Math.min(40, Math.round(offsetMs)));
    this.emitTelemetry();
  }

  setPhraseWindow(startBar, endBar) {
    this.phraseStartBar = Math.max(1, Math.min(16, startBar));
    this.phraseEndBar = Math.max(this.phraseStartBar, Math.min(16, endBar));
    if (this.phraseBar < this.phraseStartBar || this.phraseBar > this.phraseEndBar) {
      this.phraseBar = this.phraseStartBar;
    }
    this.emitTelemetry();
  }

  setSwing(swing) {
    this.swing = Math.max(0.5, Math.min(0.7, swing));
  }

  connectWebSocket() {
    if (typeof WebSocket === 'undefined' || typeof location === 'undefined') return;
    // Skip mixed-content localhost probe when hosted on HTTPS GitHub Pages unless user overrides
    const isHttpsRemote = location.protocol === 'https:' && /^ws:\/\/(localhost|127\.0\.0\.1)/i.test(this.wsUrl);
    if (isHttpsRemote) {
      this.linkConnected = false;
      this.emitTelemetry();
      return;
    }

    try {
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      ws.onopen = () => {
        this.linkConnected = true;
        this.emitTelemetry();
      };
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          this.ingestProlinkPacket(msg);
        } catch {}
      };
      ws.onerror = () => {};
      ws.onclose = () => {
        this.linkConnected = false;
        this.emitTelemetry();
        this.reconnectTimer = setTimeout(() => this.connectWebSocket(), 4000);
      };
    } catch {
      this.linkConnected = false;
    }
  }

  /**
   * Accepts both ~/cdj-monitor packets ({ bpm, bar, beat, nextBeatMs })
   * and prolink-stage telemetry snapshots ({ masterBpm, devices }).
   */
  ingestProlinkPacket(pkt) {
    const now = performance.now();
    this.lastLinkPacketMs = now;
    this.linkConnected = true;

    const liveBpm = Number(pkt.effectiveBpm ?? pkt.bpm ?? pkt.masterBpm);
    if (Number.isFinite(liveBpm) && liveBpm >= 50 && liveBpm <= 210) {
      this.bpm = Number(liveBpm.toFixed(2));
    }

    // Align beat phase smoothly if packet announces a downbeat or nextBeatMs
    const beatInBar = Number(pkt.beatInMeasure ?? pkt.beat); // 1..4
    if (beatInBar >= 1 && beatInBar <= 4 && typeof pkt.nextBeatMs === 'number') {
      const beatMs = 60000 / this.bpm;
      const elapsedInBeat = Math.max(0, beatMs - pkt.nextBeatMs);
      const stepDur = beatMs / 4;
      const approxStep = Math.min(15, (beatInBar - 1) * 4 + Math.floor(elapsedInBeat / stepDur));
      // Snap only if drift > 1 step to keep lookahead rock-steady
      if (Math.abs(approxStep - this.stepInBar) > 1 && approxStep % 4 === 0) {
        this.stepInBar = approxStep;
      }
    }
    this.emitTelemetry();
  }

  stepDurationMs(stepIndex) {
    const base16Ms = 60000 / this.bpm / 4;
    const swingRatio = (this.swing - 0.5) * 2; // 0.0 .. 0.4
    // Even 16th steps lengthen slightly; odd 16th offbeats shorten so pairs always sum to exact 1/8th!
    return stepIndex % 2 === 0
      ? base16Ms * (1 + swingRatio * 0.45)
      : base16Ms * (1 - swingRatio * 0.45);
  }

  schedulerTick() {
    if (!this.playing) return;
    const now = performance.now();
    const lookaheadMs = 34;

    while (this.nextStepPerfMs <= now + lookaheadMs) {
      const scheduledTime = Math.max(now, this.nextStepPerfMs + this.phaseOffsetMs);

      // If we are on step 15 (last 16th of the bar), pre-fire CC 0 Scene switch 35ms before next bar's Beat 1!
      if (this.stepInBar === 15 && this.preCommitFiredForBar !== this.absStep) {
        this.preCommitFiredForBar = this.absStep;
        const nextBarDownbeatMs = scheduledTime + this.stepDurationMs(15);
        const preCommitMs = Math.max(now, nextBarDownbeatMs - this.scenePreCommitMs);
        this.onPreCommitScene({
          finishingPhraseBar: this.phraseBar,
          preCommitPerfMs: preCommitMs,
          downbeatPerfMs: nextBarDownbeatMs
        });
      }

      // On Beat 1 Step 0 of a bar (after the initial launch step), notify bar boundary promotion
      if (this.stepInBar === 0 && this.absStep > 0) {
        this.onBarBoundary({
          enteringPhraseBar: this.phraseBar,
          downbeatPerfMs: scheduledTime
        });
      }

      const absBeat = this.absStep / 4;
      this.onStep({
        stepInBar: this.stepInBar,
        beatInBar: Math.floor(this.stepInBar / 4) + 1,
        phraseBar: this.phraseBar,
        absBeat,
        targetPerfMs: scheduledTime,
        stepDurMs: this.stepDurationMs(this.stepInBar)
      });

      // Advance cursor
      this.nextStepPerfMs += this.stepDurationMs(this.stepInBar);
      this.absStep += 1;
      this.stepInBar += 1;
      if (this.stepInBar >= 16) {
        this.stepInBar = 0;
        if (this.phraseBar >= this.phraseEndBar || this.phraseBar < this.phraseStartBar) {
          this.phraseBar = this.phraseStartBar;
        } else {
          this.phraseBar += 1;
        }
      }

      this.emitTelemetry();
    }
  }

  emitTelemetry() {
    this.onTelemetry({
      bpm: this.bpm,
      playing: this.playing,
      linkConnected: this.linkConnected,
      phaseOffsetMs: this.phaseOffsetMs,
      phraseBar: this.phraseBar,
      phraseStartBar: this.phraseStartBar,
      phraseEndBar: this.phraseEndBar,
      beatInBar: Math.floor(this.stepInBar / 4) + 1,
      stepInBar: this.stepInBar,
      absBeat: this.absStep / 4
    });
  }
}
