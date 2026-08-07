/**
 * Dependency-free public encoding/verifier for TavlaTalk dice events.
 *
 * This file is shared by the server-side roller and browser UI. Keeping one
 * exact encoder avoids a verifier that accidentally proves a different format.
 */

export const DICE_EVENT_PROTOCOL = 'tavlatalk-dice-event-v1';
export const TRANSPARENT_DICE_EVENT_PROTOCOL = 'tavlatalk-dice-event-v2';
export const DICE_GENESIS_HASH = '0'.repeat(64);

function bytesToHex(bytes) {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function encodeDiceEvent(previousHash, event) {
  if (event.eventProtocol === TRANSPARENT_DICE_EVENT_PROTOCOL) {
    return JSON.stringify([
      TRANSPARENT_DICE_EVENT_PROTOCOL,
      previousHash,
      event.sequence,
      event.purpose,
      event.dice[0],
      event.dice[1],
      event.source,
      event.algorithm,
      event.rejectedBytes,
      event.occurredAt,
      event.proof ?? null,
    ]);
  }
  return JSON.stringify([
    DICE_EVENT_PROTOCOL,
    previousHash,
    event.sequence,
    event.purpose,
    event.dice[0],
    event.dice[1],
    event.source,
    event.algorithm,
    event.rejectedBytes,
    event.occurredAt,
  ]);
}

export async function hashDiceEvent(previousHash, event) {
  if (!/^[0-9a-f]{64}$/.test(previousHash)) {
    throw new TypeError('previous dice-event hash must be 64 lowercase hex characters');
  }
  const encoded = new TextEncoder().encode(encodeDiceEvent(previousHash, event));
  return bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', encoded)));
}

export async function verifyDiceEvent(event) {
  if (!event || event.eventHash == null || event.previousHash == null) return false;
  try {
    return await hashDiceEvent(event.previousHash, event) === event.eventHash;
  } catch {
    return false;
  }
}

export async function verifyDiceChain(events) {
  if (!Array.isArray(events)) return false;
  let previousHash = DICE_GENESIS_HASH;
  for (let index = 0; index < events.length; index += 1) {
    const event = events[index];
    if (event?.sequence !== index + 1 || event.previousHash !== previousHash
        || !await verifyDiceEvent(event)) {
      return false;
    }
    previousHash = event.eventHash;
  }
  return true;
}
