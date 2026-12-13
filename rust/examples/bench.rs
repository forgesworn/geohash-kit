//! Same varying-latitude geodesic workload as scripts/benchmark.mjs.
use forgesworn_geo::distance;
use std::{hint::black_box, time::Instant};
fn main() {
    for _ in 0..8 {
        let start = Instant::now();
        let mut sum = 0.;
        for i in 0..200000 {
            sum += distance(
                black_box(51.0 + f64::from(i % 1000) / 1000.),
                -0.1278,
                48.8566,
                2.3522,
            );
        }
        println!("{} {}", start.elapsed().as_secs_f64() * 1000., sum)
    }
}
