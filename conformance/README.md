# Geo conformance v1

This is a data-only portable contract. JSON array rows have inputs first and the expected answer last. The older vectors folder contains additional TypeScript geohash and Nostr fixtures. A port should report its supported operations explicitly.

| Group | Inputs | Result |
| --- | --- | --- |
| encode | latitude, longitude, integer precision | Exact lowercase hash. Empty string in this file denotes rejection. |
| distance | two latitude, longitude pairs | Great-circle metres on a 6,371,000 m sphere |
| bearing | two latitude, longitude pairs | Initial degrees clockwise from north |
| area | hash | Spherical square metres |
| journey | two latitude, longitude pairs, km/h | Straight-line minutes |
| turn | ax, ay, bx, by, cx, cy | Signed double triangle area |
| planning | times in minutes, positive weights | Maximum weighted time, sum of weighted times and weighted population standard deviation |

Coordinates in the numeric contract are latitude first. Geometry functions taking GeoJSON positions use longitude first. The geodesy destination function retains the original Rendezvous radius of 6,371,008.8 m. It can return an unwrapped longitude. Project local points only. A packed hash is a leading one bit followed by five bits per character, longitude first. Zero means invalid. Store packed values as a 64-bit integer or BigInt, never a JavaScript Number.

Hashes and decoded dyadic centres and half extents must agree exactly. Other numeric checks allow the greater of 1e-7 in the stated unit and 1e-12 relative, to accommodate trigonometric implementations. Compare field order, list order and failure cases. Review each changed expected answer against the contract before updating it.

## Reproduce in geohash-kit

Run `npm ci && npm run build && npm run vectors:check`. Install the wasm32-unknown-unknown Rust target, then run the following from the repository root.

```sh
(cd rust && cargo test && cargo build --release --examples)
npm run check:ports
npm run check:mobile
node scripts/benchmark.mjs
```

The port runner compares the shared scalar operations, core encode and decode fixtures, and 240 additional deterministic points at precisions 1–12. Rust also checks planning against the same file used by rendezvous-kit. Nostr, full polygon clipping, relay filtering and routing adapters remain TypeScript APIs. The shipped WASM binary is checked separately from a fresh build in CI. Run `npm run build:wasm` to rebuild it.

Kotlin/JVM uses mobile/Geo.kt directly. Swift uses mobile/Geo.swift, the adjacent Clang module and the Rust static library. The mobile runner needs kotlinc, a JDK and swiftc. Host checks do not exercise device hardware. With the appropriate SDK and Rust targets installed, run these from rust.

```sh
cargo rustc --lib --release --features ffi --target aarch64-apple-ios --crate-type staticlib
cargo rustc --lib --release --features ffi --target aarch64-linux-android --crate-type staticlib
cargo build --release --no-default-features --target thumbv7em-none-eabi
```

Link libforgesworn_geo.a for the selected Apple target and add mobile to the Swift import paths. On Android, include Geo.kt in the application or use the numeric C ABI from a native client. The embedded build includes the integer codec and planar predicates. The native builds add geodesy and weighted scoring.
