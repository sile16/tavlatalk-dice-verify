# tavlatalk-dice-verify

**Standalone, open-source verifier** for [TavlaTalk](https://tavlatalk.com)
transparent dice transcripts.

No TavlaTalk server, account, or game client is required. Point this tool at a
downloaded game JSON (or dice package) and it checks:

1. Dice event hash chain integrity  
2. Collective commit/reveal: server + both client seed commitments, and every
   roll derived from the revealed seeds  
3. Optional client ECDSA certifications (`tavlatalk-dice-cert-v1`)  
4. Optional game event ledger chain  
5. RANDOM.ORG signed transcripts (binding check; optional `--online` auth)

Protocol source of truth lives in the main TavlaTalk repo
([`sile16/tavlatalk`](https://github.com/sile16/tavlatalk) under
`site/public/play/`). This package mirrors those dependency-free modules so
anyone can audit a finished game offline.

## Requirements

- Node.js 18+ (Web Crypto)

## Install / run

```bash
git clone https://github.com/sile16/tavlatalk-dice-verify.git
cd tavlatalk-dice-verify
node bin/verify.mjs path/to/game.json
```

Or without cloning:

```bash
npx github:sile16/tavlatalk-dice-verify path/to/game.json
```

RANDOM.ORG games — also authenticate signatures with the vendor:

```bash
node bin/verify.mjs path/to/game.json --online
```

Exit code `0` means verified; `1` means failure; `2` means bad usage / I/O.

## Browser verifier

Serve this directory (any static server) and open `web/index.html`:

```bash
npm run serve
# open http://localhost:8765/web/
```

Drop a completed game JSON. Nothing is uploaded.

## Where to get a transcript

On TavlaTalk after a collective-dice game:

1. Download **verification YAML** or **full package** from the fair-dice panel, or  
2. Open the finished game in Review and download the game JSON.

Full packages use format `tavlatalk-dice-package-v1` and are unwrapped automatically.

## What “verified” means

- Revealed seeds recreate the fingerprints fixed at game start.  
- The documented generator recreates every archived dice pair.  
- The roll chain is intact.  
- Present client certifications (if any) verify under their published public keys.

It does **not** prove luck, skill, or that a different ceremony was never abandoned
before play.

## Protocol version

Transcripts pin a stable protocol id, not a git commit:

```text
tavlatalk-collective-v1@1
```

Defined as `COLLECTIVE_PROTOCOL_ID` / `COLLECTIVE_PROTOCOL_VERSION` in
`lib/transparent-dice.js` (mirrored from TavlaTalk). When the encoding changes,
bump the numeric version in **both** repositories together and release a new
verifier package tag.

## Compact fingerprints

Protocol commitments are full SHA-256 (64 hex). UIs may show the first 16 hex
characters for copy/compare. This tool always verifies against the full digests.

## Syncing with TavlaTalk

When the collective dice protocol changes in TavlaTalk, re-copy:

| This repo | TavlaTalk |
| --- | --- |
| `lib/transparent-dice.js` | `site/public/play/transparent-dice.js` |
| `lib/dice-protocol.js` | `site/public/play/dice-protocol.js` |
| `lib/dice-fingerprint.js` | `site/public/play/dice-fingerprint.js` |
| `lib/game-event-protocol.js` | `site/public/play/game-event-protocol.js` |

Then bump `version` in `package.json` and tag a release.

## License

MIT — same spirit as the public TavlaTalk protocol modules.
