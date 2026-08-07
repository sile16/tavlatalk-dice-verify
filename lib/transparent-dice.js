/**
 * Public, dependency-free primitives for TavlaTalk's collective dice protocol.
 *
 * The same implementation runs in the browser verifier and in the room
 * referee. Seeds are lowercase hex so transcripts are portable and canonical.
 */

export const COLLECTIVE_DICE_PROVIDER = 'tavlatalk-collective-v1';
export const COLLECTIVE_DICE_SOURCE = 'collective-commit-reveal-v1';
export const COLLECTIVE_DICE_ALGORITHM = 'hmac-sha256-byte-rejection-v1';
export const COLLECTIVE_COMMIT_PROTOCOL = 'tavlatalk-dice-commit-v1';
export const COLLECTIVE_DERIVE_PROTOCOL = 'tavlatalk-dice-derive-v1';
/** Numeric ceremony protocol version stored on each game. Bump when encodings change. */
export const COLLECTIVE_PROTOCOL_VERSION = 1;
/** Human-readable pin shared with the standalone verifier package. */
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

export function encodeSeedCommitment({ roomCode, ceremonyId, seat, seed }) {
  return JSON.stringify([
    COLLECTIVE_COMMIT_PROTOCOL,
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

export function encodeCollectiveKey({ roomCode, ceremonyId, serverSeed, clientSeeds }) {
  if (!Array.isArray(clientSeeds) || clientSeeds.length !== 2) {
    throw new TypeError('exactly two client seeds are required');
  }
  [serverSeed, ...clientSeeds].forEach(hexToBytes);
  return JSON.stringify([
    COLLECTIVE_DERIVE_PROTOCOL,
    String(roomCode),
    String(ceremonyId),
    String(serverSeed),
    String(clientSeeds[0]),
    String(clientSeeds[1]),
  ]);
}

export async function deriveCollectiveKey(input) {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    encoder.encode(encodeCollectiveKey(input)),
  );
  return new Uint8Array(digest);
}

function encodeRollBlock({ roomCode, ceremonyId, sequence, purpose, previousHash }, block) {
  return JSON.stringify([
    COLLECTIVE_DERIVE_PROTOCOL,
    'roll',
    String(roomCode),
    String(ceremonyId),
    Number(sequence),
    String(purpose),
    String(previousHash),
    Number(block),
  ]);
}

/**
 * Derives one roll independently from its canonical identity. Rejection
 * sampling removes modulo bias; rejected bytes are part of the public proof.
 */
export async function deriveCollectiveRoll({
  key,
  roomCode,
  ceremonyId,
  sequence,
  purpose,
  previousHash,
}) {
  const keyBytes = key instanceof Uint8Array ? key : new Uint8Array(key);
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
        roomCode, ceremonyId, sequence, purpose, previousHash,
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

export async function verifyCollectiveTranscript(transcript) {
  if (!transcript || transcript.provider !== COLLECTIVE_DICE_PROVIDER
      || !transcript.serverSeed || !Array.isArray(transcript.clientSeeds)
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
  const key = await deriveCollectiveKey({
    roomCode: transcript.roomCode,
    ceremonyId: transcript.ceremonyId,
    serverSeed: transcript.serverSeed,
    clientSeeds: transcript.clientSeeds,
  });
  for (const event of transcript.rolls) {
    const derived = await deriveCollectiveRoll({
      key,
      roomCode: transcript.roomCode,
      ceremonyId: transcript.ceremonyId,
      sequence: event.sequence,
      purpose: event.purpose,
      previousHash: event.previousHash,
    });
    if (derived.dice[0] !== event.dice?.[0] || derived.dice[1] !== event.dice?.[1]
        || derived.rejectedBytes !== event.rejectedBytes
        || derived.blocks !== event.proof?.blocks) return false;
  }
  return true;
}
