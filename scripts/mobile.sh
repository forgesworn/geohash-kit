#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
mkdir -p rust/target
kotlinc mobile/*.kt -include-runtime -d rust/target/geo.jar
(cd rust && cargo rustc --lib --release --features ffi --crate-type staticlib)
swiftc -I mobile mobile/*.swift -L rust/target/release -lforgesworn_geo -o rust/target/swift-check
node scripts/conformance.mjs --mobile
