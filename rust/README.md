# forgesworn-geo

The core supports allocation-free encoding, decoding, prefix traversal, orientation and point membership. Use `default-features = false` on bare metal. The default build adds spherical area, distance, bearing, offline travel times and weighted group scores. The optional `ffi` feature exports a numeric C ABI for Swift and WebAssembly. No third-party dependencies.

```rust
use forgesworn_geo::encode;
let h = encode(51.5074, -0.1278, 6).unwrap();
assert_eq!(h.to_string(), "gcpvj0");
assert_eq!(h.parent().unwrap().to_string(), "gcpvj");
```

See the [cross-platform contract](https://github.com/forgesworn/geohash-kit/blob/main/conformance/README.md) for units, supported operations, bindings and test commands.
