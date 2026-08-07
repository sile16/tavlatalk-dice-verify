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
  verifyDiceDocument,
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
  const result = await verifyDiceDocument(replay);
  const transcript = result.transcript;
  const protocol = result.protocol;
  const verified = result.verified;
  return {
    gameId: replay.gameId ?? null,
    roomCode: transcript?.roomCode ?? replay.roomCode ?? null,
    provider: transcript?.provider ?? 'unknown',
    protocol: {
      id: protocol?.COLLECTIVE_PROTOCOL_ID ?? transcript?.protocolId ?? null,
      version: protocol?.COLLECTIVE_PROTOCOL_VERSION ?? transcript?.protocolVersion ?? null,
    },
    rollCount: transcript?.rolls?.length ?? 0,
    fingerprint: compactFingerprint(transcript?.fingerprint) || null,
    fingerprintFull: transcript?.fingerprint ?? null,
    verified,
    detail: verified
      ? 'commitments, combined seed/fingerprint, and every listed roll reproduced'
      : (result.error?.message || 'transcript did not verify'),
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
