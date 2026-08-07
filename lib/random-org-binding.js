/**
 * TavlaTalk binds each RANDOM.ORG signed roll to room/sequence context.
 * Kept here so the standalone CLI can check binding without the game server.
 */

export const RANDOM_ORG_DICE_PROVIDER = 'random-org-signed-v1';

export function encodeRandomOrgBinding({ roomCode, sequence, purpose, previousHash }) {
  return JSON.stringify([
    'tavlatalk-random-org-roll-v1',
    String(roomCode),
    Number(sequence),
    String(purpose),
    String(previousHash),
  ]);
}
