#!/usr/bin/env bash
# Materialize the pinned public SDK entry without secrets or a second Git checkout.
# The output digest, not the downloaded archive or build success, authorizes use.
set -euo pipefail

SOURCE=7775242a0f7fd9ddcd3a7f6b0b88f94b22b7ccd5
CORE_NAME=kaicreator-domain-harness-0.11.11.tgz
HOST_CORE="apps/tally-host/dist/vendor/$CORE_NAME"
BUSINESS_CORE="packages/tally-engineering-business/dist/vendor/$CORE_NAME"

if [ ! -f "$HOST_CORE" ]; then
  work="$(mktemp -d)"
  trap 'rm -rf "$work"' EXIT
  for attempt in 1 2 3; do
    if node --input-type=module -e 'import{writeFileSync}from"node:fs";const r=await fetch(process.argv[1]);if(!r.ok)throw Error("HTTP_"+r.status);const b=Buffer.from(await r.arrayBuffer());if(!b.length||b.length>536870912)throw Error("SOURCE_SIZE");writeFileSync(process.argv[2],b)' \
      "https://codeload.github.com/kaicreator-mm/domain-harness/tar.gz/$SOURCE" "$work/source.tar.gz"; then
      break
    fi
    test "$attempt" -lt 3
    sleep "$attempt"
  done
  mkdir "$work/source"
  tar -xzf "$work/source.tar.gz" -C "$work/source" --strip-components=1
  test "$(sha256sum "$work/source/package.json" | cut -d' ' -f1)" = c9eab4f5095efb35c7ea1e21303c6371a23b6e6d55e711ea9f883c24fc513bc9
  test "$(sha256sum "$work/source/package-lock.json" | cut -d' ' -f1)" = d1fa8732a6998086228dd7cf3a4a6800be9b7d87a9db089bab47d7733544d1fe
  test "$(node -p 'process.versions.node')" = 24.21.0
  test "$(npm --version)" = 11.19.0
  npm --prefix "$work/source" ci --ignore-scripts --no-audit --no-fund --registry=https://registry.npmmirror.com
  npm --prefix "$work/source" run build --workspace=@kaicreator/domain-harness
  mkdir "$work/pack"
  npm --prefix "$work/source" pack --ignore-scripts --workspace=@kaicreator/domain-harness --pack-destination "$work/pack"
  mkdir -p "$(dirname "$HOST_CORE")"
  cp "$work/pack/$CORE_NAME" "$HOST_CORE"
fi

node scripts/v220/sdk-digest.mjs core "$HOST_CORE"
mkdir -p "$(dirname "$BUSINESS_CORE")"
cp "$HOST_CORE" "$BUSINESS_CORE"
node scripts/v220/sdk-digest.mjs core "$BUSINESS_CORE"
echo "V220_SDK_CORE_SOURCE=$SOURCE"
echo V220_SDK_CORE_SHA256=5ea2a438f891cd7302b5e0764afa6bb35f341444166907e63ca48a233334e4d3
