//! Pointer-free numeric exports. All external symbols carry the geo_ prefix.
use super::*;
#[no_mangle]
pub extern "C" fn geo_encode(lat: f64, lon: f64, p: u32) -> u64 {
    encode(lat, lon, p).map_or(0, Hash::bits)
}
#[no_mangle]
pub extern "C" fn geo_axis(n: u64, i: u32) -> f64 {
    Hash::new(n).map_or(f64::NAN, |h| h.axis(i))
}
#[no_mangle]
pub extern "C" fn geo_area(n: u64) -> f64 {
    Hash::new(n).map_or(f64::NAN, Hash::area)
}
#[no_mangle]
pub extern "C" fn geo_distance(a: f64, b: f64, c: f64, d: f64) -> f64 {
    distance(a, b, c, d)
}
#[no_mangle]
pub extern "C" fn geo_bearing(a: f64, b: f64, c: f64, d: f64) -> f64 {
    bearing(a, b, c, d)
}
#[no_mangle]
pub extern "C" fn geo_journey(a: f64, b: f64, c: f64, d: f64, s: f64) -> f64 {
    journey(a, b, c, d, s)
}
#[no_mangle]
pub extern "C" fn geo_turn(x: f64, y: f64, bx: f64, by: f64, cx: f64, cy: f64) -> f64 {
    turn(x, y, bx, by, cx, cy)
}
