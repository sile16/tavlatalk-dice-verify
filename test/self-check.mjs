#!/usr/bin/env node
import assert from 'node:assert/strict';
import {
  COLLECTIVE_DICE_PROVIDER,
  deriveGameSeedAndFingerprint,
  deriveCollectiveRoll,
  seedCommitment,
  verifyCollectiveTranscript,
  selectDiceProtocol,
  verifyDiceDocument,
  compactFingerprint,
} from '../lib/transparent-dice.js';
import { verifyReplay } from '../bin/verify.mjs';

const roomCode = 'verify01';
const ceremonyId = '00000000-0000-4000-8000-000000000099';
const serverSeed = 'aa'.repeat(32);
const clientSeeds = ['bb'.repeat(32), 'cc'.repeat(32)];

const serverCommitment = await seedCommitment({
  roomCode, ceremonyId, seat: -1, seed: serverSeed,
});
const clientCommitments = [
  await seedCommitment({ roomCode, ceremonyId, seat: 0, seed: clientSeeds[0] }),
  await seedCommitment({ roomCode, ceremonyId, seat: 1, seed: clientSeeds[1] }),
];

const { gameSeed, fingerprint } = await deriveGameSeedAndFingerprint({
  roomCode, ceremonyId, serverSeed, clientSeeds,
});
assert.equal(fingerprint.length, 64);
assert.equal(compactFingerprint(fingerprint).length, 16);

const derived = await deriveCollectiveRoll({
  gameSeed, roomCode, ceremonyId, sequence: 1, purpose: 'checker-turn',
});
const rolls = [{
  sequence: 1,
  purpose: 'checker-turn',
  dice: derived.dice,
  rejectedBytes: derived.rejectedBytes,
  proof: { blocks: derived.blocks },
}];

// Same sequence always same dice (no chain / previous state).
const again = await deriveCollectiveRoll({
  gameSeed, roomCode, ceremonyId, sequence: 1, purpose: 'checker-turn',
});
assert.deepEqual(again.dice, derived.dice);

assert.equal(await verifyCollectiveTranscript({
  provider: COLLECTIVE_DICE_PROVIDER,
  protocolVersion: 2,
  roomCode,
  ceremonyId,
  serverSeed,
  serverCommitment,
  clientSeeds,
  clientCommitments,
  fingerprint,
  gameSeed,
  rolls,
}), true);

assert.equal(selectDiceProtocol({
  provider: COLLECTIVE_DICE_PROVIDER,
  protocolVersion: 2,
}).COLLECTIVE_PROTOCOL_VERSION, 2);
assert.throws(() => selectDiceProtocol({
  provider: COLLECTIVE_DICE_PROVIDER,
  protocolVersion: 3,
}), /inconsistent/);

const missingRoll = structuredClone(rolls);
missingRoll[0].sequence = 2;
assert.equal(await verifyCollectiveTranscript({
  provider: COLLECTIVE_DICE_PROVIDER,
  protocolVersion: 2,
  roomCode,
  ceremonyId,
  serverSeed,
  serverCommitment,
  clientSeeds,
  clientCommitments,
  fingerprint,
  gameSeed,
  rolls: missingRoll,
}), false);

const replay = {
  gameId: 'self-check-1',
  roomCode,
  diceProtocol: {
    provider: COLLECTIVE_DICE_PROVIDER,
    fingerprint,
    ceremony: {
      provider: COLLECTIVE_DICE_PROVIDER,
      protocolVersion: 2,
      ceremonyId,
      roomCode,
      status: 'revealed',
      serverCommitment,
      serverSeed,
      clientCommitments,
      clientSeeds,
      fingerprint,
      gameSeed,
    },
  },
  rolls,
};
const report = await verifyReplay(replay);
assert.equal(report.verified, true);
assert.equal((await verifyDiceDocument(replay)).verified, true);

const bad = structuredClone(replay);
bad.rolls[0].dice = [6, 6];
assert.equal((await verifyReplay(bad)).verified, false);

console.log(JSON.stringify({
  ok: true,
  dice: derived.dice,
  fingerprintCompact: compactFingerprint(fingerprint),
  protocol: report.protocol.id,
}, null, 2));
