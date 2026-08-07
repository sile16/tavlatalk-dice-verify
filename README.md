# tavlatalk-dice-verify

**Standalone, open-source verifier** for [TavlaTalk](https://tavlatalk.com)
collective dice transcripts (protocol **v2**).

This repository is the **source of truth** for the pure protocol modules. Each
published version is immutable. The verifier reads the transcript's provider,
protocol ID, and version, requires those identifiers to agree, and dispatches
to the matching implementation automatically.

## Protocol v2 (no roll hash chain)

1. Server + both browsers each contribute a 256-bit raw value (with per-party
   SHA-256 commitments during collection).
2. `gameSeed = SHA-256(encode(protocol ID/version, server, client0, client1, room, ceremony))`
3. `fingerprint = SHA-256(gameSeed)` — public after lock; raw stays secret until
   the game ends.
4. Each roll is `HMAC-SHA256(gameSeed, sequence, purpose, …)` with byte-rejection
   sampling. Rolls do **not** depend on previous rolls.
5. On reveal, recompute seed, fingerprint, and every roll; compare to the
   archived dice pairs (and optional client observation log).

Protocol pin: `tavlatalk-collective-v2@2`

## Requirements

Node.js 18+ (Web Crypto)

## Verify

```bash
git clone https://github.com/sile16/tavlatalk-dice-verify.git
cd tavlatalk-dice-verify
npm test
node bin/verify.mjs path/to/game.json
```

## Layout

| Path | Role |
| --- | --- |
| `lib/transparent-dice.js` | Strict version selection and document conversion |
| `lib/protocols/v2.js` | Immutable v2 commit, seed, roll, and verify code |
| `bin/verify.mjs` | CLI |
| `web/index.html` | Optional browser drop-file UI |

## TavlaTalk integration

TavlaTalk vendors a pinned copy of `lib/` with an upstream commit marker. This
keeps clean builds self-contained while making comparison with this public
reference repository straightforward.

## License

MIT
