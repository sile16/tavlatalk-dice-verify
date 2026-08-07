#!/usr/bin/env node
/**
 * Standalone TavlaTalk collective dice verifier (protocol v2).
 *
 * Usage:
 *   node bin/verify.mjs path/to/game.json
 */

import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import {
  COLLECTIVE_DICE_PROVIDER,
  COLLECTIVE_PROTOCOL_ID,
  COLLECTIVE_PROTOCOL_VERSION,
  deriveGameSeedAndFingerprint,
  deriveCollectiveRoll,
  verifyCollectiveTranscript,
  compactFingerprint,
} from '../lib/transparent-dice.js';

function usage() {
  console.error(`Usage: node bin/verify.mjs <game.json|package.json>

Verifies a TavlaTalk collective-v2 dice transcript offline.

Exit codes: 0 verified, 1 failed, 2 usage/IO error
`);
}

function unwrap(payload) {
  if (payload?.format === 'tavlatalk-dice-package-v1' && payload.game) return payload.game;
  return payload;
}

export async function verifyReplay(replay) {
  const rolls = Array.isArray(replay.rolls) ? replay.rolls : [];
  const ceremony = replay.diceProtocol?.ceremony;
  const provider = replay.diceProtocol?.provider || ceremony?.provider;

  if (provider !== COLLECTIVE_DICE_PROVIDER) {
    return {
      gameId: replay.gameId ?? null,
      provider: provider ?? 'unknown',
      protocol: { id: COLLECTIVE_PROTOCOL_ID, version: COLLECTIVE_PROTOCOL_VERSION },
      rollCount: rolls.length,
      verified: false,
      detail: `expected ${COLLECTIVE_DICE_PROVIDER}, got ${provider || 'none'}`,
    };
  }

  const outcomeValid = await verifyCollectiveTranscript({
    ...ceremony,
    provider,
    rolls,
    fingerprint: ceremony?.fingerprint || replay.diceProtocol?.fingerprint,
    gameSeed: ceremony?.gameSeed,
  });

  let detail = 'commitments, combined seed/fingerprint, and every roll reproduced';
  let fingerprint = ceremony?.fingerprint || null;
  let fingerprintOk = true;
  if (ceremony?.serverSeed && ceremony?.clientSeeds) {
    const derived = await deriveGameSeedAndFingerprint({
      roomCode: ceremony.roomCode,
      ceremonyId: ceremony.ceremonyId,
      serverSeed: ceremony.serverSeed,
      clientSeeds: ceremony.clientSeeds,
    });
    fingerprint = derived.fingerprint;
    fingerprintOk = !ceremony.fingerprint || ceremony.fingerprint === derived.fingerprint;
    if (fingerprintOk && outcomeValid) {
      for (const event of rolls) {
        const d = await deriveCollectiveRoll({
          gameSeed: derived.gameSeed,
          roomCode: ceremony.roomCode,
          ceremonyId: ceremony.ceremonyId,
          sequence: event.sequence,
          purpose: event.purpose,
        });
        if (d.dice[0] !== event.dice?.[0] || d.dice[1] !== event.dice?.[1]) {
          detail = `roll ${event.sequence} does not match derivation`;
          break;
        }
      }
    }
  } else {
    detail = 'server or client seeds absent; not yet publicly verifiable';
  }

  const verified = Boolean(outcomeValid && fingerprintOk);
  return {
    gameId: replay.gameId ?? null,
    roomCode: replay.roomCode ?? null,
    provider,
    protocol: {
      id: COLLECTIVE_PROTOCOL_ID,
      version: ceremony?.protocolVersion ?? COLLECTIVE_PROTOCOL_VERSION,
      expected: COLLECTIVE_PROTOCOL_ID,
    },
    rollCount: rolls.length,
    fingerprint: fingerprint ? compactFingerprint(fingerprint) : null,
    fingerprintFull: fingerprint,
    verified,
    detail: verified ? detail : (outcomeValid ? 'fingerprint mismatch' : detail),
  };
}

async function main(argv) {
  const filename = argv.slice(2).find((arg) => !arg.startsWith('-'));
  if (!filename) {
    usage();
    process.exit(2);
  }
  let replay;
  try {
    replay = unwrap(JSON.parse(await readFile(resolve(filename), 'utf8')));
  } catch (error) {
    console.error(error.message || String(error));
    process.exit(2);
  }
  const report = await verifyReplay(replay);
  console.log(JSON.stringify(report, null, 2));
  process.exitCode = report.verified ? 0 : 1;
}

const isMain = process.argv[1]
  && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) await main(process.argv);
