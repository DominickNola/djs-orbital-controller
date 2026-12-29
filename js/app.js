import { OrbitalStateMachine, INESSA_DEMO_CHORDS } from './state-machine.js';
import { DjsMidiEngine } from './djs-midi-engine.js';
import { ProlinkPllClock } from './clock-pll.js';
import { OrbitalScoreRunner } from './score-runner.js';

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
  const wireTickerEl = document.getElementById('midi-wire-ticker');

  const midi = new DjsMidiEngine({
    onLog(msg, tone) {
      if (!wireTickerEl) return;
      wireTickerEl.textContent = msg;
      wireTickerEl.style.color =
        tone === 'cyan'
          ? '#62cdf5'
          : tone === 'red'
          ? '#f06565'
          : tone === 'acid'
          ? '#f7de59'
          : tone === 'hydra'
          ? '#c7a8ff'
          : '#f6b352';
    }
  });

  let renderScoreStrip = () => {};
  const scoreRunner = new OrbitalScoreRunner(sm, {
    onChange() {
      renderScoreStrip();
    }
  });

  let latestTelemetry = {
    bpm: contract.clock?.fallbackBpm || 127,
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
    bpm: contract.clock?.fallbackBpm || 127,
    phaseOffsetMs: contract.clock?.phaseOffsetMs ?? -4,
    scenePreCommitMs: contract.clock?.scenePreCommitMs ?? 35,

    onPreCommitScene({ finishingPhraseBar, preCommitPerfMs }) {
      if (!sm.shouldCommitOnBarBoundary(finishingPhraseBar)) return;
      const queuedBank = sm.getQueuedBank();
      if (queuedBank) {
        midi.sendSceneSelect(queuedBank.djsScene, preCommitPerfMs);
      }
    },

    onBarBoundary({ enteringPhraseBar, downbeatPerfMs }) {
      if (scoreRunner.running) {
        scoreRunner.onBarDownbeat();
        const curBank = sm.getActiveBank();
        if (curBank) midi.sendSceneSelect(curBank.djsScene, downbeatPerfMs);
        midi.sendCCBatch(sm.computeMacroCCPackets(), downbeatPerfMs);
        midi.sendTb03CCBatch(sm.computeTb03MacroCCPackets(), downbeatPerfMs);
        midi.sendHydraCCBatch(sm.computeHydraMacroCCPackets(), downbeatPerfMs);
        return;
      }

      const snap = sm.getSnapshot();
      const wrappedToPhraseStart = enteringPhraseBar === snap.active.phraseStartBar;
      const nextBarPolicy =
        snap.queued?.commitAt === 'next_bar' ||
        snap.tb03.queued?.commitAt === 'next_bar' ||
        snap.hydra.queued?.commitAt === 'next_bar';

      if ((snap.queued || snap.tb03.queued || snap.hydra.queued) && (nextBarPolicy || wrappedToPhraseStart)) {
        const result = sm.promoteQueued();
        if (result.djsPromoted && result.djsScene !== null) {
          midi.sendSceneSelect(result.djsScene, downbeatPerfMs);
          midi.sendCCBatch(sm.computeMacroCCPackets(), downbeatPerfMs);
        }
        if (result.tbPromoted) {
          midi.sendTb03CCBatch(sm.computeTb03MacroCCPackets(), downbeatPerfMs);
        }
        if (result.hydraPromoted) {
          midi.sendHydraCCBatch(sm.computeHydraMacroCCPackets(), downbeatPerfMs);
        }
      }
    },

    onStep({ stepInBar, phraseBar, absBeat, targetPerfMs, stepDurMs }) {
      scoreRunner.onStepTick({ stepInBar, absBeat });

      // Optional AI-Only 1-Sample Stereo Ghost Ping-Pong (CC 10 Pan + CC 21 Sample Start)
      const stepScoreCCs = sm.computeScoreStepCCPackets(stepInBar);
      if (stepScoreCCs.length > 0) {
        midi.sendCCBatch(stepScoreCCs, targetPerfMs);
      }

      // 1. Fire 16-Channel DJS-1000 Phrase Events (with Loopmasters microOffset & Groove Gravity)
      const djsEvents = sm.computeStepEvents(stepInBar, phraseBar, absBeat);
      for (const ev of djsEvents) {
        const microMs = (ev.microOffset || 0) * stepDurMs;
        const onPerfMs = targetPerfMs + microMs;
        midi.sendNote({
          channel: ev.channel,
          note: ev.note,
          velocity: ev.velocity,
          onPerfMs,
          durationMs: ev.durationMs
        });

        if (ev.subRetrigger32) {
          midi.sendNote({
            channel: ev.channel,
            note: ev.note,
            velocity: Math.min(127, ev.velocity + 6),
            onPerfMs: onPerfMs + stepDurMs * 0.5,
            durationMs: 32
          });
        }
      }

      // 2. Fire Monophonic Roland TB-03 Acid Event (Ch 2)
      const tbEv = sm.computeTb03StepEvent(stepInBar, phraseBar, absBeat, stepDurMs);
      if (tbEv) {
        const tbMicroMs = (tbEv.microOffset || 0) * stepDurMs;
        midi.sendTb03Step({
          channel: tbEv.channel,
          note: tbEv.note,
          velocity: tbEv.velocity,
          slide: tbEv.slide,
          onPerfMs: targetPerfMs + tbMicroMs,
          durationMs: tbEv.durationMs
        });
      }

      // 3. Fire Bi-Timbral ASM Hydrasynth Deluxe Events (Ch 3 LOWER + Ch 4 UPPER + 0xA0 Poly-Aftertouch!)
      const hydraEvents = sm.computeHydraStepEvents(stepInBar, phraseBar, absBeat, stepDurMs);
      for (const hyEv of hydraEvents) {
        const hyMicroMs = (hyEv.microOffset || 0) * stepDurMs;
        midi.sendHydraEvent(hyEv, targetPerfMs + hyMicroMs);
      }
    },

    onTelemetry(t) {
      latestTelemetry = t;
      renderTelemetry();
      if (scoreRunner.running) renderScoreStrip();
    }
  });

  // Listen passively to Inessa Harmonic Workstation ('inessa-state')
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
          const voicingPcs =
            barSlot?.voicingMidi?.map((m) => m % 12) || [k.tonicPc, (k.tonicPc + 3) % 12, (k.tonicPc + 7) % 12];
          sm.applyInessaHarmony({
            tonicPc: k.tonicPc,
            tonicName: k.tonicName,
            mode: k.mode,
            voicingPcs,
            voicingMidi: barSlot?.voicingMidi || null,
            label: `${k.tonicName}${k.mode === 'minor' ? 'm' : ''} ${barSlot?.roman || ''}`.trim()
          });
        }
      };
      inessaCh.postMessage({ kind: 'REQUEST_STATE' });
    } catch {}
  }

  // Listen passively to Companion Loopmasters Crate Miner App ('orbital-crate')
  let crateBus = null;
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      crateBus = new BroadcastChannel('orbital-crate');
      crateBus.onmessage = (ev) => {
        const msg = ev.data;
        if (msg?.kind === 'PING_ORBITAL') {
          document.getElementById('dot-crate-bus').className = 'status-dot dot-green';
          crateBus.postMessage({
            kind: 'ORBITAL_READY',
            schemaVersion: '2.3',
            activeCrate: sm.getSnapshot().crateName
          });
        } else if (msg?.kind === 'LOAD_CRATE' && msg.crate) {
          const res = sm.loadCrate(msg.crate);
          document.getElementById('dot-crate-bus').className = res.ok ? 'status-dot dot-green' : 'status-dot';
          crateBus.postMessage({ kind: 'CRATE_LOADED', ...res });
        } else if (msg?.kind === 'LOAD_SCORE' && msg.score) {
          const res = scoreRunner.loadScore(msg.score);
          crateBus.postMessage({ kind: 'SCORE_LOADED', ...res });
        }
      };
      crateBus.postMessage({ kind: 'ORBITAL_READY', schemaVersion: '2.3', activeCrate: sm.getSnapshot().crateName });
    } catch {}
  }

  // ==================== 3-WAY DECK FLIP TABS & HARDWARE HEADER CONTROLS ====================
  const chassisEl = document.getElementById('chassis');
  const tabDjs = document.getElementById('tab-deck-djs');
  const tabTb03 = document.getElementById('tab-deck-tb03');
  const tabHydra = document.getElementById('tab-deck-hydra');

  tabDjs.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    sm.setViewDeck('djs');
  });
  tabTb03.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    sm.setViewDeck('tb03');
  });
  tabHydra.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    sm.setViewDeck('hydra');
  });

  document.getElementById('btn-tb03-enable').addEventListener('click', () => {
    const next = !sm.getSnapshot().tb03.enabled;
    sm.setTb03Enabled(next);
    if (!next) midi.silenceTb03();
  });

  document.getElementById('btn-hydra-enable').addEventListener('click', () => {
    const next = !sm.getSnapshot().hydra.enabled;
    sm.setHydraEnabled(next);
    if (!next) midi.silenceHydra();
  });

  document.getElementById('btn-hydra-handsfree').addEventListener('click', () => {
    const next = !sm.getSnapshot().hydra.upperHandsFree;
    sm.setHydraUpperHandsFree(next);
    if (next) midi.silenceHydra();
  });

  document.getElementById('btn-tb03-couple').addEventListener('click', () => {
    sm.setTb03Coupled(!sm.getSnapshot().tb03.coupledToDjs);
  });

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
    path.addEventListener('pointerdown', (e) => {
      e.preventDefault();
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

  // 16-Segment Radial Ring:
  // - DJS mode: 16 phrase bars
  // - TB-03 mode: 16-step Accent / Slide / Mute pips
  // - HYDRA mode: 16-step 0xA0 Poly-Aftertouch / Chord Stab / Mute pips
  const radialGroup = document.getElementById('radial-bar-segments');
  const radialSegs = [];
  for (let i = 0; i < 16; i++) {
    const segStart = i * 22.5 + 1.4;
    const segEnd = (i + 1) * 22.5 - 1.4;
    const seg = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    seg.setAttribute('d', describeAnnularSector(CX, CY, 114, 138, segStart, segEnd));
    seg.setAttribute('class', 'radial-seg');
    seg.addEventListener('pointerdown', (ev) => {
      const deck = sm.getSnapshot().viewDeck;
      if (deck === 'djs') return;
      ev.preventDefault();
      ev.stopPropagation();
      if (deck === 'tb03') sm.cycleTb03StepMod(i);
      else if (deck === 'hydra') sm.cycleHydraStepMod(i);
    });
    radialGroup.appendChild(seg);
    radialSegs.push(seg);
  }

  // Left & Right Curved Macro Arcs
  const R_MACRO = 256;
  const LEFT_MIN_DEG = 222;
  const LEFT_MAX_DEG = 318;
  const RIGHT_MIN_DEG = 138;
  const RIGHT_MAX_DEG = 42;

  document.getElementById('arc-left-track').setAttribute('d', describeArc(CX, CY, R_MACRO, LEFT_MIN_DEG, LEFT_MAX_DEG));
  document.getElementById('arc-left-hit').setAttribute('d', describeArc(CX, CY, R_MACRO, LEFT_MIN_DEG, LEFT_MAX_DEG));
  document.getElementById('arc-right-track').setAttribute('d', describeArc(CX, CY, R_MACRO, RIGHT_MAX_DEG, RIGHT_MIN_DEG));
  document.getElementById('arc-right-hit').setAttribute('d', describeArc(CX, CY, R_MACRO, RIGHT_MAX_DEG, RIGHT_MIN_DEG));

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
    return {
      x: (clientX - rect.left) * (680 / rect.width),
      y: (clientY - rect.top) * (560 / rect.height)
    };
  }

  function bindDeckAwareArc(hitEl, side) {
    let lastTapMs = 0;
    const topY = polarToCartesian(CX, CY, R_MACRO, side === 'left' ? LEFT_MAX_DEG : RIGHT_MAX_DEG).y;
    const botY = polarToCartesian(CX, CY, R_MACRO, side === 'left' ? LEFT_MIN_DEG : RIGHT_MIN_DEG).y;

    const getKeyAndDefault = () => {
      const deck = sm.getSnapshot().viewDeck;
      if (deck === 'tb03') {
        return side === 'left' ? { key: 'rubberScream', def: 0.36 } : { key: 'tightEcho', def: 0.28 };
      }
      if (deck === 'hydra') {
        return side === 'left' ? { key: 'cloudSpace', def: 0.42 } : { key: 'phazBite', def: 0.30 };
      }
      return side === 'left' ? { key: 'pocketAir', def: 0.48 } : { key: 'darkBite', def: 0.50 };
    };

    const updateFromEvent = (ev) => {
      scoreRunner.notifyHumanTouch(sm.getSnapshot().viewDeck);
      const pt = clientToSvgPoint(ev.clientX, ev.clientY);
      let norm = 1 - Math.max(0, Math.min(1, (pt.y - topY) / (botY - topY)));
      const { key } = getKeyAndDefault();
      if (key === 'darkBite' && Math.abs(norm - 0.5) < 0.035) norm = 0.5;
      sm.setMacro(key, norm);
    };

    hitEl.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      const now = Date.now();
      const { key, def } = getKeyAndDefault();
      if (now - lastTapMs < 280) {
        scoreRunner.notifyHumanTouch(sm.getSnapshot().viewDeck);
        sm.setMacro(key, def);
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

  bindDeckAwareArc(document.getElementById('arc-left-hit'), 'left');
  bindDeckAwareArc(document.getElementById('arc-right-hit'), 'right');

  // Core X-Y Vector Pad:
  // - DJS mode:   X = Swing (50%..68%),         Y = Warp (CC 21/23/61)
  // - TB-03 mode: X = Cutoff (CC 74),           Y = Resonance (CC 71)
  // - HYDRA mode: X = Macro 1 WaveScan (CC 16), Y = Macro 2 Mutant FM (CC 17)
  const corePad = document.getElementById('core-xy-pad');
  const updateCoreXY = (ev) => {
    const deck = sm.getSnapshot().viewDeck;
    scoreRunner.notifyHumanTouch(deck);
    const pt = clientToSvgPoint(ev.clientX, ev.clientY);
    const normX = Math.max(0, Math.min(1, ((pt.x - CX) / 78 + 1) * 0.5));
    const normY = Math.max(0, Math.min(1, ((CY - pt.y) / 78 + 1) * 0.5));
    if (deck === 'tb03') {
      sm.setMacro('cutoff', normX);
      sm.setMacro('resonance', normY);
    } else if (deck === 'hydra') {
      sm.setMacro('waveScan', normX);
      sm.setMacro('mutantGrit', normY);
    } else {
      sm.setMacro('swing', 0.5 + normX * 0.18);
      sm.setMacro('warp', normY);
    }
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
    const snap = sm.getSnapshot();
    const cur =
      snap.viewDeck === 'tb03'
        ? snap.tb03.macros.mode
        : snap.viewDeck === 'hydra'
        ? snap.hydra.macros.mode
        : snap.macros.mode;
    sm.setMacroMode(cur === 'spring' ? 'latch' : 'spring');
  });

  // ==================== LEFT & RIGHT BANK WINGS (DYNAMIC PER DECK & CRATE) ====================
  const backListEl = document.getElementById('back-bank-list');
  const leadListEl = document.getElementById('lead-bank-list');
  let renderedDeck = null;
  let renderedRevision = -1;
  const bankButtons = new Map();

  function rebuildWingButtons(deck, revision) {
    renderedDeck = deck;
    renderedRevision = revision;
    backListEl.innerHTML = '';
    leadListEl.innerHTML = '';
    bankButtons.clear();

    const list =
      deck === 'tb03'
        ? sm.contract.tb03?.banks || []
        : deck === 'hydra'
        ? sm.contract.hydra?.banks || []
        : sm.contract.banks;

    document.getElementById('wing-back-title').textContent =
      deck === 'tb03' ? 'BACK ACID' : deck === 'hydra' ? 'BACK HYDRA' : 'BACK BANKS';
    document.getElementById('wing-back-sub').textContent =
      deck === 'tb03'
        ? 'PATTERNS 01–05 · TUCKED POCKET'
        : deck === 'hydra'
        ? 'CH3 LOWER · INESSA PADS & DUB STABS'
        : 'SCENES 01–05 · ACCOMPANIMENT POCKET';
    document.getElementById('wing-lead-title').textContent =
      deck === 'tb03' ? 'LEAD ACID' : deck === 'hydra' ? 'LEAD HYDRA' : 'LEAD TAKEOVER';
    document.getElementById('wing-lead-sub').textContent =
      deck === 'tb03'
        ? 'PATTERNS 11–15 · FULL 303 SCREAM'
        : deck === 'hydra'
        ? 'CH3+CH4 BI-TIMBRAL · MUTANT + POLY-AT'
        : 'SCENES 11–15 · FULL KICK & SUB STEMS';

    for (const bank of list) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'bank-pad';
      const code = bank.code || String((bank.djsScene ?? 0) + 1).padStart(2, '0');
      const tag =
        deck === 'tb03'
          ? `303 #${code}`
          : deck === 'hydra'
          ? bank.upperHandsFree
            ? `HYD #${code} · LIVE KEYS`
            : `HYD #${code}`
          : `SCENE ${String((bank.djsScene ?? 0) + 1).padStart(2, '0')}`;
      btn.innerHTML = `
        <span class="bank-pad-top">
          <span>${tag}</span>
          <span>${bank.role.toUpperCase()}</span>
        </span>
        <span class="bank-pad-name">${code} ${bank.name}</span>
        <span class="bank-pad-sub">${bank.subtitle || bank.palette || ''}</span>
      `;
      btn.addEventListener('pointerdown', (ev) => {
        ev.preventDefault();
        const res =
          deck === 'tb03'
            ? sm.queueTb03Bank(bank.bankId)
            : deck === 'hydra'
            ? sm.queueHydraBank(bank.bankId)
            : sm.queueBank(bank.bankId);
        if (!res.accepted && res.reason === 'LEAD_LOCKED') {
          const armBtn = document.getElementById('btn-arm-lead');
          armBtn.classList.remove('shake-reject');
          void armBtn.offsetWidth;
          armBtn.classList.add('shake-reject');
        }
      });

      if (bank.role === 'back') backListEl.appendChild(btn);
      else leadListEl.appendChild(btn);
      bankButtons.set(bank.bankId, btn);
    }
  }

  // ==================== 16-BAR MULTI-TOUCH PHRASE SPAN STRIP ====================
  const barStripEl = document.getElementById('phrase-bar-strip');
  const barCells = [];
  const activeBarPointers = new Map();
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
    barStripEl.setPointerCapture(ev.pointerId);
    const b = barFromClientPoint(ev.clientX, ev.clientY);
    activeBarPointers.set(ev.pointerId, b);

    if (activeBarPointers.size >= 2) {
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

  // ==================== TENSION TRIGGERS ====================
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
    midi.silenceTb03();
    midi.silenceHydra();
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

  // ==================== HEADER, SCORE STRIP & FOOTER CONTROLS ====================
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
    scoreRunner.stop();
    sm.clearAllTension();
    midi.killAll();
  });

  document.getElementById('btn-play-toggle').addEventListener('click', () => {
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

  document.getElementById('btn-midi-djs').addEventListener('click', async () => {
    if (!midi.access) await midi.initWebMidi();
    else midi.cyclePort('djs');
  });

  document.getElementById('btn-midi-tb03').addEventListener('click', async () => {
    if (!midi.access) await midi.initWebMidi();
    else midi.cyclePort('tb03');
  });

  document.getElementById('btn-midi-hydra').addEventListener('click', async () => {
    if (!midi.access) await midi.initWebMidi();
    else midi.cyclePort('hydra');
  });

  midi.onStatusChange = (st) => {
    const dotDjs = document.getElementById('dot-midi-djs');
    const lblDjs = document.getElementById('label-midi-djs');
    const dotTb = document.getElementById('dot-midi-tb03');
    const lblTb = document.getElementById('label-midi-tb03');
    const dotHy = document.getElementById('dot-midi-hydra');
    const lblHy = document.getElementById('label-midi-hydra');

    if (st.selectedPortName) {
      dotDjs.className = 'status-dot dot-green';
      lblDjs.textContent = `DJS: ${st.selectedPortName.slice(0, 11).toUpperCase()}`;
    } else {
      dotDjs.className = 'status-dot';
      lblDjs.textContent = st.webMidiSupported ? 'DJS MIDI' : 'DJS: NO MIDI';
    }

    if (st.selectedTb03PortName) {
      dotTb.className = 'status-dot dot-green';
      lblTb.textContent = `303: ${st.selectedTb03PortName.slice(0, 11).toUpperCase()}`;
    } else {
      dotTb.className = 'status-dot';
      lblTb.textContent = st.webMidiSupported ? 'TB-03 MIDI' : '303: NO MIDI';
    }

    if (st.selectedHydraPortName) {
      dotHy.className = 'status-dot dot-green';
      lblHy.textContent = `HYD: ${st.selectedHydraPortName.slice(0, 11).toUpperCase()}`;
    } else {
      dotHy.className = 'status-dot';
      lblHy.textContent = st.webMidiSupported ? 'HYDRA MIDI' : 'HYD: NO MIDI';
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

  // ==================== COLLAPSIBLE TRACK SCORE RUNNER & MP4 CUE EXPORT ====================
  const scoreStripEl = document.getElementById('score-strip');
  const btnToggleScore = document.getElementById('btn-toggle-score');
  const scoreChaptersEl = document.getElementById('score-chapters');
  const inputScoreFile = document.getElementById('input-score-file');
  let renderedScoreId = null;
  let chapterButtons = [];

  function setScoreStripOpen(open) {
    scoreStripEl.hidden = !open;
    chassisEl.classList.toggle('has-score-strip', open);
    btnToggleScore.setAttribute('aria-expanded', String(open));
    renderScoreStrip();
  }

  btnToggleScore.addEventListener('click', () => {
    setScoreStripOpen(scoreStripEl.hidden);
  });

  function rebuildScoreChapters() {
    renderedScoreId = scoreRunner.score.scoreId || scoreRunner.score.title;
    scoreChaptersEl.innerHTML = '';
    chapterButtons = [];
    scoreRunner.score.chapters.forEach((ch, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chapter-pill';
      const len = ch.endBar - ch.startBar + 1;
      btn.textContent = `${ch.code}. ${ch.name} (${len}B)`;
      btn.addEventListener('click', () => {
        if (!scoreRunner.running) {
          clock.setBpm(scoreRunner.score.bpm || 127);
          clock.resyncToBarOne();
          clock.setPlaying(true);
        }
        scoreRunner.jumpToChapter(idx);
      });
      scoreChaptersEl.appendChild(btn);
      chapterButtons.push(btn);
    });
  }

  document.getElementById('btn-score-run').addEventListener('click', () => {
    if (scoreRunner.running) {
      scoreRunner.stop();
      midi.killAll();
    } else {
      clock.setBpm(scoreRunner.score.bpm || 127);
      clock.resyncToBarOne();
      clock.setPlaying(true);
      scoreRunner.start(0);
      const curBank = sm.getActiveBank();
      if (curBank) midi.sendSceneSelect(curBank.djsScene);
      midi.sendCCBatch(sm.computeMacroCCPackets());
      midi.sendTb03CCBatch(sm.computeTb03MacroCCPackets());
      midi.sendHydraCCBatch(sm.computeHydraMacroCCPackets());
    }
  });

  document.getElementById('btn-score-hold').addEventListener('click', () => {
    scoreRunner.setHoldChapter(!scoreRunner.holdChapter);
  });

  document.getElementById('btn-score-load').addEventListener('click', () => {
    inputScoreFile.value = '';
    inputScoreFile.click();
  });

  document.getElementById('btn-score-cues').addEventListener('click', () => {
    const cues = scoreRunner.generateProlinkCueSheet();
    const blob = new Blob([JSON.stringify(cues, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${cues.scoreId || 'orbital-track'}.prolink-cues.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  });

  renderScoreStrip = () => {
    const st = scoreRunner.getStatus();
    if (renderedScoreId !== (scoreRunner.score.scoreId || scoreRunner.score.title)) {
      rebuildScoreChapters();
    }
    const dotScore = document.getElementById('dot-score-active');
    dotScore.className = st.running ? 'status-dot dot-green' : 'status-dot';
    document.getElementById('label-score-toggle').textContent = st.running
      ? `SCORE: ${st.chapter.code} ${String(st.scoreBar).padStart(3, '0')}/${st.totalBars}`
      : `SCORE ${scoreStripEl.hidden ? '▾' : '▴'}`;

    const runBtn = document.getElementById('btn-score-run');
    runBtn.textContent = st.running ? '■ STOP SCORE' : '▶ RUN SCORE';
    runBtn.classList.toggle('is-running', st.running);

    const holdBtn = document.getElementById('btn-score-hold');
    holdBtn.textContent = st.holdChapter ? 'HOLD: ON' : 'HOLD: OFF';
    holdBtn.classList.toggle('is-held', st.holdChapter);

    document.getElementById('score-title-label').textContent = st.title;
    document.getElementById('score-time-label').textContent =
      `BAR ${String(st.scoreBar).padStart(3, '0')}/${st.totalBars} · ${st.elapsedTimecode}`;

    chapterButtons.forEach((btn, idx) => {
      btn.classList.toggle('is-active', st.running && st.activeChapterIdx === idx);
      btn.classList.toggle('is-queued', st.queuedChapterIdx === idx);
    });
  };

  // Crate & Score File Picker + Smart Drag-and-Drop JSON Receiver
  const inputCrateFile = document.getElementById('input-crate-file');
  async function ingestJsonFile(file) {
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed.chapters)) {
        scoreRunner.loadScore(parsed);
        setScoreStripOpen(true);
      } else {
        sm.loadCrate(parsed);
      }
    } catch {}
  }

  document.getElementById('btn-load-crate').addEventListener('click', () => {
    inputCrateFile.value = '';
    inputCrateFile.click();
  });
  inputCrateFile.addEventListener('change', () => ingestJsonFile(inputCrateFile.files?.[0]));
  inputScoreFile.addEventListener('change', () => ingestJsonFile(inputScoreFile.files?.[0]));

  window.addEventListener('dragover', (ev) => {
    ev.preventDefault();
    chassisEl.classList.add('is-drop-target');
  });
  window.addEventListener('dragleave', () => chassisEl.classList.remove('is-drop-target'));
  window.addEventListener('drop', (ev) => {
    ev.preventDefault();
    chassisEl.classList.remove('is-drop-target');
    ingestJsonFile(ev.dataTransfer?.files?.[0]);
  });

  // ==================== REACTIVE RENDER LOOP ====================
  function renderState() {
    const snap = sm.getSnapshot();
    const deck = snap.viewDeck;
    const isTb = deck === 'tb03';
    const isHy = deck === 'hydra';

    chassisEl.dataset.deck = deck;
    tabDjs.classList.toggle('is-selected', deck === 'djs');
    tabDjs.setAttribute('aria-selected', String(deck === 'djs'));
    tabTb03.classList.toggle('is-selected', isTb);
    tabTb03.setAttribute('aria-selected', String(isTb));
    tabHydra.classList.toggle('is-selected', isHy);
    tabHydra.setAttribute('aria-selected', String(isHy));
    document.getElementById('label-crate-name').textContent = `CRATE: ${snap.crateName}`;

    if (renderedDeck !== deck || renderedRevision !== snap.crateRevision) {
      rebuildWingButtons(deck, snap.crateRevision);
    }

    // Push deduplicated CCs across all 3 hardware machines (DJS-1000 + TB-03 + Hydrasynth Deluxe)
    clock.setPhraseWindow(snap.active.phraseStartBar, snap.active.phraseEndBar);
    clock.setSwing(snap.macros.swing);
    midi.sendCCBatch(sm.computeMacroCCPackets());
    midi.sendTb03CCBatch(sm.computeTb03MacroCCPackets());
    midi.sendHydraCCBatch(sm.computeHydraMacroCCPackets());

    // Persistent TB-03 & Hydrasynth Status Pills
    const tbBtn = document.getElementById('btn-tb03-enable');
    const tbDot = document.getElementById('dot-tb03-active');
    tbBtn.classList.toggle('pill-acid', snap.tb03.enabled);
    tbDot.classList.toggle('dot-acid', snap.tb03.enabled);
    document.getElementById('label-tb03-enable').textContent = snap.tb03.enabled ? '303: ON' : '303: MUTE';

    const hyBtn = document.getElementById('btn-hydra-enable');
    const hyDot = document.getElementById('dot-hydra-active');
    hyBtn.classList.toggle('pill-hydra', snap.hydra.enabled);
    hyDot.classList.toggle('dot-hydra', snap.hydra.enabled);
    document.getElementById('label-hydra-enable').textContent = snap.hydra.enabled ? 'HYD: ON' : 'HYD: MUTE';

    const hfBtn = document.getElementById('btn-hydra-handsfree');
    hfBtn.classList.toggle('pill-hydra', snap.hydra.upperHandsFree);
    document.getElementById('label-hydra-handsfree').textContent = snap.hydra.upperHandsFree ? 'UPR: LIVE KEYS' : 'UPR: SEQ';

    const coupleBtn = document.getElementById('btn-tb03-couple');
    coupleBtn.classList.toggle('pill-acid', snap.tb03.coupledToDjs);
    document.getElementById('label-tb03-couple').textContent = snap.tb03.coupledToDjs ? 'COUPLE: ON' : 'COUPLE: OFF';

    // Top Header Active / Queued for Focused Deck
    const activeObj = isTb ? snap.tb03.active : isHy ? snap.hydra.active : snap.active;
    const queuedObj = isTb ? snap.tb03.queued : isHy ? snap.hydra.queued : snap.queued;
    const activeBank = isTb ? sm.getActiveTb03Bank() : isHy ? sm.getActiveHydraBank() : sm.getActiveBank();
    const queuedBank = isTb ? sm.getQueuedTb03Bank() : isHy ? sm.getQueuedHydraBank() : sm.getQueuedBank();

    const deckPrefix = isTb ? '303 ' : isHy ? 'HYD ' : '';
    const mutTagA = activeObj.mutationIdx > 0 ? ` · V${activeObj.mutationIdx}` : '';
    document.getElementById('active-groove-label').textContent =
      `${deckPrefix}${activeBank.code} ${activeBank.name} // ${activeObj.energy.toUpperCase()}${mutTagA}`;

    const qLabel = document.getElementById('queued-groove-label');
    if (queuedBank && queuedObj) {
      const mutTagQ = queuedObj.mutationIdx > 0 ? ` · V${queuedObj.mutationIdx}` : '';
      qLabel.textContent = `${deckPrefix}${queuedBank.code} ${queuedBank.name} // ${queuedObj.energy.toUpperCase()}${mutTagQ}`;
      qLabel.style.opacity = '1';
    } else {
      qLabel.textContent = 'LOCKED TO ACTIVE';
      qLabel.style.opacity = '0.55';
    }

    // Safety Arm Lead Switch & Wing
    const armSwitch = document.getElementById('btn-arm-lead');
    const leadWing = document.getElementById('wing-lead-panel');
    const leadUnlocked = snap.leadArmed || activeObj.role === 'lead';
    armSwitch.classList.toggle('is-armed', snap.leadArmed);
    armSwitch.setAttribute('aria-pressed', String(snap.leadArmed));
    document.getElementById('arm-status-text').textContent = snap.leadArmed ? '[ARMED]' : '[LOCKED]';
    leadWing.classList.toggle('is-locked', !leadUnlocked);
    leadWing.classList.toggle('is-armed', leadUnlocked);
    document.getElementById('lead-wing-badge').textContent = leadUnlocked ? 'ARMED' : 'LOCKED';

    for (const [id, btn] of bankButtons.entries()) {
      btn.classList.toggle('is-active', activeObj.bankId === id);
      btn.classList.toggle('is-queued', queuedObj?.bankId === id);
    }

    for (const [energy, nodes] of energyNodes.entries()) {
      const isAct = activeObj.energy === energy;
      const isQ = Boolean(queuedObj && queuedObj.energy === energy);
      nodes.path.classList.toggle('is-active', isAct);
      nodes.path.classList.toggle('is-queued', !isAct && isQ);
      nodes.text.classList.toggle('is-active', isAct);
      nodes.text.classList.toggle('is-queued', !isAct && isQ);
    }

    // Macro Arcs + Core X-Y per Deck
    document.getElementById('hub-subtitle').textContent = isTb
      ? 'BPM · TB-03 RING = ACC/SLD'
      : isHy
      ? 'BPM · HYDRA RING = POLY-AT'
      : 'BPM · DJS-1000 DECK';
    detentLine.style.display = deck === 'djs' ? '' : 'none';

    if (isTb) {
      const tbm = snap.tb03.macros;
      document.getElementById('title-macro-left').textContent = 'RUBBER ↔ SCREAM';
      document.getElementById('label-pocket-val').textContent = `OD ${Math.round(tbm.rubberScream * 100)}%`;
      const leftAngle = LEFT_MIN_DEG + tbm.rubberScream * (LEFT_MAX_DEG - LEFT_MIN_DEG);
      document.getElementById('arc-left-fill').setAttribute(
        'd',
        describeArc(CX, CY, R_MACRO, LEFT_MIN_DEG, Math.max(LEFT_MIN_DEG + 0.5, leftAngle))
      );
      const lThumb = polarToCartesian(CX, CY, R_MACRO, leftAngle);
      document.getElementById('knob-left').setAttribute('cx', lThumb.x.toFixed(1));
      document.getElementById('knob-left').setAttribute('cy', lThumb.y.toFixed(1));

      document.getElementById('title-macro-right').textContent = 'TIGHT ↔ DUB ECHO';
      document.getElementById('label-bite-val').textContent = `DLY ${Math.round(tbm.tightEcho * 100)}%`;
      const rightAngle = RIGHT_MIN_DEG + tbm.tightEcho * (RIGHT_MAX_DEG - RIGHT_MIN_DEG);
      document.getElementById('arc-right-fill').setAttribute(
        'd',
        describeArc(CX, CY, R_MACRO, Math.min(RIGHT_MIN_DEG - 0.5, rightAngle), RIGHT_MIN_DEG)
      );
      const rThumb = polarToCartesian(CX, CY, R_MACRO, rightAngle);
      document.getElementById('knob-right').setAttribute('cx', rThumb.x.toFixed(1));
      document.getElementById('knob-right').setAttribute('cy', rThumb.y.toFixed(1));

      const curX = CX + (tbm.cutoff * 2 - 1) * 62;
      const curY = CY - (tbm.resonance * 2 - 1) * 62;
      document.getElementById('xy-cursor-halo').setAttribute('cx', curX.toFixed(1));
      document.getElementById('xy-cursor-halo').setAttribute('cy', curY.toFixed(1));
      document.getElementById('xy-cursor-dot').setAttribute('cx', curX.toFixed(1));
      document.getElementById('xy-cursor-dot').setAttribute('cy', curY.toFixed(1));
      document.getElementById('hub-xy-label').textContent =
        `CUT ${Math.round(tbm.cutoff * 127)} · RESO ${Math.round(tbm.resonance * 127)}`;
      document.getElementById('label-macro-mode').textContent = `[${tbm.mode.toUpperCase()}]`;
    } else if (isHy) {
      const hym = snap.hydra.macros;
      document.getElementById('title-macro-left').textContent = 'CLOUD ↔ BLOOM';
      document.getElementById('label-pocket-val').textContent = `M3 ${Math.round(hym.cloudSpace * 100)}%`;
      const leftAngle = LEFT_MIN_DEG + hym.cloudSpace * (LEFT_MAX_DEG - LEFT_MIN_DEG);
      document.getElementById('arc-left-fill').setAttribute(
        'd',
        describeArc(CX, CY, R_MACRO, LEFT_MIN_DEG, Math.max(LEFT_MIN_DEG + 0.5, leftAngle))
      );
      const lThumb = polarToCartesian(CX, CY, R_MACRO, leftAngle);
      document.getElementById('knob-left').setAttribute('cx', lThumb.x.toFixed(1));
      document.getElementById('knob-left').setAttribute('cy', lThumb.y.toFixed(1));

      document.getElementById('title-macro-right').textContent = 'WARM ↔ PHAZ BITE';
      document.getElementById('label-bite-val').textContent = `M4 ${Math.round(hym.phazBite * 100)}%`;
      const rightAngle = RIGHT_MIN_DEG + hym.phazBite * (RIGHT_MAX_DEG - RIGHT_MIN_DEG);
      document.getElementById('arc-right-fill').setAttribute(
        'd',
        describeArc(CX, CY, R_MACRO, Math.min(RIGHT_MIN_DEG - 0.5, rightAngle), RIGHT_MIN_DEG)
      );
      const rThumb = polarToCartesian(CX, CY, R_MACRO, rightAngle);
      document.getElementById('knob-right').setAttribute('cx', rThumb.x.toFixed(1));
      document.getElementById('knob-right').setAttribute('cy', rThumb.y.toFixed(1));

      const curX = CX + (hym.waveScan * 2 - 1) * 62;
      const curY = CY - (hym.mutantGrit * 2 - 1) * 62;
      document.getElementById('xy-cursor-halo').setAttribute('cx', curX.toFixed(1));
      document.getElementById('xy-cursor-halo').setAttribute('cy', curY.toFixed(1));
      document.getElementById('xy-cursor-dot').setAttribute('cx', curX.toFixed(1));
      document.getElementById('xy-cursor-dot').setAttribute('cy', curY.toFixed(1));
      document.getElementById('hub-xy-label').textContent =
        `M1 SCAN ${Math.round(hym.waveScan * 127)} · M2 FM ${Math.round(hym.mutantGrit * 127)}`;
      document.getElementById('label-macro-mode').textContent = `[${hym.mode.toUpperCase()}]`;
    } else {
      document.getElementById('title-macro-left').textContent = 'POCKET ↔ AIR';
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

      document.getElementById('title-macro-right').textContent = 'DARK ↔ BITE';
      const db = snap.macros.darkBite;
      const rightAngle = RIGHT_MIN_DEG + db * (RIGHT_MAX_DEG - RIGHT_MIN_DEG);
      document.getElementById('arc-right-fill').setAttribute(
        'd',
        describeArc(CX, CY, R_MACRO, Math.min(90, rightAngle), Math.max(90.4, rightAngle))
      );
      const rightThumb = polarToCartesian(CX, CY, R_MACRO, rightAngle);
      document.getElementById('knob-right').setAttribute('cx', rightThumb.x.toFixed(1));
      document.getElementById('knob-right').setAttribute('cy', rightThumb.y.toFixed(1));
      const signedBite = (db - 0.5) * 2;
      document.getElementById('label-bite-val').textContent =
        `${signedBite >= 0 ? '+' : ''}${signedBite.toFixed(2)}`;

      const swingNorm = (snap.macros.swing - 0.5) / 0.18;
      const curX = CX + (swingNorm * 2 - 1) * 62;
      const curY = CY - (snap.macros.warp * 2 - 1) * 62;
      document.getElementById('xy-cursor-halo').setAttribute('cx', curX.toFixed(1));
      document.getElementById('xy-cursor-halo').setAttribute('cy', curY.toFixed(1));
      document.getElementById('xy-cursor-dot').setAttribute('cx', curX.toFixed(1));
      document.getElementById('xy-cursor-dot').setAttribute('cy', curY.toFixed(1));
      document.getElementById('hub-xy-label').textContent =
        `WARP ${Math.round(snap.macros.warp * 100)}% · SWING ${Math.round(snap.macros.swing * 100)}%`;
      document.getElementById('label-macro-mode').textContent = `[${snap.macros.mode.toUpperCase()}]`;
    }

    const hTag =
      snap.harmonicMode === 'follow_chord' ? 'CHORD' : snap.harmonicMode === 'tonic' ? 'TONIC' : 'FIXED';
    document.getElementById('btn-harmonic-mode').textContent = `INESSA: ${snap.chordLabel} [${hTag}]`;

    const spanLen = snap.active.phraseEndBar - snap.active.phraseStartBar + 1;
    document.getElementById('phrase-span-readout').textContent =
      `[BAR ${String(snap.active.phraseStartBar).padStart(2, '0')}–${String(snap.active.phraseEndBar).padStart(2, '0')} · ${spanLen}B]`;
    document.getElementById('label-commit-policy').textContent =
      snap.commitPolicy === 'next_bar' ? 'NEXT BAR' : 'PHRASE';

    document.querySelectorAll('.stem-btn').forEach((btn) => {
      const s = btn.dataset.stem;
      btn.classList.toggle('is-muted', Boolean(snap.stemMutes[s]));
    });
    document.getElementById('val-density').textContent = `${Math.round(snap.controls.densityScale * 100)}%`;
    document.getElementById('val-velocity').textContent = String(snap.controls.velocityCeiling);

    btnRatchet.classList.toggle('is-engaged', snap.tension.ratchetHeld);
    document.getElementById('meta-ratchet').textContent = snap.tension.ratchetHeld
      ? snap.tension.ratchetIntensity >= 0.52
        ? '1/32 BUZZ + PITCH UP'
        : '1/16 ROLL ACTIVE'
      : 'HOLD & SLIDE RIGHT';

    renderScoreStrip();
    renderTelemetry();
  }

  function renderTelemetry() {
    const snap = sm.getSnapshot();
    const deck = snap.viewDeck;
    const isTb = deck === 'tb03';
    const isHy = deck === 'hydra';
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

    document.getElementById('hub-bar').textContent = scoreRunner.running
      ? `SCORE ${String(scoreRunner.scoreBar).padStart(3, '0')} / ${scoreRunner.score.totalBars}`
      : `BAR ${String(t.phraseBar).padStart(2, '0')} / ${String(snap.active.phraseEndBar).padStart(2, '0')}`;

    const pips = document.querySelectorAll('#hub-beat-pips .beat-pip');
    pips.forEach((pip, idx) => pip.classList.toggle('pip-active', idx + 1 === t.beatInBar));

    const anyQueued = snap.queued || snap.tb03.queued || snap.hydra.queued;
    const countdownEl = document.getElementById('countdown-label');
    if (scoreRunner.running) {
      const st = scoreRunner.getStatus();
      countdownEl.textContent = `${st.chapter.code}. ${st.chapter.name} · ${st.elapsedTimecode}`;
    } else if (anyQueued) {
      const commitAt = anyQueued.commitAt;
      const barsLeft = commitAt === 'next_bar' ? 0 : Math.max(0, snap.active.phraseEndBar - t.phraseBar);
      const beatsLeft = Math.max(1, 5 - t.beatInBar);
      countdownEl.textContent = `COMMIT IN ${String(barsLeft).padStart(2, '0')}B : ${beatsLeft}B`;
    } else {
      countdownEl.textContent = `LOOPING BARS ${String(snap.active.phraseStartBar).padStart(2, '0')}–${String(snap.active.phraseEndBar).padStart(2, '0')}`;
    }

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
      : '4-BAR AUTO DROP';

    const commitTargetBar =
      anyQueued?.commitAt === 'next_bar' ? t.phraseBar : snap.active.phraseEndBar;
    const tbBank = sm.getActiveTb03Bank();
    const tbStepsByIdx = new Map((tbBank?.steps || []).map((s) => [s.step, s]));
    const hyBank = sm.getActiveHydraBank();
    const hyStepsByIdx = new Map();
    for (const s of hyBank?.steps || []) {
      if (!hyStepsByIdx.has(s.step) || s.mode === 'poly_at') hyStepsByIdx.set(s.step, s);
    }

    for (let i = 0; i < 16; i++) {
      const barNum = i + 1;
      const inSpan = barNum >= snap.active.phraseStartBar && barNum <= snap.active.phraseEndBar;
      const isBarNow = barNum === t.phraseBar;
      const isCommit = Boolean(anyQueued) && barNum === commitTargetBar;

      const cell = barCells[i];
      cell.classList.toggle('in-span', inSpan);
      cell.classList.toggle('is-now', isBarNow);
      cell.classList.toggle('is-commit-end', isCommit);

      const rSeg = radialSegs[i];
      if (isTb) {
        const mod = snap.tb03.stepMods[i];
        const baseStep = tbStepsByIdx.get(i);
        const isStepNow = i === t.stepInBar;
        const hasSlide = mod === 'slide' || (!mod && baseStep?.slide);
        const hasAccent = mod === 'accent' || (!mod && baseStep?.accent);
        const hasNote = Boolean(baseStep) && mod !== 'mute';

        rSeg.className.baseVal = 'radial-seg';
        if (mod === 'mute') rSeg.classList.add('is-tb-mute');
        else if (hasSlide) rSeg.classList.add('is-tb-slide');
        else if (hasAccent) rSeg.classList.add('is-tb-accent');
        else if (hasNote) rSeg.classList.add('is-tb-step');
        if (isStepNow) rSeg.classList.add('is-now');
      } else if (isHy) {
        const mod = snap.hydra.stepMods[i];
        const baseStep = hyStepsByIdx.get(i);
        const isStepNow = i === t.stepInBar;
        const hasPolyAt = mod === 'poly_at' || (!mod && baseStep?.mode === 'poly_at');
        const hasChord = mod === 'stab' || (!mod && Boolean(baseStep));

        rSeg.className.baseVal = 'radial-seg';
        if (mod === 'mute') rSeg.classList.add('is-tb-mute');
        else if (hasPolyAt) rSeg.classList.add('is-hy-polyat');
        else if (hasChord) rSeg.classList.add('is-hy-chord');
        if (isStepNow) rSeg.classList.add('is-now');
      } else {
        rSeg.className.baseVal = 'radial-seg';
        if (inSpan) rSeg.classList.add('in-span');
        if (inSpan && barNum < t.phraseBar) rSeg.classList.add('is-passed');
        if (isBarNow) rSeg.classList.add('is-now');
        if (isCommit) rSeg.classList.add('is-commit-bar');
      }
    }
  }

  sm.subscribe(renderState);

  // Deterministic AI + Human Parity Contract API (v2.3)
  window.ORBITAL_API = {
    getState: () => structuredClone(sm.getSnapshot()),
    loadCrate: (crateObj) => sm.loadCrate(crateObj),
    setViewDeck: (deck) => sm.setViewDeck(deck),
    setLeadArmed: (armed) => sm.setLeadArmed(armed),
    queueBank: (bankId, opts) => sm.queueBank(bankId, opts),
    queueTb03Bank: (bankId, opts) => sm.queueTb03Bank(bankId, opts),
    queueHydraBank: (bankId, opts) => sm.queueHydraBank(bankId, opts),
    queueEnergy: (energy, deck) => sm.queueEnergy(energy, deck),
    setTb03Enabled: (on) => sm.setTb03Enabled(on),
    setHydraEnabled: (on) => sm.setHydraEnabled(on),
    setHydraUpperHandsFree: (on) => sm.setHydraUpperHandsFree(on),
    setTb03Coupled: (on) => sm.setTb03Coupled(on),
    cycleTb03StepMod: (stepIdx) => sm.cycleTb03StepMod(stepIdx),
    cycleHydraStepMod: (stepIdx) => sm.cycleHydraStepMod(stepIdx),
    setPhraseSpan: (startBar, endBar) => sm.setPhraseSpan(startBar, endBar),
    setCommitPolicy: (policy) => sm.setCommitPolicy(policy),
    mutateNext: (deck) => sm.mutateQueued(deck),
    setMacro: (key, val) => sm.setMacro(key, val),
    loadScore: (scoreObj) => scoreRunner.loadScore(scoreObj),
    startScore: (chapterIdx = 0) => scoreRunner.start(chapterIdx),
    stopScore: () => scoreRunner.stop(),
    jumpToScoreChapter: (chapterIdx) => scoreRunner.jumpToChapter(chapterIdx),
    setHoldScoreChapter: (held) => scoreRunner.setHoldChapter(held),
    exportProlinkCues: () => scoreRunner.generateProlinkCueSheet(),
    killAll: () => {
      scoreRunner.stop();
      sm.clearAllTension();
      midi.killAll();
    }
  };

  rebuildScoreChapters();
  await midi.initWebMidi();
  renderState();
  clock.start();
}

boot();

