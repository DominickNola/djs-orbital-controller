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

test('BACK -> BACK switches queue freely; BACK -> LEAD enforces ARM LEAD safety gate', async () => {
  const contract = await loadContract();
  const sm = new OrbitalStateMachine(contract);

  // Back -> Back is immediate 1-tap quantized
  const backRes = sm.queueBank('wood_skin_03', { energy: 'peak' });
  assert.equal(backRes.accepted, true);
  assert.equal(sm.getSnapshot().queued.bankId, 'wood_skin_03');

  // Back -> Lead is blocked while leadArmed === false
  const blocked = sm.queueBank('full_techno_11');
  assert.equal(blocked.accepted, false);
  assert.equal(blocked.reason, 'LEAD_LOCKED');
  assert.equal(sm.getSnapshot().queued.bankId, 'wood_skin_03');

  // Arming Lead unlocks Lead Takeover scenes
  sm.setLeadArmed(true);
  const allowed = sm.queueBank('full_techno_11', { energy: 'heavy' });
  assert.equal(allowed.accepted, true);
  assert.equal(sm.getSnapshot().queued.role, 'lead');

  // Promoting Lead makes it active; returning to Back automatically re-locks ARM LEAD!
  const promo1 = sm.promoteQueued();
  assert.equal(promo1.promoted, true);
  assert.equal(promo1.djsScene, 10);
  assert.equal(sm.getSnapshot().active.role, 'lead');

  sm.queueBank('warehouse_01', { energy: 'drive' });
  sm.promoteQueued();
  assert.equal(sm.getSnapshot().active.role, 'back');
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

test('Polyphonic Macro Fan-Out protects LEAD kick on nonKick bindings & Inessa chord folding stays within [-5..+6]', async () => {
  const contract = await loadContract();
  const sm = new OrbitalStateMachine(contract);

  sm.setLeadArmed(true);
  sm.queueBank('full_techno_11', { energy: 'drive' });
  sm.promoteQueued();

  sm.setMacro('darkBite', 0.9);
  const packets = sm.computeMacroCCPackets();
  // Kick tracks (1 & 2 -> channels 0 & 1) must NOT receive CC 46 nonKick filter sweep!
  const kickFilterPackets = packets.filter((p) => (p.track === 1 || p.track === 2) && p.cc === 46);
  assert.equal(kickFilterPackets.length, 0);

  const topFilterPackets = packets.filter((p) => p.track === 7 && p.cc === 46);
  assert.equal(topFilterPackets.length, 1);
  assert.ok(topFilterPackets[0].value > 74);

  // Inessa harmonic folding keeps samples near Note 48 (no chipmunking)
  assert.equal(foldSemitoneOffset(10), -2);
  assert.equal(foldSemitoneOffset(7), -5);
  assert.equal(foldSemitoneOffset(5), 5);

  sm.setHarmonicMode('follow_chord');
  sm.applyInessaHarmony({ tonicPc: 0, voicingPcs: [8, 0, 3, 7], label: 'AbMaj7' }); // Ab = +8 -> folded -4 -> Note 44
  const stabTrack = sm.getActiveBank().tracks.find((t) => t.track === 15);
  assert.equal(sm.resolveMidiNote(stabTrack, 0), 44);
});

test('DjsMidiEngine deduplicates 16-ch CC bursts, sends CC 0 Scene Select, and sweeps 16-ch KILL ALL', () => {
  const sent = [];
  const midi = new DjsMidiEngine();
  midi.selectedOutput = {
    id: 'mock-djs',
    name: 'Pioneer DJS-1000',
    send(bytes, ts) {
      sent.push({ bytes: Array.from(bytes), ts });
    }
  };

  // Scene 2 -> CC 0 value 1
  assert.equal(midi.sendSceneSelect(1, 1000), true);
  assert.equal(midi.sendSceneSelect(1, 1020), false); // Deduplicated!
  assert.deepEqual(sent[0].bytes, [0xb0, 0x00, 1]);

  // CC batch deduplication
  sent.length = 0;
  const batch = [
    { channel: 2, cc: 29, value: 64 },
    { channel: 6, cc: 29, value: 64 }
  ];
  assert.equal(midi.sendCCBatch(batch), 2);
  assert.equal(midi.sendCCBatch(batch), 0); // Identical frame sends 0 USB bytes!

  // Note + Kill All sweeps all 16 channels
  midi.sendNote({ channel: 4, note: 48, velocity: 100 });
  sent.length = 0;
  midi.killAll();
  const cc123Count = sent.filter((m) => (m.bytes[0] & 0xf0) === 0xb0 && m.bytes[1] === 123).length;
  assert.equal(cc123Count, 16);
});
