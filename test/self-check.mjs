#!/usr/bin/env node
/**
 * Self-contained test: build a minimal collective ceremony, derive one roll,
 * archive it, and verify with the CLI library.
 */

import assert from 'node:assert/strict';
import {
  COLLECTIVE_DICE_PROVIDER,
  deriveCollectiveKey,
  deriveCollectiveRoll,
  seedCommitment,
  verifyCollectiveTranscript,
} from '../lib/transparent-dice.js';
import {
  DICE_GENESIS_HASH,
  TRANSPARENT_DICE_EVENT_PROTOCOL,
  hashDiceEvent,
  verifyDiceChain,
} from '../lib/dice-protocol.js';
import {
  compactFingerprint,
  generateDiceCertKeyPair,
  encodeDiceCertification,
  publicKeyThumbprint,
  signDiceCertification,
  verifyDiceCertification,
} from '../lib/dice-fingerprint.js';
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

const key = await deriveCollectiveKey({
  roomCode, ceremonyId, serverSeed, clientSeeds,
});
const derived = await deriveCollectiveRoll({
  key, roomCode, ceremonyId, sequence: 1, purpose: 'checker-turn',
  previousHash: DICE_GENESIS_HASH,
});
const event = {
  eventProtocol: TRANSPARENT_DICE_EVENT_PROTOCOL,
  sequence: 1,
  purpose: 'checker-turn',
  dice: derived.dice,
  source: derived.source,
  algorithm: derived.algorithm,
  rejectedBytes: derived.rejectedBytes,
  occurredAt: '2026-08-06T00:00:00.000Z',
  previousHash: DICE_GENESIS_HASH,
  proof: {
    provider: COLLECTIVE_DICE_PROVIDER,
    ceremonyId,
    blocks: derived.blocks,
  },
};
event.eventHash = await hashDiceEvent(DICE_GENESIS_HASH, event);

assert.equal(await verifyDiceChain([event]), true);
assert.equal(await verifyCollectiveTranscript({
  provider: COLLECTIVE_DICE_PROVIDER,
  roomCode,
  ceremonyId,
  serverSeed,
  serverCommitment,
  clientSeeds,
  clientCommitments,
  rolls: [event],
}), true);

const keys = await generateDiceCertKeyPair();
const thumb = await publicKeyThumbprint(keys.publicJwk);
const certPayload = {
  roomCode,
  ceremonyId,
  gameId: 'self-check-1',
  serverCommitment,
  headHash: event.eventHash,
  seat: 0,
  publicKeyThumbprint: thumb,
};
const signature = await signDiceCertification(keys.privateJwk, certPayload);
assert.equal(
  await verifyDiceCertification(keys.publicJwk, encodeDiceCertification(certPayload), signature),
  true,
);

const replay = {
  gameId: 'self-check-1',
  roomCode,
  diceProtocol: {
    provider: COLLECTIVE_DICE_PROVIDER,
    headHash: event.eventHash,
    ceremony: {
      provider: COLLECTIVE_DICE_PROVIDER,
      protocolVersion: 1,
      ceremonyId,
      roomCode,
      status: 'revealed',
      serverCommitment,
      serverSeed,
      clientCommitments,
      clientSeeds,
      clientPublicKeys: [keys.publicJwk, null],
      clientCertifications: [{
        protocol: 'tavlatalk-dice-cert-v1',
        signature,
        gameId: 'self-check-1',
        headHash: event.eventHash,
        publicKeyThumbprint: thumb,
      }, null],
    },
  },
  rolls: [event],
};

const report = await verifyReplay(replay);
assert.equal(report.verified, true);
assert.equal(report.chainValid, true);
assert.equal(report.outcomeValid, true);
assert.equal(report.certifications[0].status, 'valid');
assert.equal(compactFingerprint(serverCommitment).length, 16);

// Tamper detection
const bad = structuredClone(replay);
bad.rolls[0].dice = [6, 6];
const failed = await verifyReplay(bad);
assert.equal(failed.verified, false);

console.log(JSON.stringify({
  ok: true,
  dice: derived.dice,
  serverFingerprintCompact: compactFingerprint(serverCommitment),
  verified: report.verified,
}, null, 2));
