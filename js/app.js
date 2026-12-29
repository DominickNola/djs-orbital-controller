import { OrbitalStateMachine, INESSA_DEMO_CHORDS } from './state-machine.js';
import { DjsMidiEngine } from './djs-midi-engine.js';
import { ProlinkPllClock } from './clock-pll.js';
import { AuditionSynth } from './audition-synth.js';

const CX = 340;
const CY = 246;

function polarToCartesian(cx, cy, r, angleDeg) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad)
  };
}

function describeAnnularSector(cx, cy, rInner, rOuter, startDeg, endDeg) {
  const p1 = polarToCartesian(cx, cy, rOuter, endDeg);
  const p2 = polarToCartesian(cx, cy, rOuter, startDeg);
  const p3 = polarToCartesian(cx, cy, rInner, startDeg);
  const p4 = polarToCartesian(cx, cy, rInner, endDeg);
  const largeArc = endDeg - startDeg <= 180 ? '0' : '1';
  return [
    `M ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`,
    `A ${rOuter} ${rOuter} 0 ${largeArc} 0 ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`,
    `L ${p3.x.toFixed(2)} ${p3.y.toFixed(2)}`,
    `A ${rInner} ${rInner} 0 ${largeArc} 1 ${p4.x.toFixed(2)} ${p4.y.toFixed(2)}`,
    'Z'
  ].join(' ');
}

function describeArc(cx, cy, r, startDeg, endDeg) {
  const start = polarToCartesian(cx, cy, r, startDeg);
  const end = polarToCartesian(cx, cy, r, endDeg);
  const sweep = endDeg >= startDeg ? 1 : 0;
  const largeArc = Math.abs(endDeg - startDeg) > 180 ? 1 : 0;
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} ${sweep} ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

async function boot() {
  const res = await fetch('./banks.json', { cache: 'no-cache' });
  const contract = await res.json();

  const sm = new OrbitalStateMachine(contract);
  const synth = new AuditionSynth();
  const wireTickerEl = document.getElementById('midi-wire-ticker');

  const midi = new DjsMidiEngine({
    onLog(msg, tone) {
      if (!wireTickerEl) return;
      wireTickerEl.textContent = msg;
      wireTickerEl.style.color =
        tone === 'cyan' ? '#62cdf5' : tone === 'red' ? '#f06565' : '#f6b352';
    }
  });

  let latestTelemetry = {
    bpm: contract.clock?.fallbackBpm || 128,
    playing: true,
    linkConnected: false,
    phaseOffsetMs: contract.clock?.phaseOffsetMs ?? -4,
    phraseBar: 1,
    phraseStartBar: 1,
    phraseEndBar: 16,
    beatInBar: 1,
    stepInBar: 0,
    absBeat: 0
  };

  const clock = new ProlinkPllClock({
    wsUrl: contract.clock?.wsUrl || 'ws://localhost:8090',
    bpm: contract.clock?.fallbackBpm || 128,
    phaseOffsetMs: contract.clock?.phaseOffsetMs ?? -4,
    scenePreCommitMs: contract.clock?.scenePreCommitMs ?? 35,

    onPreCommitScene({ finishingPhraseBar, preCommitPerfMs }) {
      if (!sm.shouldCommitOnBarBoundary(finishingPhraseBar)) return;
      const queuedBank = sm.getQueuedBank();
      if (queuedBank) {
        // Fire CC 0 Scene change 35ms ahead of Beat 1 to clear Pioneer's blackout window!
        midi.sendSceneSelect(queuedBank.djsScene, preCommitPerfMs);
      }
    },

    onBarBoundary({ enteringPhraseBar, downbeatPerfMs }) {
      const snap = sm.getSnapshot();
      // Promote if commitAt === 'next_bar' or if we just wrapped back to phraseStartBar
      const wrappedToPhraseStart = enteringPhraseBar === snap.active.phraseStartBar;
      if (snap.queued && (snap.queued.commitAt === 'next_bar' || wrappedToPhraseStart)) {
        const result = sm.promoteQueued();
        if (result.promoted) {
          midi.sendSceneSelect(result.djsScene, downbeatPerfMs);
          midi.sendCCBatch(sm.computeMacroCCPackets(), downbeatPerfMs);
          synth.applyMacros(sm.getSnapshot().macros);
        }
      }
    },

    onStep({ stepInBar, phraseBar, absBeat, targetPerfMs, stepDurMs }) {
      const events = sm.computeStepEvents(stepInBar, phraseBar, absBeat);
      for (const ev of events) {
        midi.sendNote({
          channel: ev.channel,
          note: ev.note,
          velocity: ev.velocity,
          onPerfMs: targetPerfMs,
          durationMs: ev.durationMs
        });
        synth.triggerVoice({
          synth: ev.synth,
          note: ev.note,
          velocity: ev.velocity,
          targetPerfMs
        });

        // 1/32 Ratchet sub-step hit halfway through the 16th step
        if (ev.subRetrigger32) {
          const midPerfMs = targetPerfMs + stepDurMs * 0.5;
          midi.sendNote({
            channel: ev.channel,
            note: ev.note,
            velocity: Math.min(127, ev.velocity + 6),
            onPerfMs: midPerfMs,
            durationMs: 32
          });
          synth.triggerVoice({
            synth: ev.synth,
            note: ev.note,
            velocity: Math.min(127, ev.velocity + 6),
            targetPerfMs: midPerfMs
          });
        }
      }
    },

    onTelemetry(t) {
      latestTelemetry = t;
      renderTelemetry();
    }
  });

  // Unlock iPad WebAudio on very first pointer gesture anywhere on the console
  window.addEventListener(
    'pointerdown',
    () => {
      synth.unlockFromGesture();
    },
    { once: true, passive: true }
  );

  // Listen passively to Inessa Harmonic Workstation ('inessa-state') when running on same host
  let demoChordIdx = 0;
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      const inessaCh = new BroadcastChannel('inessa-state');
      inessaCh.onmessage = (ev) => {
        const data = ev.data;
        if (data?.kind === 'SNAPSHOT' && data.snapshot?.key) {
          const k = data.snapshot.key;
          const barIdx = data.snapshot.transport?.barIdx ?? 0;
          const barSlot = data.snapshot.bars?.[barIdx];
          const voicingPcs = barSlot?.voicingMidi?.map((m) => m % 12) || [k.tonicPc, (k.tonicPc + 3) % 12, (k.tonicPc + 7) % 12];
          sm.applyInessaHarmony({
            tonicPc: k.tonicPc,
            tonicName: k.tonicName,
            mode: k.mode,
            voicingPcs,
            label: `${k.tonicName}${k.mode === 'minor' ? 'm' : ''} ${barSlot?.roman || ''}`.trim()
          });
        }
      };
      inessaCh.postMessage({ kind: 'REQUEST_STATE' });
    } catch {}
  }

  // ==================== BUILD SVG ORBITAL GEOMETRY ====================
  const quadrantsGroup = document.getElementById('energy-quadrants');
  const quadrantDefs = [
    { energy: 'light', label: 'LIGHT', start: -86, end: -4 },
    { energy: 'drive', label: 'DRIVE', start: 4,   end: 86 },
    { energy: 'peak',  label: 'PEAK',  start: 94,  end: 176 },
    { energy: 'heavy', label: 'HEAVY', start: 184, end: 266 }
  ];

  const energyNodes = new Map();
  for (const q of quadrantDefs) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', describeAnnularSector(CX, CY, 148, 216, q.start, q.end));
    path.setAttribute('class', 'energy-sector');
    path.dataset.energy = q.energy;
    path.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      synth.unlockFromGesture();
      sm.queueEnergy(q.energy);
    });

    const midAngle = (q.start + q.end) / 2;
    const labelPos = polarToCartesian(CX, CY, 182, midAngle);
    const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    text.setAttribute('x', labelPos.x.toFixed(1));
    text.setAttribute('y', (labelPos.y + 5).toFixed(1));
    text.setAttribute('text-anchor', 'middle');
    text.setAttribute('class', 'energy-label');
    text.textContent = q.label;

    quadrantsGroup.appendChild(path);
    quadrantsGroup.appendChild(text);
    energyNodes.set(q.energy, { path, text });
  }

  // 16-Segment Radial Bar Ring
  const radialGroup = document.getElementById('radial-bar-segments');
  const radialSegs = [];
  for (let i = 0; i < 16; i++) {
    const segStart = i * 22.5 + 1.4;
    const segEnd = (i + 1) * 22.5 - 1.4;
    const seg = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    seg.setAttribute('d', describeAnnularSector(CX, CY, 114, 138, segStart, segEnd));
    seg.setAttribute('class', 'radial-seg');
    radialGroup.appendChild(seg);
    radialSegs.push(seg);
  }

  // Left & Right Curved Macro Arcs
  // Left Arc: angles 218 (bottom-left = 0%) -> 322 (top-left = 100%)
  const R_MACRO = 256;
  const LEFT_MIN_DEG = 222;
  const LEFT_MAX_DEG = 318;
  // Right Arc: angles 138 (bottom-right = 0% DARK) -> 42 (top-right = 100% BITE)
  const RIGHT_MIN_DEG = 138;
  const RIGHT_MAX_DEG = 42;

  document.getElementById('arc-left-track').setAttribute('d', describeArc(CX, CY, R_MACRO, LEFT_MIN_DEG, LEFT_MAX_DEG));
  document.getElementById('arc-left-hit').setAttribute('d', describeArc(CX, CY, R_MACRO, LEFT_MIN_DEG, LEFT_MAX_DEG));
  document.getElementById('arc-right-track').setAttribute('d', describeArc(CX, CY, R_MACRO, RIGHT_MAX_DEG, RIGHT_MIN_DEG));
  document.getElementById('arc-right-hit').setAttribute('d', describeArc(CX, CY, R_MACRO, RIGHT_MAX_DEG, RIGHT_MIN_DEG));

  // Center detent tick on Right Bipolar Arc (90 deg)
  const detentInner = polarToCartesian(CX, CY, R_MACRO - 13, 90);
  const detentOuter = polarToCartesian(CX, CY, R_MACRO + 13, 90);
  const detentLine = document.getElementById('arc-right-detent');
  detentLine.setAttribute('x1', detentInner.x.toFixed(1));
  detentLine.setAttribute('y1', detentInner.y.toFixed(1));
  detentLine.setAttribute('x2', detentOuter.x.toFixed(1));
  detentLine.setAttribute('y2', detentOuter.y.toFixed(1));

  const svgEl = document.getElementById('orbital-svg');
  function clientToSvgPoint(clientX, clientY) {
    const rect = svgEl.getBoundingClientRect();
    const scaleX = 680 / rect.width;
    const scaleY = 560 / rect.height;
    return {
      x: (clientX - rect.left) * scaleX,
      y: (clientY - rect.top) * scaleY
    };
  }

  function bindArcGesture(hitEl, macroKey, computeNorm, defaultVal) {
    let lastTapMs = 0;
    const updateFromEvent = (ev) => {
      const pt = clientToSvgPoint(ev.clientX, ev.clientY);
      const norm = computeNorm(pt);
      sm.setMacro(macroKey, norm);
    };

    hitEl.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      const now = Date.now();
      if (now - lastTapMs < 280) {
        sm.setMacro(macroKey, defaultVal);
        lastTapMs = 0;
        return;
      }
      lastTapMs = now;
      hitEl.setPointerCapture(ev.pointerId);
      updateFromEvent(ev);
    });

    hitEl.addEventListener('pointermove', (ev) => {
      if (!hitEl.hasPointerCapture(ev.pointerId)) return;
      updateFromEvent(ev);
    });
  }

  bindArcGesture(
    document.getElementById('arc-left-hit'),
    'pocketAir',
    (pt) => {
      // Map vertical Y along arc cleanly for predictable thumb travel on touchscreen
      const topY = polarToCartesian(CX, CY, R_MACRO, LEFT_MAX_DEG).y;
      const botY = polarToCartesian(CX, CY, R_MACRO, LEFT_MIN_DEG).y;
      return 1 - Math.max(0, Math.min(1, (pt.y - topY) / (botY - topY)));
    },
    0.48
  );

  bindArcGesture(
    document.getElementById('arc-right-hit'),
    'darkBite',
    (pt) => {
      const topY = polarToCartesian(CX, CY, R_MACRO, RIGHT_MAX_DEG).y;
      const botY = polarToCartesian(CX, CY, R_MACRO, RIGHT_MIN_DEG).y;
      const raw = 1 - Math.max(0, Math.min(1, (pt.y - topY) / (botY - topY)));
      // Magnetic center detent at 0.50
      return Math.abs(raw - 0.5) < 0.035 ? 0.5 : raw;
    },
    0.5
  );

  // Core X-Y Vector Pad (X = Swing 50%..68%, Y = Warp 0%..100%)
  const corePad = document.getElementById('core-xy-pad');
  const updateCoreXY = (ev) => {
    const pt = clientToSvgPoint(ev.clientX, ev.clientY);
    const dx = Math.max(-78, Math.min(78, pt.x - CX)) / 78; // -1..+1
    const dy = Math.max(-78, Math.min(78, CY - pt.y)) / 78; // -1..+1 (up = +1)
    const swing = 0.5 + ((dx + 1) * 0.5) * 0.18; // 0.50..0.68
    const warp = Math.max(0, Math.min(1, (dy + 1) * 0.5));
    sm.setMacro('swing', swing);
    sm.setMacro('warp', warp);
  };

  corePad.addEventListener('pointerdown', (ev) => {
    ev.preventDefault();
    corePad.setPointerCapture(ev.pointerId);
    updateCoreXY(ev);
  });
  corePad.addEventListener('pointermove', (ev) => {
    if (!corePad.hasPointerCapture(ev.pointerId)) return;
    updateCoreXY(ev);
  });
  const releaseXY = (ev) => {
    if (corePad.hasPointerCapture(ev.pointerId)) {
      corePad.releasePointerCapture(ev.pointerId);
    }
    sm.releaseSpringMacros();
  };
  corePad.addEventListener('pointerup', releaseXY);
  corePad.addEventListener('pointercancel', releaseXY);

  document.getElementById('btn-macro-mode').addEventListener('pointerdown', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    const cur = sm.getSnapshot().macros.mode;
    sm.setMacroMode(cur === 'spring' ? 'latch' : 'spring');
  });

  // ==================== LEFT & RIGHT BANK WINGS ====================
  const backListEl = document.getElementById('back-bank-list');
  const leadListEl = document.getElementById('lead-bank-list');
  const bankButtons = new Map();

  for (const bank of contract.banks) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'bank-pad';
    btn.id = `bank-${bank.bankId}`;
    btn.innerHTML = `
      <span class="bank-pad-top">
        <span>SCENE ${String(bank.djsScene + 1).padStart(2, '0')}</span>
        <span class="bank-role-indicator">${bank.role.toUpperCase()}</span>
      </span>
      <span class="bank-pad-name">${bank.code} ${bank.name}</span>
      <span class="bank-pad-sub">${bank.subtitle || ''}</span>
    `;
    btn.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      synth.unlockFromGesture();
      const res = sm.queueBank(bank.bankId);
      if (!res.accepted && res.reason === 'LEAD_LOCKED') {
        const armBtn = document.getElementById('btn-arm-lead');
        armBtn.classList.remove('shake-reject');
        void armBtn.offsetWidth;
        armBtn.classList.add('shake-reject');
      }
    });

    if (bank.role === 'back') {
      backListEl.appendChild(btn);
    } else {
      leadListEl.appendChild(btn);
    }
    bankButtons.set(bank.bankId, btn);
  }

  // ==================== 16-BAR MULTI-TOUCH PHRASE SPAN STRIP ====================
  const barStripEl = document.getElementById('phrase-bar-strip');
  const barCells = [];
  const activeBarPointers = new Map(); // pointerId -> barNumber (1..16)
  let dragAnchorBar = null;
  let dragMoved = false;

  for (let b = 1; b <= 16; b++) {
    const cell = document.createElement('button');
    cell.type = 'button';
    cell.className = 'bar-cell';
    cell.dataset.bar = String(b);
    cell.textContent = String(b).padStart(2, '0');
    barStripEl.appendChild(cell);
    barCells.push(cell);
  }

  function barFromClientPoint(clientX, clientY) {
    const el = document.elementFromPoint(clientX, clientY);
    const cell = el?.closest?.('.bar-cell');
    if (cell) return Number(cell.dataset.bar);
    const rect = barStripEl.getBoundingClientRect();
    const rel = Math.max(0, Math.min(0.999, (clientX - rect.left) / Math.max(1, rect.width)));
    return Math.floor(rel * 16) + 1;
  }

  barStripEl.addEventListener('pointerdown', (ev) => {
    ev.preventDefault();
    synth.unlockFromGesture();
    barStripEl.setPointerCapture(ev.pointerId);
    const b = barFromClientPoint(ev.clientX, ev.clientY);
    activeBarPointers.set(ev.pointerId, b);

    if (activeBarPointers.size >= 2) {
      // 2-Finger Chord: immediate [min .. max] sub-phrase trap!
      const vals = Array.from(activeBarPointers.values());
      sm.setPhraseSpan(Math.min(...vals), Math.max(...vals));
      dragMoved = true;
    } else {
      dragAnchorBar = b;
      dragMoved = false;
    }
  });

  barStripEl.addEventListener('pointermove', (ev) => {
    if (!activeBarPointers.has(ev.pointerId)) return;
    const b = barFromClientPoint(ev.clientX, ev.clientY);
    activeBarPointers.set(ev.pointerId, b);

    if (activeBarPointers.size >= 2) {
      const vals = Array.from(activeBarPointers.values());
      sm.setPhraseSpan(Math.min(...vals), Math.max(...vals));
      dragMoved = true;
    } else if (dragAnchorBar !== null && b !== dragAnchorBar) {
      dragMoved = true;
      sm.setPhraseSpan(dragAnchorBar, b);
    }
  });

  const endBarGesture = (ev) => {
    if (!activeBarPointers.has(ev.pointerId)) return;
    const releasedBar = activeBarPointers.get(ev.pointerId);
    activeBarPointers.delete(ev.pointerId);
    if (barStripEl.hasPointerCapture(ev.pointerId)) {
      barStripEl.releasePointerCapture(ev.pointerId);
    }
    // Single clean tap without drag -> 1-Tap Quick Length (Bar 01 -> N)!
    if (activeBarPointers.size === 0 && !dragMoved && releasedBar) {
      sm.setPhraseSpan(1, releasedBar);
    }
    if (activeBarPointers.size === 0) {
      dragAnchorBar = null;
      dragMoved = false;
    }
  };
  barStripEl.addEventListener('pointerup', endBarGesture);
  barStripEl.addEventListener('pointercancel', endBarGesture);

  // ==================== TENSION TRIGGERS (POINTER-SAFE) ====================
  const btnGhost = document.getElementById('btn-tension-ghost');
  const btnVacuum = document.getElementById('btn-tension-vacuum');
  const btnRiser = document.getElementById('btn-tension-riser');
  const btnRatchet = document.getElementById('btn-tension-ratchet');

  btnGhost.addEventListener('pointerdown', (ev) => {
    ev.preventDefault();
    sm.triggerGhostFill(latestTelemetry.absBeat);
  });

  btnVacuum.addEventListener('pointerdown', (ev) => {
    ev.preventDefault();
    synth.silenceNow();
    sm.triggerVacuum2B(latestTelemetry.absBeat);
  });

  btnRiser.addEventListener('pointerdown', (ev) => {
    ev.preventDefault();
    sm.triggerPitchRiser4B(latestTelemetry.absBeat);
  });

  const updateRatchetFromPointer = (ev) => {
    const rect = btnRatchet.getBoundingClientRect();
    const normX = Math.max(0, Math.min(1, (ev.clientX - rect.left) / Math.max(1, rect.width)));
    sm.setRatchet(true, normX);
  };
  btnRatchet.addEventListener('pointerdown', (ev) => {
    ev.preventDefault();
    btnRatchet.setPointerCapture(ev.pointerId);
    updateRatchetFromPointer(ev);
  });
  btnRatchet.addEventListener('pointermove', (ev) => {
    if (!btnRatchet.hasPointerCapture(ev.pointerId)) return;
    updateRatchetFromPointer(ev);
  });
  const releaseRatchet = (ev) => {
    if (btnRatchet.hasPointerCapture(ev.pointerId)) {
      btnRatchet.releasePointerCapture(ev.pointerId);
    }
    sm.setRatchet(false, 0);
  };
  btnRatchet.addEventListener('pointerup', releaseRatchet);
  btnRatchet.addEventListener('pointercancel', releaseRatchet);

  // ==================== HEADER & FOOTER CONTROLS ====================
  document.getElementById('btn-arm-lead').addEventListener('click', () => {
    sm.setLeadArmed(!sm.getSnapshot().leadArmed);
  });

  document.getElementById('btn-commit-policy').addEventListener('click', () => {
    const next = sm.getSnapshot().commitPolicy === 'next_phrase' ? 'next_bar' : 'next_phrase';
    sm.setCommitPolicy(next);
  });

  document.querySelectorAll('.stem-btn').forEach((btn) => {
    btn.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      const stem = btn.dataset.stem;
      const muted = sm.toggleStemMute(stem);
      const bank = sm.getActiveBank();
      for (const tr of bank.tracks) {
        const g = tr.group === 'texture' ? 'tops' : tr.group;
        if (g === stem) midi.sendTrackMute(tr.track, muted);
      }
    });
  });

  const sliderDensity = document.getElementById('slider-density');
  sliderDensity.addEventListener('input', () => {
    sm.setControl('densityScale', Number(sliderDensity.value) / 100);
  });

  const sliderVel = document.getElementById('slider-velocity');
  sliderVel.addEventListener('input', () => {
    sm.setControl('velocityCeiling', Number(sliderVel.value));
  });

  document.getElementById('btn-mutate-next').addEventListener('click', () => {
    sm.mutateQueued();
  });

  document.getElementById('btn-reset-macro').addEventListener('click', () => {
    sm.resetMacrosToHome();
  });

  document.getElementById('btn-kill-all').addEventListener('pointerdown', (ev) => {
    ev.preventDefault();
    sm.clearAllTension();
    midi.killAll();
    synth.silenceNow();
  });

  document.getElementById('btn-play-toggle').addEventListener('click', () => {
    synth.unlockFromGesture();
    clock.setPlaying(!latestTelemetry.playing);
  });

  document.getElementById('btn-bpm-down').addEventListener('click', () => clock.setBpm(latestTelemetry.bpm - 1));
  document.getElementById('btn-bpm-up').addEventListener('click', () => clock.setBpm(latestTelemetry.bpm + 1));
  document.getElementById('btn-resync').addEventListener('click', () => clock.resyncToBarOne());

  document.getElementById('btn-phase-down').addEventListener('click', () =>
    clock.setPhaseOffsetMs(latestTelemetry.phaseOffsetMs - 1)
  );
  document.getElementById('btn-phase-up').addEventListener('click', () =>
    clock.setPhaseOffsetMs(latestTelemetry.phaseOffsetMs + 1)
  );

  document.getElementById('btn-audio-monitor').addEventListener('click', () => {
    const next = !synth.enabled;
    synth.setEnabled(next);
    if (next) synth.unlockFromGesture();
    const btn = document.getElementById('btn-audio-monitor');
    const dot = document.getElementById('dot-audio');
    const lbl = document.getElementById('label-audio-monitor');
    btn.classList.toggle('pill-amber', next);
    dot.classList.toggle('dot-on', next);
    lbl.textContent = next ? 'iPAD SYNTH: ON' : 'iPAD SYNTH: MUTE';
  });

  document.getElementById('btn-midi-port').addEventListener('click', async () => {
    if (!midi.access) {
      await midi.initWebMidi();
      return;
    }
    if (midi.outputs.length > 1) {
      const idx = midi.outputs.findIndex((o) => o.id === midi.selectedOutput?.id);
      const next = midi.outputs[(idx + 1) % midi.outputs.length];
      midi.selectPortById(next.id);
    }
  });

  midi.onStatusChange = (st) => {
    const dot = document.getElementById('dot-midi');
    const lbl = document.getElementById('label-midi-port');
    if (st.selectedPortName) {
      dot.className = 'status-dot dot-green';
      lbl.textContent = st.selectedPortName.slice(0, 18).toUpperCase();
    } else if (!st.webMidiSupported) {
      dot.className = 'status-dot';
      lbl.textContent = 'MIDI: SIM / LAN';
    } else {
      dot.className = 'status-dot';
      lbl.textContent = 'TAP FOR USB MIDI';
    }
  };

  document.getElementById('btn-harmonic-mode').addEventListener('click', () => {
    const order = ['follow_chord', 'tonic', 'fixed'];
    const cur = sm.getSnapshot().harmonicMode;
    sm.setHarmonicMode(order[(order.indexOf(cur) + 1) % order.length]);
  });

  document.getElementById('btn-next-chord').addEventListener('click', () => {
    demoChordIdx = (demoChordIdx + 1) % INESSA_DEMO_CHORDS.length;
    sm.applyInessaHarmony(INESSA_DEMO_CHORDS[demoChordIdx]);
  });

  // ==================== REACTIVE RENDER LOOP ====================
  function renderState() {
    const snap = sm.getSnapshot();
    const activeBank = sm.getActiveBank();
    const queuedBank = sm.getQueuedBank();

    // Sync clock loop window & swing + push polyphonic CCs & WebAudio filter
    clock.setPhraseWindow(snap.active.phraseStartBar, snap.active.phraseEndBar);
    clock.setSwing(snap.macros.swing);
    midi.sendCCBatch(sm.computeMacroCCPackets());
    synth.applyMacros(snap.macros);

    // Top Header Readouts
    const mutTagA = snap.active.mutationIdx > 0 ? ` · V${snap.active.mutationIdx}` : '';
    document.getElementById('active-groove-label').textContent =
      `${activeBank.code} ${activeBank.name} // ${snap.active.energy.toUpperCase()}${mutTagA}`;

    const qLabel = document.getElementById('queued-groove-label');
    if (queuedBank && snap.queued) {
      const mutTagQ = snap.queued.mutationIdx > 0 ? ` · V${snap.queued.mutationIdx}` : '';
      qLabel.textContent = `${queuedBank.code} ${queuedBank.name} // ${snap.queued.energy.toUpperCase()}${mutTagQ}`;
      qLabel.style.opacity = '1';
    } else {
      qLabel.textContent = 'LOCKED TO ACTIVE';
      qLabel.style.opacity = '0.55';
    }

    // Safety Arm Lead Switch & Wing
    const armSwitch = document.getElementById('btn-arm-lead');
    const leadWing = document.getElementById('wing-lead-panel');
    const leadUnlocked = snap.leadArmed || snap.active.role === 'lead';
    armSwitch.classList.toggle('is-armed', snap.leadArmed);
    armSwitch.setAttribute('aria-pressed', String(snap.leadArmed));
    document.getElementById('arm-status-text').textContent = snap.leadArmed ? '[ARMED]' : '[LOCKED]';
    leadWing.classList.toggle('is-locked', !leadUnlocked);
    leadWing.classList.toggle('is-armed', leadUnlocked);
    document.getElementById('lead-wing-badge').textContent = leadUnlocked ? 'ARMED' : 'LOCKED';

    // Bank Wing Highlighting
    for (const [id, btn] of bankButtons.entries()) {
      btn.classList.toggle('is-active', snap.active.bankId === id);
      btn.classList.toggle('is-queued', snap.queued?.bankId === id);
    }

    // 4 Energy Quadrants
    for (const [energy, nodes] of energyNodes.entries()) {
      const isAct = snap.active.energy === energy;
      const isQ = Boolean(snap.queued && snap.queued.energy === energy);
      nodes.path.classList.toggle('is-active', isAct);
      nodes.path.classList.toggle('is-queued', !isAct && isQ);
      nodes.text.classList.toggle('is-active', isAct);
      nodes.text.classList.toggle('is-queued', !isAct && isQ);
    }

    // Left Macro Arc (POCKET <-> AIR: 0..1)
    const pa = snap.macros.pocketAir;
    const leftAngle = LEFT_MIN_DEG + pa * (LEFT_MAX_DEG - LEFT_MIN_DEG);
    document.getElementById('arc-left-fill').setAttribute(
      'd',
      describeArc(CX, CY, R_MACRO, LEFT_MIN_DEG, Math.max(LEFT_MIN_DEG + 0.5, leftAngle))
    );
    const leftThumb = polarToCartesian(CX, CY, R_MACRO, leftAngle);
    document.getElementById('knob-left').setAttribute('cx', leftThumb.x.toFixed(1));
    document.getElementById('knob-left').setAttribute('cy', leftThumb.y.toFixed(1));
    document.getElementById('label-pocket-val').textContent = `ENV ${Math.round(pa * 100)}%`;

    // Right Macro Arc (DARK <-> BITE: bipolar around 90 deg)
    const db = snap.macros.darkBite;
    const rightAngle = RIGHT_MIN_DEG + db * (RIGHT_MAX_DEG - RIGHT_MIN_DEG); // 138 -> 42
    const arcStart = Math.min(90, rightAngle);
    const arcEnd = Math.max(90.4, rightAngle);
    document.getElementById('arc-right-fill').setAttribute('d', describeArc(CX, CY, R_MACRO, arcStart, arcEnd));
    const rightThumb = polarToCartesian(CX, CY, R_MACRO, rightAngle);
    document.getElementById('knob-right').setAttribute('cx', rightThumb.x.toFixed(1));
    document.getElementById('knob-right').setAttribute('cy', rightThumb.y.toFixed(1));
    const signedBite = (db - 0.5) * 2;
    document.getElementById('label-bite-val').textContent =
      `${signedBite >= 0 ? '+' : ''}${signedBite.toFixed(2)}`;

    // Core X-Y Reticle & Mode
    const swingNorm = (snap.macros.swing - 0.5) / 0.18; // 0..1
    const curX = CX + (swingNorm * 2 - 1) * 62;
    const curY = CY - (snap.macros.warp * 2 - 1) * 62;
    document.getElementById('xy-cursor-halo').setAttribute('cx', curX.toFixed(1));
    document.getElementById('xy-cursor-halo').setAttribute('cy', curY.toFixed(1));
    document.getElementById('xy-cursor-dot').setAttribute('cx', curX.toFixed(1));
    document.getElementById('xy-cursor-dot').setAttribute('cy', curY.toFixed(1));
    document.getElementById('hub-xy-label').textContent =
      `WARP ${Math.round(snap.macros.warp * 100)}% · SWING ${Math.round(snap.macros.swing * 100)}%`;
    document.getElementById('label-macro-mode').textContent = `[${snap.macros.mode.toUpperCase()}]`;

    // Harmonic Mode Pill
    const hTag =
      snap.harmonicMode === 'follow_chord' ? 'CHORD' : snap.harmonicMode === 'tonic' ? 'TONIC' : 'FIXED';
    document.getElementById('btn-harmonic-mode').textContent = `INESSA: ${snap.chordLabel} [${hTag}]`;

    // Phrase Span & Commit Policy
    const spanLen = snap.active.phraseEndBar - snap.active.phraseStartBar + 1;
    document.getElementById('phrase-span-readout').textContent =
      `[BAR ${String(snap.active.phraseStartBar).padStart(2, '0')}–${String(snap.active.phraseEndBar).padStart(2, '0')} · ${spanLen}B]`;
    document.getElementById('label-commit-policy').textContent =
      snap.commitPolicy === 'next_bar' ? 'NEXT BAR' : 'PHRASE';

    // Stem Group Mutes & Sliders
    document.querySelectorAll('.stem-btn').forEach((btn) => {
      const s = btn.dataset.stem;
      btn.classList.toggle('is-muted', Boolean(snap.stemMutes[s]));
    });
    document.getElementById('val-density').textContent = `${Math.round(snap.controls.densityScale * 100)}%`;
    document.getElementById('val-velocity').textContent = String(snap.controls.velocityCeiling);

    // Tension Pad Visual States
    btnRatchet.classList.toggle('is-engaged', snap.tension.ratchetHeld);
    document.getElementById('meta-ratchet').textContent = snap.tension.ratchetHeld
      ? snap.tension.ratchetIntensity >= 0.52
        ? '1/32 BUZZ + PITCH UP'
        : '1/16 ROLL ACTIVE'
      : 'HOLD & SLIDE RIGHT';

    renderTelemetry();
  }

  function renderTelemetry() {
    const snap = sm.getSnapshot();
    const t = latestTelemetry;

    document.getElementById('hub-bpm').textContent = t.bpm.toFixed(2);
    document.getElementById('pill-bpm').textContent = t.bpm.toFixed(1);
    document.getElementById('pill-phase').textContent =
      `${t.phaseOffsetMs >= 0 ? '+' : ''}${t.phaseOffsetMs}ms`;

    const dotClock = document.getElementById('dot-clock');
    const lblClock = document.getElementById('label-clock-source');
    if (t.linkConnected) {
      dotClock.className = 'status-dot dot-green';
      lblClock.textContent = 'LINK :8090 · LOCKED';
    } else {
      dotClock.className = t.playing ? 'status-dot dot-on' : 'status-dot';
      lblClock.textContent = t.playing ? 'SIM CLOCK · PLAY' : 'SIM CLOCK · PAUSED';
    }

    document.getElementById('hub-bar').textContent =
      `BAR ${String(t.phraseBar).padStart(2, '0')} / ${String(snap.active.phraseEndBar).padStart(2, '0')}`;

    // 4 Beat Phase Pips
    const pips = document.querySelectorAll('#hub-beat-pips .beat-pip');
    pips.forEach((pip, idx) => pip.classList.toggle('pip-active', idx + 1 === t.beatInBar));

    // Countdown until Queued Commit
    const countdownEl = document.getElementById('countdown-label');
    if (snap.queued) {
      const barsLeft =
        snap.queued.commitAt === 'next_bar'
          ? 0
          : Math.max(0, snap.active.phraseEndBar - t.phraseBar);
      const beatsLeft = Math.max(1, 5 - t.beatInBar);
      countdownEl.textContent = `COMMIT IN ${String(barsLeft).padStart(2, '0')}B : ${beatsLeft}B`;
    } else {
      countdownEl.textContent = `LOOPING BARS ${String(snap.active.phraseStartBar).padStart(2, '0')}–${String(snap.active.phraseEndBar).padStart(2, '0')}`;
    }

    // Tension visual active feedback
    btnGhost.classList.toggle('is-engaged', t.absBeat < snap.tension.ghostFillActiveUntilBeat);
    btnVacuum.classList.toggle('is-engaged', t.absBeat < snap.tension.vacuumActiveUntilBeat);
    const riserArmed = snap.tension.riserEndBeat > t.absBeat && t.absBeat < snap.tension.riserStartBeat;
    const riserRunning = t.absBeat >= snap.tension.riserStartBeat && t.absBeat < snap.tension.riserEndBeat;
    btnRiser.classList.toggle('is-armed-cyan', riserArmed);
    btnRiser.classList.toggle('is-engaged', riserRunning);
    document.getElementById('meta-riser').textContent = riserRunning
      ? 'RISING -> DROP BEAT 1'
      : riserArmed
      ? 'ARMED FOR NEXT BAR'
      : 'NOTE 48 → 60 AUTO';

    // 16-Segment Radial Ring & Bottom 16-Bar Touch Strip
    const commitTargetBar =
      snap.queued?.commitAt === 'next_bar' ? t.phraseBar : snap.active.phraseEndBar;

    for (let i = 0; i < 16; i++) {
      const barNum = i + 1;
      const inSpan = barNum >= snap.active.phraseStartBar && barNum <= snap.active.phraseEndBar;
      const isNow = barNum === t.phraseBar;
      const isPassed = inSpan && barNum < t.phraseBar;
      const isCommit = Boolean(snap.queued) && barNum === commitTargetBar;

      const rSeg = radialSegs[i];
      rSeg.classList.toggle('in-span', inSpan);
      rSeg.classList.toggle('is-passed', isPassed);
      rSeg.classList.toggle('is-now', isNow);
      rSeg.classList.toggle('is-commit-bar', isCommit);

      const cell = barCells[i];
      cell.classList.toggle('in-span', inSpan);
      cell.classList.toggle('is-now', isNow);
      cell.classList.toggle('is-commit-end', isCommit);
    }
  }

  sm.subscribe(renderState);

  // Expose deterministic AI + Human parity API on window.ORBITAL_API
  window.ORBITAL_API = {
    getState: () => structuredClone(sm.getSnapshot()),
    setLeadArmed: (armed) => sm.setLeadArmed(armed),
    queueBank: (bankId, opts) => sm.queueBank(bankId, opts),
    queueEnergy: (energy) => sm.queueEnergy(energy),
    setPhraseSpan: (startBar, endBar) => sm.setPhraseSpan(startBar, endBar),
    setCommitPolicy: (policy) => sm.setCommitPolicy(policy),
    mutateNext: () => sm.mutateQueued(),
    setMacro: (key, val) => sm.setMacro(key, val),
    killAll: () => {
      sm.clearAllTension();
      midi.killAll();
      synth.silenceNow();
    }
  };

  await midi.initWebMidi();
  renderState();
  clock.start();
}

boot();
