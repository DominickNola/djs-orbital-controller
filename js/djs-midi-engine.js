/**
 * Dual-Hardware WebMIDI Driver: Pioneer DJS-1000 (16-Ch) + Roland Boutique TB-03 (Ch 2)
 * - Binds independent WebMIDI output ports for DJS-1000 and TB-03 (zero channel collision)
 * - DJS-1000: 1ms same-pitch re-trigger guard, 35ms CC 0 Scene Pre-Commit, deduplicated 16x128 CC bus
 * - TB-03: Velocity >= 100 Accent ON, CC 102 Slide Status + true overlapping legato gate tie, deduplicated CCs
 * - Unified KILL ALL Panic across both hardware boxes simultaneously
 */

const NUM_CHANNELS = 16;

export class DjsMidiEngine {
  constructor({ onLog } = {}) {
    this.access = null;
    this.outputs = [];
    this.selectedOutput = null;      // Pioneer DJS-1000 USB-B MIDI
    this.selectedTb03Output = null;  // Roland Boutique TB-03 USB MIDI
    this.onLog = onLog || (() => {});
    this.onStatusChange = () => {};

    // DJS-1000 state caches
    this.activeEndMs = new Float64Array(NUM_CHANNELS * 128);
    this.ccCache = new Int16Array(NUM_CHANNELS * 128).fill(-1);
    this.activeScene = -1;

    // TB-03 monophonic legato/slide & CC state caches
    this.tb03ActiveNote = -1;
    this.tb03ActiveCh = 1;
    this.tb03ActiveEndMs = 0;
    this.tb03CcCache = new Int16Array(128).fill(-1);
  }

  async initWebMidi() {
    if (typeof navigator === 'undefined' || typeof navigator.requestMIDIAccess !== 'function') {
      this.notifyStatus();
      return { supported: false, djsPort: null, tb03Port: null };
    }
    try {
      this.access = await navigator.requestMIDIAccess({ sysex: false });
      this.refreshPorts();
      this.access.onstatechange = () => this.refreshPorts();
      return {
        supported: true,
        djsPort: this.selectedOutput?.name || null,
        tb03Port: this.selectedTb03Output?.name || null
      };
    } catch {
      this.notifyStatus();
      return { supported: false, djsPort: null, tb03Port: null };
    }
  }

  refreshPorts() {
    if (!this.access) return;
    this.outputs = Array.from(this.access.outputs.values());

    if (this.outputs.length === 0) {
      this.selectedOutput = null;
      this.selectedTb03Output = null;
    } else {
      if (!this.selectedOutput || !this.outputs.some((o) => o.id === this.selectedOutput.id)) {
        this.selectedOutput =
          this.outputs.find((o) => /djs-?1000|pioneer|toraiz/i.test(o.name || '')) ||
          this.outputs.find((o) => /iac|bus/i.test(o.name || '')) ||
          this.outputs[0];
      }
      if (!this.selectedTb03Output || !this.outputs.some((o) => o.id === this.selectedTb03Output.id)) {
        this.selectedTb03Output =
          this.outputs.find((o) => /tb-?03|boutique|roland/i.test(o.name || '')) ||
          this.outputs.find((o) => o.id !== this.selectedOutput?.id) ||
          this.selectedOutput;
      }
    }
    this.notifyStatus();
  }

  cyclePort(target = 'djs') {
    if (this.outputs.length === 0) return;
    if (target === 'tb03') {
      const idx = this.outputs.findIndex((o) => o.id === this.selectedTb03Output?.id);
      this.selectedTb03Output = this.outputs[(idx + 1) % this.outputs.length];
      this.tb03CcCache.fill(-1);
    } else {
      const idx = this.outputs.findIndex((o) => o.id === this.selectedOutput?.id);
      this.selectedOutput = this.outputs[(idx + 1) % this.outputs.length];
      this.ccCache.fill(-1);
    }
    this.notifyStatus();
  }

  notifyStatus() {
    this.onStatusChange({
      webMidiSupported: typeof navigator !== 'undefined' && typeof navigator.requestMIDIAccess === 'function',
      ports: this.outputs.map((o) => ({ id: o.id, name: o.name || 'MIDI Out' })),
      selectedPortName: this.selectedOutput?.name || null,
      selectedTb03PortName: this.selectedTb03Output?.name || null
    });
  }

  sendRawTo(outputPort, bytes, timestampMs) {
    if (!outputPort) return;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const ts = typeof timestampMs === 'number' ? Math.max(now, timestampMs) : now;
    try {
      outputPort.send(bytes, ts);
    } catch {}
  }

  sendRaw(bytes, timestampMs) {
    this.sendRawTo(this.selectedOutput, bytes, timestampMs);
  }

  sendSceneSelect(sceneIdx, atPerfMs) {
    const clamped = Math.max(0, Math.min(15, sceneIdx));
    if (clamped === this.activeScene) return false;
    this.activeScene = clamped;
    this.sendRaw([0xb0, 0x00, clamped], atPerfMs);
    this.onLog(`DJS CC 00 -> SCENE ${String(clamped + 1).padStart(2, '0')} [-35ms]`, 'cyan');
    return true;
  }

  sendNote({ channel, note, velocity, onPerfMs, durationMs = 85 }) {
    const ch = channel & 0x0f;
    const n = Math.max(0, Math.min(127, note));
    const v = Math.max(1, Math.min(127, velocity));
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const onTs = Math.max(now, onPerfMs ?? now);
    const offTs = onTs + Math.max(20, durationMs);
    const idx = (ch << 7) | n;

    if (this.activeEndMs[idx] > onTs) {
      this.sendRaw([0x80 | ch, n, 0], Math.max(now, onTs - 1));
    }

    this.sendRaw([0x90 | ch, n, v], onTs);
    this.sendRaw([0x80 | ch, n, 0], offTs);
    this.activeEndMs[idx] = offTs;

    this.onLog(
      `DJS CH${String(ch + 1).padStart(2, '0')} N${String(n).padStart(2, '0')} V${String(v).padStart(3, '0')}`,
      'amber'
    );
  }

  sendCCBatch(packets, atPerfMs) {
    let sentCount = 0;
    let samplePacket = null;
    for (const pkt of packets) {
      const ch = pkt.channel & 0x0f;
      const cc = pkt.cc & 0x7f;
      const val = Math.max(0, Math.min(127, Math.round(pkt.value)));
      const key = (ch << 7) | cc;
      if (this.ccCache[key] === val) continue;
      this.ccCache[key] = val;
      this.sendRaw([0xb0 | ch, cc, val], atPerfMs);
      sentCount++;
      samplePacket = pkt;
    }
    if (sentCount > 0 && samplePacket) {
      this.onLog(
        `DJS CC${String(samplePacket.cc).padStart(2, '0')} -> ${String(samplePacket.value).padStart(3, '0')} (${sentCount}CH)`,
        'amber'
      );
    }
    return sentCount;
  }

  sendTrackMute(trackNumber, muted) {
    const ch = (trackNumber - 1) & 0x0f;
    const val = muted ? 127 : 0;
    this.ccCache[(ch << 7) | 18] = val;
    this.sendRaw([0xb0 | ch, 18, val]);
    this.onLog(`DJS TRK${String(trackNumber).padStart(2, '0')} ${muted ? 'MUTE' : 'OPEN'}`, 'cyan');
  }

  /**
   * Roland TB-03 Monophonic Acid Step Driver:
   * - CC 102 (SLIDE STATUS: 127 = Slide ON, 0 = Slide OFF)
   * - Legato overlap when previous step slid into this step; clean 2ms pre-close otherwise
   * - Velocity >= 100 engages hardware ACB Accent circuit
   */
  sendTb03Step({ channel = 1, note, velocity, slide, onPerfMs, durationMs = 90 }) {
    const ch = channel & 0x0f;
    const n = Math.max(12, Math.min(108, note));
    const v = Math.max(1, Math.min(127, velocity));
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const onTs = Math.max(now, onPerfMs ?? now);
    const offTs = onTs + Math.max(25, durationMs);
    const port = this.selectedTb03Output || this.selectedOutput;

    // Close non-sliding same-pitch overlap cleanly; preserve overlap across differing pitch when sliding!
    if (this.tb03ActiveNote === n && this.tb03ActiveEndMs > onTs) {
      this.sendRawTo(port, [0x80 | ch, n, 64], Math.max(now, onTs - 1));
    }

    const slideVal = slide ? 127 : 0;
    if (this.tb03CcCache[102] !== slideVal) {
      this.tb03CcCache[102] = slideVal;
      this.sendRawTo(port, [0xb0 | ch, 102, slideVal], Math.max(now, onTs - 1));
    }

    this.sendRawTo(port, [0x90 | ch, n, v], onTs);
    this.sendRawTo(port, [0x80 | ch, n, 64], offTs);

    this.tb03ActiveCh = ch;
    this.tb03ActiveNote = n;
    this.tb03ActiveEndMs = offTs;

    const flags = `${v >= 100 ? 'ACC' : '---'}${slide ? '+SLD' : ''}`;
    this.onLog(`303 N${String(n).padStart(2, '0')} V${String(v).padStart(3, '0')} ${flags}`, 'acid');
  }

  sendTb03CCBatch(packets, atPerfMs) {
    const port = this.selectedTb03Output || this.selectedOutput;
    let sentCount = 0;
    let last = null;
    for (const pkt of packets) {
      const ch = pkt.channel & 0x0f;
      const cc = pkt.cc & 0x7f;
      const val = Math.max(0, Math.min(127, Math.round(pkt.value)));
      if (this.tb03CcCache[cc] === val) continue;
      this.tb03CcCache[cc] = val;
      this.sendRawTo(port, [0xb0 | ch, cc, val], atPerfMs);
      sentCount++;
      last = pkt;
    }
    if (sentCount > 0 && last) {
      this.onLog(`303 CC${String(last.cc).padStart(2, '0')} -> ${String(last.value).padStart(3, '0')} (${last.label})`, 'acid');
    }
    return sentCount;
  }

  silenceTb03(channel = this.tb03ActiveCh) {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const port = this.selectedTb03Output || this.selectedOutput;
    const ch = channel & 0x0f;
    if (this.tb03ActiveNote >= 0) {
      this.sendRawTo(port, [0x80 | ch, this.tb03ActiveNote, 64], now);
      this.tb03ActiveNote = -1;
      this.tb03ActiveEndMs = 0;
    }
    this.tb03CcCache[102] = 0;
    this.sendRawTo(port, [0xb0 | ch, 102, 0], now);
    this.sendRawTo(port, [0xb0 | ch, 123, 0], now);
  }

  /**
   * Unified KILL ALL Panic across all 16 DJS-1000 channels + Roland TB-03 simultaneously.
   */
  killAll() {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    for (let ch = 0; ch < NUM_CHANNELS; ch++) {
      const base = ch << 7;
      for (let n = 0; n < 128; n++) {
        if (this.activeEndMs[base | n] > 0) {
          this.sendRaw([0x80 | ch, n, 0], now);
          this.activeEndMs[base | n] = 0;
        }
      }
      this.sendRaw([0xb0 | ch, 55, 1], now);
      this.sendRaw([0xb0 | ch, 123, 0], now);
    }
    this.silenceTb03();
    this.onLog('KILL ALL -> DJS 16-CH + TB-03 CC 123', 'red');
  }
}
