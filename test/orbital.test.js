import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { OrbitalStateMachine, foldSemitoneOffset } from '../js/state-machine.js';
import { DjsMidiEngine } from '../js/djs-midi-engine.js';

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
