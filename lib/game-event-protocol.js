/**
 * Canonical, dependency-free hash chain for authoritative game events.
 * Payload keys are sorted recursively so downloaded JSON verifies independent
 * of object insertion order or parser implementation.
 */

export const GAME_EVENT_PROTOCOL_V1 = 'tavlatalk-game-event-v1';
export const GAME_EVENT_PROTOCOL_V2 = 'tavlatalk-game-event-v2';
export const GAME_EVENT_PROTOCOL = GAME_EVENT_PROTOCOL_V2;
export const GAME_EVENT_GENESIS_HASH = '0'.repeat(64);
const SUPPORTED_PROTOCOLS = new Set([GAME_EVENT_PROTOCOL_V1, GAME_EVENT_PROTOCOL_V2]);

function canonicalValue(value) {
  if (Array.isArray(value)) return value.map(canonicalValue);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value).sort().map((key) => [key, canonicalValue(value[key])]),
    );
  }
  return value;
}

function bytesToHex(bytes) {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function encodeGameEvent(previousHash, event, protocol = GAME_EVENT_PROTOCOL) {
  return JSON.stringify([
    protocol,
    previousHash,
    Number(event.sequence),
    String(event.type),
    String(event.occurredAt),
    canonicalValue(event.payload ?? null),
  ]);
}

export async function hashGameEvent(previousHash, event, protocol = GAME_EVENT_PROTOCOL) {
  if (!/^[0-9a-f]{64}$/.test(String(previousHash))) {
    throw new TypeError('previous game-event hash must be 64 lowercase hex characters');
  }
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(encodeGameEvent(previousHash, event, protocol)),
  );
  return bytesToHex(new Uint8Array(digest));
}

export async function appendGameEvent(ledger, {
  type,
  payload = null,
  occurredAt = new Date().toISOString(),
}) {
  if (!ledger || !SUPPORTED_PROTOCOLS.has(ledger.protocol) || !Array.isArray(ledger.events)) {
    throw new TypeError('invalid game event ledger');
  }
  const previousHash = ledger.headHash || GAME_EVENT_GENESIS_HASH;
  const event = {
    sequence: ledger.events.length + 1,
    type,
    occurredAt,
    payload,
    previousHash,
  };
  event.eventHash = await hashGameEvent(previousHash, event, ledger.protocol);
  ledger.events.push(event);
  ledger.headHash = event.eventHash;
  return event;
}

export function createGameEventLedger() {
  return {
    protocol: GAME_EVENT_PROTOCOL,
    headHash: GAME_EVENT_GENESIS_HASH,
    events: [],
  };
}

export async function verifyGameEventLedger(ledger) {
  if (!ledger || !SUPPORTED_PROTOCOLS.has(ledger.protocol) || !Array.isArray(ledger.events)) {
    return false;
  }
  let previousHash = GAME_EVENT_GENESIS_HASH;
  for (let index = 0; index < ledger.events.length; index += 1) {
    const event = ledger.events[index];
    if (event?.sequence !== index + 1 || event.previousHash !== previousHash
        || await hashGameEvent(previousHash, event, ledger.protocol) !== event.eventHash) return false;
    previousHash = event.eventHash;
  }
  return ledger.headHash === previousHash;
}
