import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { OrbitalStateMachine, foldSemitoneOffset } from '../js/state-machine.js';
import { DjsMidiEngine } from '../js/djs-midi-engine.js';
import { OrbitalScoreRunner, EXPERIMENT_001_SCORE } from '../js/score-runner.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const contractPath = path.resolve(__dirname, '../banks.json');

async function loadContract() {
  const raw = await fs.readFile(contractPath, 'utf8');
  return JSON.parse(raw);
}

test('BACK -> BACK switches queue freely; BACK -> LEAD enforces ARM LEAD safety gate across both DJS & TB-03', async () => {
  const contract = await loadContract();
  const sm = new OrbitalStateMachine(contract);

  const backRes = sm.queueBank('wood_skin_03', { energy: 'peak' });
  assert.equal(backRes.accepted, true);

  const blockedDjs = sm.queueBank('full_techno_11');
  assert.equal(blockedDjs.accepted, false);
  assert.equal(blockedDjs.reason, 'LEAD_LOCKED');

  const blockedTb = sm.queueTb03Bank('tb_phuture_11');
  assert.equal(blockedTb.accepted, false);
  assert.equal(blockedTb.reason, 'LEAD_LOCKED');

  sm.setLeadArmed(true);
  assert.equal(sm.queueBank('full_techno_11', { energy: 'heavy' }).accepted, true);
  assert.equal(sm.queueTb03Bank('tb_phuture_11', { energy: 'heavy' }).accepted, true);

  const promo1 = sm.promoteQueued();
  assert.equal(promo1.djsPromoted, true);
  assert.equal(promo1.tbPromoted, true);
  assert.equal(sm.getSnapshot().active.role, 'lead');
  assert.equal(sm.getSnapshot().tb03.active.role, 'lead');

  // Returning both decks to BACK automatically re-locks ARM LEAD
  sm.queueBank('warehouse_01', { energy: 'drive' });
  sm.queueTb03Bank('tb_bubble_01', { energy: 'drive' });
  sm.promoteQueued();
  assert.equal(sm.getSnapshot().leadArmed, false);
});

test('16-Bar Phrase Span supports 1-tap length (1..N) and 2-finger sub-phrase trap ([13..16])', async () => {
  const contract = await loadContract();
  const sm = new OrbitalStateMachine(contract);

  const fourBar = sm.setPhraseSpan(1, 4);
  assert.equal(fourBar.phraseStartBar, 1);
  assert.equal(fourBar.phraseEndBar, 4);
  assert.equal(fourBar.lengthBars, 4);
  assert.equal(sm.shouldCommitOnBarBoundary(3), false);
  assert.equal(sm.shouldCommitOnBarBoundary(4), true);

  const turnaround = sm.setPhraseSpan(16, 13);
  assert.equal(turnaround.phraseStartBar, 13);
  assert.equal(turnaround.phraseEndBar, 16);
  assert.equal(turnaround.lengthBars, 4);
});

test('Polyphonic Macro Fan-Out protects LEAD kick & Inessa chord folding stays within [-5..+6]', async () => {
  const contract = await loadContract();
  const sm = new OrbitalStateMachine(contract);

  sm.setLeadArmed(true);
  sm.queueBank('full_techno_11', { energy: 'drive' });
  sm.promoteQueued();

  sm.setMacro('darkBite', 0.9);
  const packets = sm.computeMacroCCPackets();
  const kickFilterPackets = packets.filter((p) => (p.track === 1 || p.track === 2) && p.cc === 46);
  assert.equal(kickFilterPackets.length, 0);

  assert.equal(foldSemitoneOffset(10), -2);
  sm.setHarmonicMode('follow_chord');
  sm.applyInessaHarmony({ tonicPc: 0, voicingPcs: [8, 0, 3, 7], label: 'AbMaj7' });
  const stabTrack = sm.getActiveBank().tracks.find((t) => t.track === 15);
  assert.equal(sm.resolveMidiNote(stabTrack, 0), 44);
});

test('Roland TB-03 engine tracks Inessa chord degrees, Accent velocity >= 100, CC 102 Slide + legato overlap, and COUPLE macro', async () => {
  const contract = await loadContract();
  const sm = new OrbitalStateMachine(contract);

  // Clear initial TB-03 queue and use tb_bubble_01
  sm.getSnapshot().tb03.queued = null;
  sm.applyInessaHarmony({ tonicPc: 0, voicingPcs: [5, 8, 0, 3], label: 'Fm9' }); // Degree 0 = F (5 -> MIDI 41)

  const step2 = sm.computeTb03StepEvent(2, 1, 0, 117);
  assert.equal(step2.note, 41); // Base C2 (36) + F (5) = 41
  assert.equal(step2.velocity, 72); // Unaccented (< 100)
  assert.equal(step2.slide, false);

  // Cycle ring pip 2: null -> 'accent' -> 'slide' -> 'mute'
  assert.equal(sm.cycleTb03StepMod(2), 'accent');
  const accented = sm.computeTb03StepEvent(2, 1, 0, 117);
  assert.ok(accented.velocity >= 100);

  assert.equal(sm.cycleTb03StepMod(2), 'slide');
  const slid = sm.computeTb03StepEvent(2, 1, 0, 117);
  assert.equal(slid.slide, true);
  assert.ok(slid.durationMs > 117); // Overlaps past 16th step for true legato tie!

  assert.equal(sm.cycleTb03StepMod(2), 'mute');
  assert.equal(sm.computeTb03StepEvent(2, 1, 0, 117), null);

  // Coupled DJS -> TB-03 macro boost
  const baseCutoff = sm.computeTb03MacroCCPackets().find((p) => p.cc === 74).value;
  sm.setTb03Coupled(true);
  sm.setMacro('darkBite', 0.9);
  const boostedCutoff = sm.computeTb03MacroCCPackets().find((p) => p.cc === 74).value;
  assert.ok(boostedCutoff > baseCutoff);
});

test('Dual-port DjsMidiEngine sends CC 0 Scene Select, TB-03 CC 102 Slide, and unified DJS+303 KILL ALL', () => {
  const djsSent = [];
  const tbSent = [];
  const midi = new DjsMidiEngine();
  midi.selectedOutput = {
    id: 'mock-djs',
    name: 'Pioneer DJS-1000',
    send(bytes) { djsSent.push(Array.from(bytes)); }
  };
  midi.selectedTb03Output = {
    id: 'mock-tb03',
    name: 'Roland TB-03',
    send(bytes) { tbSent.push(Array.from(bytes)); }
  };

  assert.equal(midi.sendSceneSelect(1, 1000), true);
  assert.deepEqual(djsSent[0], [0xb0, 0x00, 1]);

  // TB-03 Slide step sends CC 102 = 127 on Ch 2 (0xb1) followed by Note On (0x91)
  midi.sendTb03Step({ channel: 1, note: 41, velocity: 116, slide: true, durationMs: 135 });
  assert.deepEqual(tbSent[0], [0xb1, 102, 127]);
  assert.deepEqual(tbSent[1], [0x91, 41, 116]);

  djsSent.length = 0;
  tbSent.length = 0;
  midi.killAll();
  assert.equal(djsSent.filter((b) => (b[0] & 0xf0) === 0xb0 && b[1] === 123).length, 16);
  assert.ok(tbSent.some((b) => b[0] === 0xb1 && b[1] === 102 && b[2] === 0));
  assert.ok(tbSent.some((b) => b[0] === 0xb1 && b[1] === 123 && b[2] === 0));
});

test('Crate Receiver hot-loads custom Loopmasters crate, resets ARM LEAD, and preserves multi-bar barSpan & microOffset nuance', async () => {
  const contract = await loadContract();
  const sm = new OrbitalStateMachine(contract);
  sm.setLeadArmed(true);

  const customCrate = {
    schemaVersion: '2.2',
    crateName: 'LM Underground House',
    banks: [
      {
        bankId: 'lm_house_01',
        code: '01',
        name: 'LM PERC POCKET',
        role: 'back',
        djsScene: 0,
        swing: 0.59,
        tracks: [
          { track: 3, label: 'Wood Rim', group: 'perc', rootNote: 48 },
          { track: 7, label: 'Shaker', group: 'tops', rootNote: 48 },
          { track: 15, label: 'Fm Stab', group: 'tonal', rootNote: 43, voiceSlot: 0 }
        ],
        energies: {
          drive: {
            barSpan: 2,
            steps: [
              { track: 3, bar: 1, step: 4, microOffset: 0.18, vel: 96, tier: 1, gateMs: 92 },
              { track: 7, bar: 2, step: 4, microOffset: -0.12, vel: 84, tier: 1 }
            ]
          }
        }
      }
    ],
    tb03: {
      banks: [
        {
          bankId: 'lm_tb_01',
          code: '01',
          name: 'LM ACID POCKET',
          role: 'back',
          barSpan: 2,
          steps: [
            { bar: 1, step: 0, microOffset: 0.15, degree: 0, oct: 0, accent: true, slide: false, tier: 1 },
            { bar: 2, step: 0, microOffset: -0.1, degree: 2, oct: 1, accent: false, slide: true, tier: 1 }
          ]
        }
      ]
    }
  };

  const res = sm.loadCrate(customCrate);
  assert.equal(res.ok, true);
  assert.equal(res.crateName, 'LM UNDERGROUND HOUSE');
  assert.equal(sm.getSnapshot().leadArmed, false);
  assert.equal(sm.getSnapshot().macros.swing, 0.59);

  // Promote queued crate banks and verify Bar 1 vs Bar 2 barSpan + microOffset
  sm.promoteQueued();

  const bar1Djs = sm.computeStepEvents(4, 1, 1);
  assert.equal(bar1Djs.length, 1);
  assert.equal(bar1Djs[0].track, 3);
  assert.equal(bar1Djs[0].microOffset, 0.18);
  assert.equal(bar1Djs[0].durationMs, 92);

  const bar2Djs = sm.computeStepEvents(4, 2, 5);
  assert.equal(bar2Djs.length, 1);
  assert.equal(bar2Djs[0].track, 7);
  assert.equal(bar2Djs[0].microOffset, -0.12);

  const bar1Tb = sm.computeTb03StepEvent(0, 1, 0, 120);
  assert.equal(bar1Tb.microOffset, 0.15);
  assert.equal(bar1Tb.accent, true);

  const bar2Tb = sm.computeTb03StepEvent(0, 2, 4, 120);
  assert.equal(bar2Tb.microOffset, -0.1);
  assert.equal(bar2Tb.slide, true);
});

test('ASM Hydrasynth Deluxe bi-timbral engine voices 4-note Inessa chords, fires 0xA0 Polyphonic Aftertouch, CC 16-23 Macros, and UPR Hands-Free split', async () => {
  const contract = await loadContract();
  const sm = new OrbitalStateMachine(contract);

  // Safety gate protects Hydrasynth LEAD banks until ARM LEAD is enabled
  assert.equal(sm.queueHydraBank('hy_cathedral_11').accepted, false);
  sm.setLeadArmed(true);
  assert.equal(sm.queueHydraBank('hy_cathedral_11', { energy: 'heavy' }).accepted, true);
  sm.promoteQueued();

  // Feed explicit 4-voice Inessa Fm9 voicingMidi [53, 60, 63, 67]
  sm.applyInessaHarmony({
    tonicPc: 5,
    tonicName: 'F',
    mode: 'minor',
    voicingPcs: [5, 8, 0, 3],
    voicingMidi: [53, 60, 63, 67],
    label: 'Fm9 (i)'
  });

  // Bar 1 Step 0 triggers LOWER (Ch 3 = index 2) 4-voice chord [53, 60, 63, 67]
  const step0 = sm.computeHydraStepEvents(0, 1, 0, 118);
  assert.equal(step0.length, 1);
  assert.equal(step0[0].channel, 2);
  assert.deepEqual(step0[0].notes, [53, 60, 63, 67]);

  // Step 2 triggers per-note 0xA0 Polyphonic Aftertouch on upper voices [2, 3] -> [63, 67]
  const step2 = sm.computeHydraStepEvents(2, 1, 0.5, 118);
  assert.equal(step2[0].kind, 'poly_at');
  assert.deepEqual(step2[0].notes, [63, 67]);

  // Step 1 triggers UPPER (Ch 4 = index 3) Mutant FM arp — unless UPR: LIVE KEYS is toggled on!
  assert.equal(sm.computeHydraStepEvents(1, 1, 0.25, 118).length, 1);
  assert.equal(sm.computeHydraStepEvents(1, 1, 0.25, 118)[0].channel, 3);
  sm.setHydraUpperHandsFree(true);
  assert.equal(sm.computeHydraStepEvents(1, 1, 0.25, 118).length, 0);

  // Verify wire bytes for 0xA0 Polyphonic Aftertouch & CC 16-23 Macros + 3-box KILL ALL
  const hySent = [];
  const midi = new DjsMidiEngine();
  midi.selectedHydraOutput = {
    id: 'mock-hydra',
    name: 'ASM Hydrasynth Deluxe',
    send(bytes) { hySent.push(Array.from(bytes)); }
  };

  midi.sendHydraEvent(step2[0], 1000);
  assert.deepEqual(hySent[0], [0xa2, 63, step2[0].pressure]); // 0xA0 | Ch 3 (2) = 0xA2
  assert.deepEqual(hySent[1], [0xa2, 63, 0]);                 // Scheduled Poly-AT release

  const hyMacroPkts = sm.computeHydraMacroCCPackets();
  assert.ok(hyMacroPkts.some((p) => p.cc === 16));
  assert.ok(hyMacroPkts.some((p) => p.cc === 19));

  hySent.length = 0;
  midi.sendHydraEvent(step0[0], 1000);
  midi.killAll();
  assert.ok(hySent.some((b) => b[0] === 0xb2 && b[1] === 123 && b[2] === 0));
});

test('Offline Track Score Runner executes Experiment #001 Air-Lock Choke, Groove Gravity, Human-Wins override, and MP4 prolink-stage cue export', async () => {
  const contract = await loadContract();
  const sm = new OrbitalStateMachine(contract);
  const runner = new OrbitalScoreRunner(sm);

  // Jump directly into Chapter III ("AIR-LOCK CHOKE", Bars 49..64)
  runner.start(2);
  assert.equal(runner.running, true);
  assert.equal(runner.scoreBar, 49);
  assert.equal(sm.getSnapshot().scoreMod.stereoGrainPingPong, true);
  assert.equal(sm.computeScoreStepCCPackets(1).length, 3);

  const startAir = sm.getSnapshot().macros.pocketAir;
  const startGravity = sm.getSnapshot().scoreMod.grooveGravityOffset;

  // Advance across Bars 50..64 and verify envelope chokes down while Groove Gravity leans forward (< 0)
  for (let b = 50; b <= 64; b++) {
    runner.onBarDownbeat();
  }
  assert.equal(runner.scoreBar, 64);
  assert.ok(sm.getSnapshot().macros.pocketAir < startAir);
  assert.ok(sm.getSnapshot().scoreMod.grooveGravityOffset < startGravity);
  assert.ok(sm.getSnapshot().scoreMod.grooveGravityOffset < 0);

  // Fire Bar 64 Beat 3 (step 8) 2B VACUUM cue -> silences all 3 boxes right before Drop!
  runner.onStepTick({ stepInBar: 8, absBeat: 254 });
  assert.equal(sm.computeStepEvents(8, 16, 254.5).length, 0);
  assert.equal(sm.computeTb03StepEvent(8, 16, 254.5, 118), null);
  assert.equal(sm.computeHydraStepEvents(8, 16, 254.5, 118).length, 0);

  // Next bar downbeat (Bar 65) promotes Chapter IV ("VACUUM DROP", LEAD takeover!)
  runner.onBarDownbeat();
  assert.equal(runner.scoreBar, 65);
  assert.equal(sm.getSnapshot().active.role, 'lead');
  assert.equal(sm.getSnapshot().leadArmed, true);

  // Human-Wins touch override prevents score from clobbering user's live arc grab
  runner.notifyHumanTouch('hydra');
  sm.setMacro('waveScan', 0.11);
  runner.onBarDownbeat();
  assert.equal(sm.getSnapshot().hydra.macros.waveScan, 0.11);

  // Verify frame-accurate prolink-stage MP4 cue sheet export
  const cues = runner.generateProlinkCueSheet(EXPERIMENT_001_SCORE);
  assert.equal(cues.schema, 'prolink-stage-cues/1.0');
  assert.equal(cues.totalBars, 144);
  assert.ok(cues.markers.some((m) => m.visualType === 'BLACKOUT_VACUUM_2B'));
  assert.ok(cues.markers.some((m) => m.visualType === 'DROP_TAKEOVER' && m.bar === 65));
});


