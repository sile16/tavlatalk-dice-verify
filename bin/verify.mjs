#!/usr/bin/env node
/**
 * Standalone TavlaTalk dice transcript verifier.
 *
 * Usage:
 *   node bin/verify.mjs path/to/game.json
 *   node bin/verify.mjs path/to/game.json --online   # RANDOM.ORG signature check
 *   npx tavlatalk-dice-verify path/to/game.json
 */

import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { verifyDiceChain } from '../lib/dice-protocol.js';
import {
  COLLECTIVE_DICE_PROVIDER,
  COLLECTIVE_PROTOCOL_ID,
  COLLECTIVE_PROTOCOL_VERSION,
  verifyCollectiveTranscript,
} from '../lib/transparent-dice.js';
import {
  encodeDiceCertification,
  publicKeyThumbprint,
  verifyDiceCertification,
} from '../lib/dice-fingerprint.js';
import { verifyGameEventLedger } from '../lib/game-event-protocol.js';
import {
  RANDOM_ORG_DICE_PROVIDER,
  encodeRandomOrgBinding,
} from '../lib/random-org-binding.js';

function usage() {
  console.error(`Usage: node bin/verify.mjs <game.json|package.json> [--online]

Verifies a TavlaTalk completed-game JSON or dice package without contacting
tavlatalk.com (unless --online is passed for RANDOM.ORG signature auth).

Exit codes:
  0  verified
  1  verification failed
  2  usage / I/O error
`);
}

function unwrap(payload) {
  if (payload?.format === 'tavlatalk-dice-package-v1' && payload.game) {
    return payload.game;
  }
  return payload;
}

async function verifyClientCertifications(ceremony, gameId, headHash) {
  const certs = ceremony?.clientCertifications || [null, null];
  const keys = ceremony?.clientPublicKeys || [null, null];
  const results = [];
  for (const seat of [0, 1]) {
    const cert = certs[seat];
    const key = keys[seat];
    if (!cert?.signature) {
      results.push({ seat, status: 'absent', ok: true });
      continue;
    }
    if (!key) {
      results.push({ seat, status: 'missing_public_key', ok: false });
      continue;
    }
    if (headHash && cert.headHash && cert.headHash !== headHash) {
      results.push({ seat, status: 'head_mismatch', ok: false });
      continue;
    }
    const boundHead = headHash || cert.headHash || '';
    if (!boundHead) {
      results.push({ seat, status: 'missing_head', ok: false });
      continue;
    }
    const thumb = await publicKeyThumbprint(key);
    const ok = await verifyDiceCertification(key, encodeDiceCertification({
      roomCode: ceremony.roomCode,
      ceremonyId: ceremony.ceremonyId,
      gameId: cert.gameId || gameId || '',
      serverCommitment: ceremony.serverCommitment,
      headHash: boundHead,
      seat,
      publicKeyThumbprint: thumb,
    }), cert.signature);
    results.push({ seat, status: ok ? 'valid' : 'invalid', ok });
  }
  return results;
}

export async function verifyReplay(replay, { online = false } = {}) {
  const rolls = Array.isArray(replay.rolls) ? replay.rolls : [];
  const chainValid = await verifyDiceChain(rolls);
  const eventLedgerValid = replay.eventLedger
    ? await verifyGameEventLedger(replay.eventLedger)
    : null;
  const provider = replay.diceProtocol?.provider;
  const ceremony = replay.diceProtocol?.ceremony;
  let outcomeValid = false;
  let detail;
  let certifications = null;

  if (provider === COLLECTIVE_DICE_PROVIDER) {
    outcomeValid = await verifyCollectiveTranscript({
      ...ceremony,
      provider,
      rolls,
    });
    detail = ceremony?.serverSeed
      ? 'server commitment, both browser commitments, and every roll reproduced'
      : 'server seed is absent; the game is not yet publicly verifiable';
    const headHash = replay.diceProtocol?.headHash || null;
    certifications = await verifyClientCertifications(
      ceremony, replay.gameId, headHash,
    );
  } else if (provider === RANDOM_ORG_DICE_PROVIDER) {
    const bound = rolls.every((event) => event.proof?.random?.userData
      === encodeRandomOrgBinding({
        roomCode: replay.roomCode,
        sequence: event.sequence,
        purpose: event.purpose,
        previousHash: event.previousHash,
      }));
    const complete = rolls.every((event) =>
      event.proof?.provider === RANDOM_ORG_DICE_PROVIDER
        && typeof event.proof?.signature === 'string');
    outcomeValid = bound && complete;
    detail = 'signed response and TavlaTalk request binding present';
    if (outcomeValid && online) {
      for (const event of rolls) {
        const response = await fetch('https://api.random.org/json-rpc/4/invoke', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            method: 'verifySignature',
            params: {
              random: event.proof.random,
              signature: event.proof.signature,
            },
            id: event.sequence,
          }),
        });
        const result = await response.json();
        if (!response.ok || result.error || result.result?.authenticity !== true) {
          outcomeValid = false;
          detail = `RANDOM.ORG rejected signature for roll ${event.sequence}`;
          break;
        }
      }
      if (outcomeValid) detail = 'RANDOM.ORG authenticated every signed roll online';
    }
  } else {
    detail = 'legacy platform CSPRNG has an integrity chain, but no reproducible seed reveal';
  }

  const certOk = !certifications || certifications.every((entry) => entry.ok);
  const verified = Boolean(
    chainValid && outcomeValid && eventLedgerValid !== false && certOk,
  );

  return {
    gameId: replay.gameId ?? null,
    roomCode: replay.roomCode ?? null,
    provider: provider ?? 'platform',
    protocol: {
      id: COLLECTIVE_PROTOCOL_ID,
      version: ceremony?.protocolVersion ?? COLLECTIVE_PROTOCOL_VERSION,
      expected: COLLECTIVE_PROTOCOL_ID,
    },
    rollCount: rolls.length,
    chainValid,
    eventLedgerValid,
    outcomeValid,
    certifications,
    verified,
    detail,
  };
}

async function main(argv) {
  const args = argv.slice(2);
  const online = args.includes('--online');
  const filename = args.find((arg) => !arg.startsWith('-'));
  if (!filename) {
    usage();
    process.exit(2);
  }
  let replay;
  try {
    const raw = JSON.parse(await readFile(resolve(filename), 'utf8'));
    replay = unwrap(raw);
  } catch (error) {
    console.error(error.message || String(error));
    process.exit(2);
  }

  const report = await verifyReplay(replay, { online });
  console.log(JSON.stringify(report, null, 2));
  process.exitCode = report.verified ? 0 : 1;
}

const isMain = process.argv[1]
  && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  await main(process.argv);
}
