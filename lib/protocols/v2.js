/**
 * TavlaTalk collective dice protocol v2 — pure primitives.
 *
 * Source of truth for both the game server/browser and the standalone verifier.
 *
 * Flow:
 * 1. Server and both browsers each contribute a 256-bit raw value.
 * 2. material = domain-separated encoding of
 *    (protocol id/version, room, ceremony, server, c0, c1)
 * 3. gameSeed = SHA-256(material)
 * 4. fingerprint = SHA-256(gameSeed)   // public pin while raw stays secret
 * 5. Each roll is derived from gameSeed + sequence + purpose only (no roll chain).
 * 6. After the game, raw values are revealed; recompute seed, fingerprint, and
 *    every roll and compare to what clients observed.
 */

export const COLLECTIVE_DICE_PROVIDER = 'tavlatalk-collective-v2';
export const COLLECTIVE_DICE_SOURCE = 'collective-seed-v2';
export const COLLECTIVE_DICE_ALGORITHM = 'hmac-sha256-byte-rejection-v2';
export const COLLECTIVE_COMMIT_PROTOCOL = 'tavlatalk-dice-commit-v2';
export const COLLECTIVE_SEED_PROTOCOL = 'tavlatalk-dice-seed-v2';
export const COLLECTIVE_DERIVE_PROTOCOL = 'tavlatalk-dice-derive-v2';
export const COLLECTIVE_PROTOCOL_VERSION = 2;
export const COLLECTIVE_PROTOCOL_ID = `${COLLECTIVE_DICE_PROVIDER}@${COLLECTIVE_PROTOCOL_VERSION}`;

const HEX_256 = /^[0-9a-f]{64}$/;
const ACCEPT_LIMIT = 252;
const encoder = new TextEncoder();

export function bytesToHex(bytes) {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function hexToBytes(hex) {
  if (!HEX_256.test(String(hex))) throw new TypeError('seed must be 32-byte lowercase hex');
  return Uint8Array.from(String(hex).match(/../g), (pair) => Number.parseInt(pair, 16));
}

export function randomSeedHex(fillRandomValues = (bytes) => crypto.getRandomValues(bytes)) {
  const bytes = new Uint8Array(32);
  fillRandomValues(bytes);
  return bytesToHex(bytes);
}

export async function sha256Hex(value) {
  const input = typeof value === 'string' ? encoder.encode(value) : value;
  return bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', input)));
}

export function compactFingerprint(hex, chars = 16) {
  const value = String(hex || '').toLowerCase();
  if (!value || !HEX_256.test(value) && !/^[0-9a-f]+$/u.test(value)) return '';
  return value.slice(0, Math.min(chars, value.length));
}

/** Per-party commitment so a contribution cannot change after submission. */
export function encodeSeedCommitment({ roomCode, ceremonyId, seat, seed }) {
  hexToBytes(seed);
  return JSON.stringify([
    COLLECTIVE_COMMIT_PROTOCOL,
    COLLECTIVE_PROTOCOL_ID,
    COLLECTIVE_PROTOCOL_VERSION,
    String(roomCode),
    String(ceremonyId),
    Number(seat),
    String(seed),
  ]);
}

export async function seedCommitment(input) {
  return sha256Hex(encodeSeedCommitment(input));
}

export async function verifySeedCommitment(input, expected) {
  if (!HEX_256.test(String(expected))) return false;
  try {
    return await seedCommitment(input) === expected;
  } catch {
    return false;
  }
}

/**
 * Canonical material for the three raw contributions.
 * Order is fixed: server, seat 0, seat 1.
 */
export function encodeGameMaterial({
  roomCode, ceremonyId, serverSeed, clientSeeds,
}) {
  if (!Array.isArray(clientSeeds) || clientSeeds.length !== 2) {
    throw new TypeError('exactly two client seeds are required');
  }
  [serverSeed, ...clientSeeds].forEach(hexToBytes);
  return JSON.stringify([
    COLLECTIVE_SEED_PROTOCOL,
    COLLECTIVE_PROTOCOL_ID,
    COLLECTIVE_PROTOCOL_VERSION,
    String(roomCode),
    String(ceremonyId),
    String(serverSeed),
    String(clientSeeds[0]),
    String(clientSeeds[1]),
  ]);
}

/**
 * gameSeed = SHA-256(material); fingerprint = SHA-256(gameSeed).
 * Raw contributions stay secret until reveal; fingerprint is public after lock.
 */
export async function deriveGameSeedAndFingerprint(input) {
  const gameSeed = await sha256Hex(encodeGameMaterial(input));
  const fingerprint = await sha256Hex(gameSeed);
  return { gameSeed, fingerprint };
}

function encodeRollBlock({ roomCode, ceremonyId, sequence, purpose }, block) {
  if (!Number.isInteger(sequence) || sequence < 1) {
    throw new TypeError('roll sequence must be a positive integer');
  }
  if (typeof purpose !== 'string' || !purpose) {
    throw new TypeError('roll purpose is required');
  }
  return JSON.stringify([
    COLLECTIVE_DERIVE_PROTOCOL,
    COLLECTIVE_PROTOCOL_ID,
    COLLECTIVE_PROTOCOL_VERSION,
    'roll',
    String(roomCode),
    String(ceremonyId),
    Number(sequence),
    String(purpose),
    Number(block),
  ]);
}

/**
 * Derive one roll from the game seed only (sequence + purpose). No dependence
 * on previous rolls — clients only need the seed and the roll list to audit.
 */
export async function deriveCollectiveRoll({
  gameSeed,
  roomCode,
  ceremonyId,
  sequence,
  purpose,
}) {
  const keyBytes = typeof gameSeed === 'string' ? hexToBytes(gameSeed) : new Uint8Array(gameSeed);
  const hmacKey = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const accepted = [];
  let rejectedBytes = 0;
  let block = 0;
  while (accepted.length < 2) {
    const signature = await crypto.subtle.sign(
      'HMAC',
      hmacKey,
      encoder.encode(encodeRollBlock({
        roomCode, ceremonyId, sequence, purpose,
      }, block)),
    );
    block += 1;
    for (const byte of new Uint8Array(signature)) {
      if (byte >= ACCEPT_LIMIT) {
        rejectedBytes += 1;
      } else {
        accepted.push((byte % 6) + 1);
        if (accepted.length === 2) break;
      }
    }
  }
  return {
    dice: accepted,
    rejectedBytes,
    blocks: block,
    source: COLLECTIVE_DICE_SOURCE,
    algorithm: COLLECTIVE_DICE_ALGORITHM,
  };
}

/** @deprecated use deriveGameSeedAndFingerprint; kept as alias for older call sites */
export async function deriveCollectiveKey(input) {
  const { gameSeed } = await deriveGameSeedAndFingerprint(input);
  return hexToBytes(gameSeed);
}

export async function verifyCollectiveTranscript(transcript) {
  if (!transcript || transcript.provider !== COLLECTIVE_DICE_PROVIDER
      || Number(transcript.protocolVersion) !== COLLECTIVE_PROTOCOL_VERSION
      || !transcript.serverSeed || !Array.isArray(transcript.clientSeeds)
      || transcript.clientSeeds.length !== 2
      || !Array.isArray(transcript.clientCommitments)
      || transcript.clientCommitments.length !== 2
      || !HEX_256.test(String(transcript.fingerprint))
      || !Array.isArray(transcript.rolls)) return false;

  const serverOk = await verifySeedCommitment({
    roomCode: transcript.roomCode,
    ceremonyId: transcript.ceremonyId,
    seat: -1,
    seed: transcript.serverSeed,
  }, transcript.serverCommitment);
  if (!serverOk) return false;
  for (const seat of [0, 1]) {
    if (!await verifySeedCommitment({
      roomCode: transcript.roomCode,
      ceremonyId: transcript.ceremonyId,
      seat,
      seed: transcript.clientSeeds[seat],
    }, transcript.clientCommitments?.[seat])) return false;
  }

  const { gameSeed, fingerprint } = await deriveGameSeedAndFingerprint({
    roomCode: transcript.roomCode,
    ceremonyId: transcript.ceremonyId,
    serverSeed: transcript.serverSeed,
    clientSeeds: transcript.clientSeeds,
  });
  if (transcript.fingerprint !== fingerprint) return false;
  if (transcript.gameSeed && transcript.gameSeed !== gameSeed) return false;

  for (let index = 0; index < transcript.rolls.length; index += 1) {
    const event = transcript.rolls[index];
    if (!event || event.sequence !== index + 1
        || typeof event.purpose !== 'string' || !event.purpose) return false;
    const derived = await deriveCollectiveRoll({
      gameSeed,
      roomCode: transcript.roomCode,
      ceremonyId: transcript.ceremonyId,
      sequence: event.sequence,
      purpose: event.purpose,
    });
    if (derived.dice[0] !== event.dice?.[0] || derived.dice[1] !== event.dice?.[1]
        || derived.rejectedBytes !== event.rejectedBytes
        || (event.proof?.blocks != null && derived.blocks !== event.proof.blocks)) {
      return false;
    }
  }
  return true;
}
