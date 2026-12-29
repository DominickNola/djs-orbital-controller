/**
 * Pioneer DJS-1000 16-Channel WebMIDI & Optional LAN Bridge Driver
 * - Enforces 1ms same-pitch re-trigger Note-Off guard (prevents voice stealing)
 * - Deduplicates 16x128 CC cache so 60Hz touchscreen macro arcs never flood USB-B MIDI
 * - Pre-schedules CC 0 Scene switches 35ms ahead of Beat 1 to avoid Pioneer's blackout window
 * - Full 16-channel panic (Note-Offs + CC 123 All Notes Off + CC 55 Retrig Reset)
 */

const NUM_CHANNELS = 16;

export class DjsMidiEngine {
  constructor({ onLog } = {}) {
    this.access = null;
    this.outputs = [];
    this.selectedOutput = null;
    this.bridgeSocket = null;
    this.bridgeConnected = false;
    this.onLog = onLog || (() => {});
    this.onStatusChange = () => {};

    // Track active end timestamps per (channel << 7 | note) for 1ms re-trigger safety
    this.activeEndMs = new Float64Array(NUM_CHANNELS * 128);
    // Deduplication table for 16 channels x 128 CCs (-1 = unsent)
    this.ccCache = new Int16Array(NUM_CHANNELS * 128).fill(-1);
    this.activeScene = -1;
  }

  async initWebMidi() {
    if (typeof navigator === 'undefined' || typeof navigator.requestMIDIAccess !== 'function') {
      this.notifyStatus();
      return { supported: false, portName: null };
    }
    try {
      this.access = await navigator.requestMIDIAccess({ sysex: false });
      this.refreshPorts();
      this.access.onstatechange = () => this.refreshPorts();
      return {
        supported: true,
        portName: this.selectedOutput?.name || null
      };
    } catch {
      this.notifyStatus();
      return { supported: false, portName: null };
    }
  }

  refreshPorts() {
    if (!this.access) return;
    this.outputs = Array.from(this.access.outputs.values());
    if (this.outputs.length === 0) {
      this.selectedOutput = null;
    } else if (!this.selectedOutput || !this.outputs.some((o) => o.id === this.selectedOutput.id)) {
      const preferred =
        this.outputs.find((o) => /djs-?1000|pioneer|toraiz/i.test(o.name || '')) ||
        this.outputs.find((o) => /iac|bus/i.test(o.name || '')) ||
        this.outputs[0];
      this.selectedOutput = preferred;
    }
    this.notifyStatus();
  }

  selectPortById(id) {
    const found = this.outputs.find((o) => o.id === id);
    if (found) {
      this.selectedOutput = found;
      this.ccCache.fill(-1);
      this.notifyStatus();
    }
  }

  /**
   * Optional WebSocket MIDI relay so an iPad over booth Wi-Fi can drive a Mac mini's USB DJS-1000.
   */
  attachBridgeSocket(ws) {
    this.bridgeSocket = ws;
    this.bridgeConnected = Boolean(ws && ws.readyState === 1);
    this.notifyStatus();
  }

  notifyStatus() {
    this.onStatusChange({
      webMidiSupported: typeof navigator !== 'undefined' && typeof navigator.requestMIDIAccess === 'function',
      ports: this.outputs.map((o) => ({ id: o.id, name: o.name || 'MIDI Out' })),
      selectedPortId: this.selectedOutput?.id || null,
      selectedPortName: this.selectedOutput?.name || null,
      bridgeConnected: this.bridgeConnected
    });
  }

  sendRaw(bytes, timestampMs) {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const ts = typeof timestampMs === 'number' ? Math.max(now, timestampMs) : now;
    if (this.selectedOutput) {
      try {
        this.selectedOutput.send(bytes, ts);
      } catch {
        // Ignore transient disconnected port errors
      }
    }
    if (this.bridgeSocket && this.bridgeSocket.readyState === 1) {
      try {
        this.bridgeSocket.send(JSON.stringify({ type: 'midi', bytes, delayMs: Math.max(0, ts - now) }));
      } catch {
        // Ignore transient WS bridge errors
      }
    }
  }

  /**
   * Sends DJS-1000 Scene Change (CC 0, value 0..15 for Scene 1..16).
   * Should be scheduled ~35ms prior to Beat 1 downbeat notes!
   */
  sendSceneSelect(sceneIdx, atPerfMs) {
    const clamped = Math.max(0, Math.min(15, sceneIdx));
    if (clamped === this.activeScene) return false;
    this.activeScene = clamped;
    // DJS-1000 receives Scene Select on CC 0
    this.sendRaw([0xb0, 0x00, clamped], atPerfMs);
    this.onLog(`CC 00 -> SCENE ${String(clamped + 1).padStart(2, '0')} [PRE-35ms]`, 'cyan');
    return true;
  }

  /**
   * Schedules a Note-On / Note-Off pair on Track's dedicated MIDI channel (0..15)
   * with strict 1ms re-trigger closure.
   */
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
      `CH ${String(ch + 1).padStart(2, '0')} NOTE ${String(n).padStart(2, '0')} VEL ${String(v).padStart(3, '0')}`,
      'amber'
    );
  }

  /**
   * Sends deduplicated polyphonic CC updates across Ch 1..16.
   */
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
        `MACRO CC ${String(samplePacket.cc).padStart(2, '0')} -> ${String(samplePacket.value).padStart(3, '0')} (${sentCount} CH)`,
        'amber'
      );
    }
    return sentCount;
  }

  /**
   * Sends hardware track mute (CC 18: 127 = Muted, 0 = Unmuted) for a stem group.
   */
  sendTrackMute(trackNumber, muted) {
    const ch = (trackNumber - 1) & 0x0f;
    const val = muted ? 127 : 0;
    const key = (ch << 7) | 18;
    this.ccCache[key] = val;
    this.sendRaw([0xb0 | ch, 18, val]);
    this.onLog(`TRK ${String(trackNumber).padStart(2, '0')} CC 18 ${muted ? 'MUTE' : 'OPEN'}`, 'cyan');
  }

  /**
   * KILL ALL Panic: Explicit Note-Offs + CC 123 (All Notes Off) + CC 55=1 across all 16 channels.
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
      this.sendRaw([0xb0 | ch, 55, 1], now);   // Reset Hardware Retrigger Count
      this.sendRaw([0xb0 | ch, 123, 0], now);  // CC 123 All Notes Off
    }
    this.onLog('KILL ALL -> 16-CH CC 123 + NOTE OFF', 'red');
  }
}
