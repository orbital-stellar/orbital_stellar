#!/usr/bin/env bash
#
# Proves that the extender running on testnet is the code in this repository:
# builds it from source, then compares it with the recorded hash and with what
# the network is running.
#
#   ./verify-extender.sh              build and compare
#   ./verify-extender.sh --build-only build and print the hash
#
# Needs rustup and stellar-cli 30.1.0: another CLI version produces different
# bytes from the same source. Linux and Windows (Git Bash) give the same hash.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

CLI_VERSION="30.1.0"
WASM="target/verified/orbital_rent_extender.wasm"

if ! stellar --version 2>/dev/null | grep -q "^stellar ${CLI_VERSION} "; then
  echo "error: this needs stellar-cli ${CLI_VERSION}." >&2
  exit 2
fi

hash_of() { sha256sum "$1" | cut -d' ' -f1; }

# source_repo tells explorers where the code lives (SEP-55).
stellar contract build --locked --package orbital-rent-extender --out-dir target/verified \
  --meta source_repo=github:orbital-stellar/orbital_stellar
built="$(hash_of "$WASM")"
echo "built from source  $built"
if [ "${1:-}" = "--build-only" ]; then exit 0; fi

field() { sed -n "/\"rentExtender\"/,/}/s/.*\"$1\": \"\([^\"]*\)\".*/\1/p" testnet.json; }
id="$(field contractId)"
recorded="$(field wasmHash)"
stellar contract fetch --network testnet --id "$id" --out-file target/verified/onchain.wasm
running="$(hash_of target/verified/onchain.wasm)"
echo "recorded           $recorded"
echo "running on testnet $running  ($id)"

if [ "$built" != "$recorded" ] || [ "$built" != "$running" ]; then
  echo "error: these are not the same code." >&2
  exit 1
fi
echo "All three match."
