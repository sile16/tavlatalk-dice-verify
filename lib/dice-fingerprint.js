/**
 * Compact display fingerprints and optional ECDSA client certification.
 *
 * Protocol commitments stay full SHA-256 (64 hex). Display / copy-paste uses a
 * shorter, non-secret truncation so players can compare values by eye without
 * pasting 64-character digests. Web Crypto does not expose SHA-3; truncated
 * SHA-256 is the portable equivalent for this UX (not a second commitment
 * algorithm).
 */

export const DICE_CERT_PROTOCOL = 'tavlatalk-dice-cert-v1';
export const COMPACT_FINGERPRINT_CHARS = 16;
export const ECDSA_CURVE = 'P-256';

const encoder = new TextEncoder();
const HEX = /^[0-9a-f]+$/iu;

export function compactFingerprint(hex, chars = COMPACT_FINGERPRINT_CHARS) {
  const value = String(hex || '').toLowerCase();
  if (!value || !HEX.test(value)) return '';
  return value.slice(0, Math.min(chars, value.length));
}

export function formatFingerprintBlock({
  me,
  server,
  opponent,
  ceremonyId = null,
  roomCode = null,
} = {}) {
  const lines = [];
  if (roomCode) lines.push(`room: ${roomCode}`);
  if (ceremonyId) lines.push(`ceremony: ${ceremonyId}`);
  lines.push(`me: ${me || '?'}`);
  lines.push(`server: ${server || '?'}`);
  lines.push(`opponent: ${opponent || '?'}`);
  return `${lines.join('\n')}\n`;
}

function bytesToHex(bytes) {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex) {
  const value = String(hex || '').toLowerCase();
  if (!HEX.test(value) || value.length % 2) throw new TypeError('invalid hex');
  return Uint8Array.from(value.match(/../g), (pair) => Number.parseInt(pair, 16));
}

export async function publicKeyThumbprint(jwk) {
  if (!jwk || jwk.kty !== 'EC' || !jwk.x || !jwk.y) return null;
  const canonical = JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y });
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(canonical)));
  return bytesToHex(digest);
}

export async function generateDiceCertKeyPair() {
  const keyPair = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: ECDSA_CURVE },
    true,
    ['sign', 'verify'],
  );
  const publicKey = await crypto.subtle.exportKey('jwk', keyPair.publicKey);
  const privateKey = await crypto.subtle.exportKey('jwk', keyPair.privateKey);
  // Drop private-use fields that some runtimes attach.
  const publicJwk = {
    kty: publicKey.kty,
    crv: publicKey.crv,
    x: publicKey.x,
    y: publicKey.y,
    ext: true,
    key_ops: ['verify'],
  };
  const privateJwk = {
    kty: privateKey.kty,
    crv: privateKey.crv,
    x: privateKey.x,
    y: privateKey.y,
    d: privateKey.d,
    ext: true,
    key_ops: ['sign'],
  };
  const thumbprint = await publicKeyThumbprint(publicJwk);
  return { publicJwk, privateJwk, thumbprint };
}

export function encodeDiceCertification({
  roomCode,
  ceremonyId,
  gameId,
  serverCommitment,
  headHash,
  seat,
  publicKeyThumbprint: thumbprint,
}) {
  return JSON.stringify([
    DICE_CERT_PROTOCOL,
    String(roomCode),
    String(ceremonyId),
    String(gameId || ''),
    String(serverCommitment),
    String(headHash || ''),
    Number(seat),
    String(thumbprint || ''),
  ]);
}

export async function signDiceCertification(privateJwk, payload) {
  const key = await crypto.subtle.importKey(
    'jwk',
    privateJwk,
    { name: 'ECDSA', namedCurve: ECDSA_CURVE },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    encoder.encode(typeof payload === 'string' ? payload : encodeDiceCertification(payload)),
  );
  return bytesToHex(new Uint8Array(signature));
}

export async function verifyDiceCertification(publicJwk, payload, signatureHex) {
  try {
    if (!publicJwk || !signatureHex) return false;
    const key = await crypto.subtle.importKey(
      'jwk',
      publicJwk,
      { name: 'ECDSA', namedCurve: ECDSA_CURVE },
      false,
      ['verify'],
    );
    return crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      hexToBytes(signatureHex),
      encoder.encode(typeof payload === 'string' ? payload : encodeDiceCertification(payload)),
    );
  } catch {
    return false;
  }
}

export function isPublicJwk(value) {
  return Boolean(
    value
    && value.kty === 'EC'
    && value.crv === ECDSA_CURVE
    && typeof value.x === 'string'
    && typeof value.y === 'string'
    && !value.d,
  );
}

/**
 * Live inspector model: three columns (me / server / opponent) with progressive
 * reveal. Opponent and server raw data stay "?" until terminal reveal.
 */
export function buildDiceInspectorModel({
  ceremony,
  mySeat,
  localAudit,
  localSeed = null,
  localPublicKey = null,
  localPrivateAvailable = false,
  verificationReport = null,
  certifications = null,
} = {}) {
  if (!ceremony?.serverCommitment) return null;
  const seat = [0, 1].includes(mySeat) ? mySeat : null;
  const oppSeat = seat === 0 ? 1 : seat === 1 ? 0 : null;
  const revealed = ceremony.status === 'revealed'
    || Boolean(ceremony.serverSeed && ceremony.clientSeeds?.every(Boolean));
  const meFp = seat != null ? ceremony.clientCommitments?.[seat] : null;
  const oppFp = oppSeat != null ? ceremony.clientCommitments?.[oppSeat] : null;
  const serverFp = ceremony.serverCommitment;
  const rolls = Object.values(localAudit?.rolls || {})
    .sort((a, b) => a.sequence - b.sequence)
    .map((entry) => ({ sequence: entry.sequence, dice: entry.dice }));
  const certs = certifications || ceremony.clientCertifications || [null, null];
  const meCert = seat != null ? certs[seat] : null;
  const oppCert = oppSeat != null ? certs[oppSeat] : null;
  const cryptoOk = verificationReport?.dice_rolls?.cryptographic_status === 'matches';
  const localOk = verificationReport?.browser_observation?.verification_status === 'matches';
  const verified = verificationReport?.game?.verification_status === 'VERIFIED';

  return {
    ceremonyId: ceremony.ceremonyId,
    roomCode: ceremony.roomCode,
    status: ceremony.status,
    revealed,
    verified,
    cryptoOk,
    localOk,
    fingerprints: {
      me: meFp,
      meCompact: compactFingerprint(meFp),
      server: serverFp,
      serverCompact: compactFingerprint(serverFp),
      opponent: oppFp,
      opponentCompact: compactFingerprint(oppFp),
      copyText: formatFingerprintBlock({
        me: compactFingerprint(meFp) || (seat == null ? '(spectator)' : '?'),
        server: compactFingerprint(serverFp) || '?',
        opponent: compactFingerprint(oppFp) || '?',
        ceremonyId: ceremony.ceremonyId,
        roomCode: ceremony.roomCode,
      }),
      copyFullText: formatFingerprintBlock({
        me: meFp || (seat == null ? '(spectator)' : '?'),
        server: serverFp || '?',
        opponent: oppFp || '?',
        ceremonyId: ceremony.ceremonyId,
        roomCode: ceremony.roomCode,
      }),
    },
    columns: {
      me: {
        label: 'Me',
        fingerprint: meFp,
        fingerprintCompact: compactFingerprint(meFp),
        data: revealed
          ? (ceremony.clientSeeds?.[seat] || null)
          : (localSeed || (seat != null ? '(held locally)' : null)),
        dataHidden: !revealed && !localSeed,
        dataLabel: revealed ? 'revealed seed' : 'local seed',
        publicKeyThumbprint: localPublicKey
          ? null // filled by caller async if needed
          : null,
        publicKey: localPublicKey,
        rolls,
        certification: meCert,
        canCertify: Boolean(verified && localPrivateAvailable && !meCert),
        arrow: '→ server',
      },
      server: {
        label: 'Server',
        fingerprint: serverFp,
        fingerprintCompact: compactFingerprint(serverFp),
        data: revealed ? ceremony.serverSeed : null,
        dataHidden: !revealed,
        dataLabel: revealed ? 'revealed seed' : 'committed (hidden)',
        headHash: verificationReport?.server?.total_fingerprint || null,
        headStatus: verificationReport?.server?.total_fingerprint_status || null,
        fingerprintStatus: verificationReport?.server?.fingerprint_status || null,
        highlight: Boolean(revealed && cryptoOk),
      },
      opponent: {
        label: 'Opponent',
        fingerprint: oppFp,
        fingerprintCompact: compactFingerprint(oppFp),
        data: revealed ? (ceremony.clientSeeds?.[oppSeat] || null) : null,
        dataHidden: !revealed,
        dataLabel: revealed ? 'revealed seed' : 'unknown until end',
        publicKey: ceremony.clientPublicKeys?.[oppSeat] || null,
        certification: oppCert,
      },
    },
    derivedRolls: verificationReport?.dice_rolls?.events?.map((event) => ({
      sequence: event.sequence,
      values: event.values,
      reproduced: event.reproduced_values,
      status: event.verification_status,
    })) || null,
    mermaid: buildDiceMermaid({
      meFp: compactFingerprint(meFp) || '?',
      serverFp: compactFingerprint(serverFp) || '?',
      oppFp: compactFingerprint(oppFp) || '?',
      revealed,
      verified,
      rollCount: rolls.length,
    }),
  };
}

export function buildDiceMermaid({
  meFp, serverFp, oppFp, revealed, verified, rollCount = 0,
}) {
  const meData = revealed ? 'seed revealed' : 'local seed held';
  const serverData = revealed ? 'seed revealed' : '?';
  const oppData = revealed ? 'seed revealed' : '?';
  const end = verified ? 'VERIFIED' : revealed ? 'revealed' : 'playing';
  return [
    'flowchart LR',
    `  Me["Me<br/>fp ${meFp}<br/>${meData}<br/>${rollCount} rolls"]`,
    `  Server["Server<br/>fp ${serverFp}<br/>${serverData}"]`,
    `  Opp["Opponent<br/>fp ${oppFp}<br/>${oppData}"]`,
    '  Me -->|commit| Server',
    '  Opp -->|commit| Server',
    `  Server --> Result["${end}"]`,
  ].join('\n');
}
