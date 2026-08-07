/**
 * Version-aware entry point for TavlaTalk collective dice protocols.
 *
 * Published protocol implementations are immutable. Add a new module and
 * register it here; never change dispatch for an existing protocol identity.
 */

import * as v2 from './protocols/v2.js';

export * from './protocols/v2.js';

const PROTOCOLS = Object.freeze([v2]);

function advertisedIdentity(input = {}) {
  const ceremony = input.diceProtocol?.ceremony || input.ceremony || input;
  return {
    provider: input.diceProtocol?.provider || ceremony?.provider || input.protocol?.provider || null,
    id: input.diceProtocol?.protocolId || ceremony?.protocolId || input.protocol?.id || null,
    version: ceremony?.protocolVersion ?? input.protocol?.version ?? null,
  };
}

/** Select an immutable implementation and reject contradictory metadata. */
export function selectDiceProtocol(input) {
  const identity = advertisedIdentity(input);
  const matches = PROTOCOLS.filter((protocol) => (
    identity.id === protocol.COLLECTIVE_PROTOCOL_ID
    || identity.provider === protocol.COLLECTIVE_DICE_PROVIDER
    || Number(identity.version) === protocol.COLLECTIVE_PROTOCOL_VERSION
  ));
  if (matches.length !== 1) {
    throw new Error('unsupported or ambiguous TavlaTalk dice protocol');
  }
  const protocol = matches[0];
  if ((identity.id && identity.id !== protocol.COLLECTIVE_PROTOCOL_ID)
      || (identity.provider && identity.provider !== protocol.COLLECTIVE_DICE_PROVIDER)
      || (identity.version != null
        && Number(identity.version) !== protocol.COLLECTIVE_PROTOCOL_VERSION)) {
    throw new Error('inconsistent TavlaTalk dice protocol identifiers');
  }
  return protocol;
}

/** Verify with the implementation selected by the transcript's locked identity. */
export async function verifyDiceTranscript(transcript) {
  try {
    const protocol = selectDiceProtocol(transcript);
    return await protocol.verifyCollectiveTranscript(transcript);
  } catch {
    return false;
  }
}

export function diceTranscriptFromDocument(document) {
  const payload = document?.format === 'tavlatalk-dice-package-v1' && document.game
    ? document.game : document;
  if (!payload || typeof payload !== 'object') {
    throw new TypeError('dice document must be an object');
  }
  if (payload.format === 'tavlatalk-transparent-dice-verification'
      || payload.format === 'tavlatalk-dice-pregame-observation') {
    const events = payload.dice_rolls?.events || payload.dice_observed?.events || [];
    return {
      provider: payload.protocol?.provider,
      protocolId: payload.protocol?.id,
      protocolVersion: payload.protocol?.version,
      roomCode: payload.game?.room_code,
      ceremonyId: payload.game?.ceremony_id,
      serverSeed: payload.server?.random,
      serverCommitment: payload.server?.fingerprint,
      clientSeeds: [
        payload.user_1?.random ?? payload.clients?.[0]?.data,
        payload.user_2?.random ?? payload.clients?.[1]?.data,
      ],
      clientCommitments: [
        payload.user_1?.fingerprint ?? payload.clients?.[0]?.fingerprint,
        payload.user_2?.fingerprint ?? payload.clients?.[1]?.fingerprint,
      ],
      fingerprint: payload.server?.stream_fingerprint ?? payload.stream?.fingerprint,
      gameSeed: payload.server?.game_seed,
      rolls: events.map((event) => ({
        sequence: event.sequence,
        purpose: event.purpose,
        dice: event.values ?? event.dice,
        rejectedBytes: event.rejected_bytes ?? event.rejectedBytes,
        proof: {
          blocks: event.proof?.hmac_blocks ?? event.proof?.blocks,
        },
      })),
    };
  }
  const ceremony = payload.diceProtocol?.ceremony;
  if (!ceremony) throw new TypeError('document has no dice ceremony');
  return {
    ...ceremony,
    provider: payload.diceProtocol?.provider || ceremony.provider,
    protocolId: payload.diceProtocol?.protocolId || ceremony.protocolId,
    protocolVersion: ceremony.protocolVersion,
    fingerprint: ceremony.fingerprint || payload.diceProtocol?.fingerprint,
    rolls: Array.isArray(payload.rolls) ? payload.rolls : [],
  };
}

/** Convert a replay or receipt, select its protocol, and verify its contents. */
export async function verifyDiceDocument(document) {
  try {
    const transcript = diceTranscriptFromDocument(document);
    const protocol = selectDiceProtocol(transcript);
    return {
      verified: await protocol.verifyCollectiveTranscript(transcript),
      transcript,
      protocol,
    };
  } catch (error) {
    return { verified: false, transcript: null, protocol: null, error };
  }
}

export function supportedDiceProtocols() {
  return PROTOCOLS.map((protocol) => Object.freeze({
    id: protocol.COLLECTIVE_PROTOCOL_ID,
    provider: protocol.COLLECTIVE_DICE_PROVIDER,
    version: protocol.COLLECTIVE_PROTOCOL_VERSION,
  }));
}
