use super::{valid, Hash};
const R: f64 = 6_371_000.;

impl Hash {
    /// Spherical area in square metres.
    pub fn area(self) -> f64 {
        let [lat, _, dy, dx] = self.decode();
        4. * R * R * dx.to_radians() * lat.to_radians().cos() * dy.to_radians().sin()
    }
}
/// Haversine distance in metres between two valid latitude/longitude pairs.
pub fn distance(y: f64, x: f64, v: f64, u: f64) -> f64 {
    if !valid(y, x) || !valid(v, u) {
        return f64::NAN;
    }
    let a = ((v - y).to_radians() / 2.).sin().powi(2)
        + y.to_radians().cos() * v.to_radians().cos() * ((u - x).to_radians() / 2.).sin().powi(2);
    2. * R * a.sqrt().atan2((1. - a).max(0.).sqrt())
}
/// Initial great-circle bearing in degrees clockwise from north.
pub fn bearing(y: f64, x: f64, v: f64, u: f64) -> f64 {
    if !valid(y, x) || !valid(v, u) {
        return f64::NAN;
    }
    let dx = (u - x).to_radians();
    let (a, b) = (y.to_radians(), v.to_radians());
    ((dx.sin() * b.cos())
        .atan2(a.cos() * b.sin() - a.sin() * b.cos() * dx.cos())
        .to_degrees()
        + 360.)
        % 360.
}
/// Straight-line travel time at a fixed speed in kilometres per hour.
pub fn journey(y: f64, x: f64, v: f64, u: f64, speed: f64) -> f64 {
    if !speed.is_finite() || speed <= 0. {
        return f64::NAN;
    }
    distance(y, x, v, u) * 0.06 / speed
}
/// Weighted maximum, total and population standard deviation.
pub struct Scores {
    pub longest: f64,
    pub total: f64,
    pub spread: f64,
}
/// Evaluate a group of travellers, rejecting missing, negative or non-finite times.
pub fn fairness(times: &[f64], weights: &[f64]) -> Option<Scores> {
    if times.len() != weights.len() || times.is_empty() {
        return None;
    }
    let (mut total, mut longest, mut sum) = (0., 0.0_f64, 0.);
    for (&t, &w) in times.iter().zip(weights) {
        if !t.is_finite() || t < 0. || !w.is_finite() || w <= 0. {
            return None;
        }
        sum += w;
        total += w * t;
        longest = longest.max(w * t);
    }
    let mean = total / sum;
    let spread = (times
        .iter()
        .zip(weights)
        .map(|(t, w)| w * (t - mean).powi(2))
        .sum::<f64>()
        / sum)
        .sqrt();
    Some(Scores {
        longest,
        total,
        spread,
    })
}
