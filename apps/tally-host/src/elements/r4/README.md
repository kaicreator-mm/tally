# Tally Host Domain Elements R4 offline snapshot

- Repository: `kaicreator-mm/domain-elements`
- Implementation commit: `c0b03c7362f665f5b3ec2837173e9ea341631660`
- Implementation tree: `4d540012d87e3aa8bc4f06650a5b8ff5c3dd1fcc`
- Package: `@kaicreator/de-exchange@0.1.0-alpha.4` (plain Node 24 ESM, zero runtime npm dependencies)
- Evidence commit: `de32a60b05a3168ea8bf459d733b3fed3ae67672` (tree `b6bd98e6f0aa62ee4fb3f6ca3f78c63577eff954`)
- Verbatim upstream lock: `source-lock.json` (`docs/r4/validation/source-lock.json`, SHA-256 `765392777d50ea9d3313f705d60fd3d5de810a37e4d5692b564eb1c975eef227`)

## Minimal offline runtime closure

Copied byte-for-byte from git blobs at the implementation commit (never from moving branches):

- `index.mjs` (package entry exporting all four IDs)
- `rclone.mjs` (`storage.rclone`)
- `manifest.mjs` (`artifact.manifest`)
- `exchange.mjs` (`artifact.exchange`)
- `handoff.mjs` (`agent.handoff.package`; imports only `manifest.mjs` and `node:crypto`)
- `package.json`, `elements.json` (locked package identity and four-ID metadata)
- `contracts.mjs` (`packages/cli/contracts.mjs`, pure standalone contract validator; selected instead of `registry.mjs`/`bindings.mjs`/`catalog.json` because those pull all R3 packages and npm package names)

Tally binds the four IDs explicitly in `continuity/exchange/elements.ts` and loads these local files only (lazily via `createRequire` on first exchange use, so `.ts`-only legacy controlled compositions and disabled-feature Hosts still boot R8.1 routes without loading exchange runtime). Neither development nor staged Tally resolves or imports a sibling checkout or `@kaicreator/de-exchange` from npm. Tally Host owns all real I/O: absolute executable path, rclone config and environment isolation, remoteKey/rootKey approved roots, staging, runner, timeouts and SHA-256 byte readback.

## License status

Upstream at `c0b03c7` has no `LICENSE`/`COPYING`/`NOTICE` file and no `license` field in root or `packages/exchange/package.json`. `pin.json` records `license.status = "NOT_DECLARED_UPSTREAM"` (`spdx: null`) rather than inventing an MIT/Apache grant.

## Pin verification

`pin.json` records SHA-256, byte length, git blob SHA-1 and source path for every runtime file and the SHA-256 of `source-lock.json`. T01 tests recompute SHA-256 from local bytes and verify each file matches the verbatim `source-lock.json` entry. `scripts/v220/package/stage.mjs` copies these runtime files into staged `apps/tally-host/src/elements/r4/` and covers them in staged `integrity.json`.

## Upgrade and rollback

1. Upgrade: in Domain Elements, land and separately validate a new linear commit; regenerate its official `source-lock.json`; copy the minimal closure above from git blobs of the new implementation commit into a fresh directory; verify every SHA-256 and all four contract-checked ID calls; replace this directory together with `pin.json` and `source-lock.json` in one review; run T01 tests, runtime gate and clean stage parity.
2. Rollback: revert only the Tally R4 snapshot directory (`pin.json`, `source-lock.json` and runtime files) and the T01 Host composition wiring to the previous reviewed snapshot; never rewrite Tally migrations/history or Domain Elements commits. Previously persisted Tally exchange mappings reference only logical `remoteKey`/`rootKey`; unknown roots after rollback report `UNCONFIGURED` while R8.1 continuity handoff/receipt paths keep working.
