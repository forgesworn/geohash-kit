//! Allocation-free geohash, local geometry and spherical journey calculations.
//! The leading one bit preserves precision and leading zeros across language boundaries.
#![cfg_attr(not(feature = "std"), no_std)]
#![deny(unsafe_code)]
#[cfg(feature = "std")]
mod metrics;
#[cfg(test)]
mod tests;
#[cfg(feature = "std")]
pub use metrics::*;
#[cfg(feature = "ffi")]
#[allow(unsafe_code)]
pub mod ffi;

const ALPHABET: &[u8; 32] = b"0123456789bcdefghjkmnpqrstuvwxyz";

/// A validated packed geohash containing one to twelve base32 digits.
#[derive(Debug, Clone, Copy, Eq, PartialEq)]
pub struct Hash(u64);

impl Hash {
    /// Validate a packed value from a client.
    pub fn new(n: u64) -> Option<Self> {
        let len = 64 - n.leading_zeros();
        ((6..=61).contains(&len) && (len - 1).is_multiple_of(5)).then_some(Self(n))
    }
    /// Return the portable integer representation.
    pub fn bits(self) -> u64 {
        self.0
    }
    /// The immediately coarser cell, or None at precision one.
    pub fn parent(self) -> Option<Self> {
        Self::new(self.0 >> 5)
    }
    /// Centre latitude, longitude and the corresponding half extents in degrees.
    pub fn decode(self) -> [f64; 4] {
        let mut lo = [-90., -180.];
        let mut hi = [90., 180.];
        for bit in (0..63 - self.0.leading_zeros()).rev() {
            let a = ((bit + 1 + self.0.leading_zeros()) & 1) as usize;
            let mid = (lo[a] + hi[a]) * 0.5;
            if self.0 & (1 << bit) == 0 {
                hi[a] = mid
            } else {
                lo[a] = mid
            }
        }
        [
            (lo[0] + hi[0]) * 0.5,
            (lo[1] + hi[1]) * 0.5,
            (hi[0] - lo[0]) * 0.5,
            (hi[1] - lo[1]) * 0.5,
        ]
    }
    /// Read one decoded component, or NaN for an invalid index.
    pub fn axis(self, index: u32) -> f64 {
        self.decode()
            .get(index as usize)
            .copied()
            .unwrap_or(f64::NAN)
    }
}

impl core::str::FromStr for Hash {
    type Err = ();
    fn from_str(s: &str) -> Result<Self, ()> {
        if s.is_empty() || s.len() > 12 {
            return Err(());
        }
        let mut n = 1;
        for b in s.bytes() {
            n = n << 5 | ALPHABET.iter().position(|&ch| ch == b).ok_or(())? as u64;
        }
        Ok(Self(n))
    }
}

impl core::fmt::Display for Hash {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        use core::fmt::Write;
        for i in (0..(63 - self.0.leading_zeros()) / 5).rev() {
            f.write_char(ALPHABET[((self.0 >> (5 * i)) & 31) as usize] as char)?;
        }
        Ok(())
    }
}

fn valid(lat: f64, lon: f64) -> bool {
    (-90.0..=90.0).contains(&lat) && (-180.0..=180.0).contains(&lon)
}
/// Interleave longitude and latitude bits. Exact midpoints select the higher half.
pub fn encode(lat: f64, lon: f64, precision: u32) -> Option<Hash> {
    if !valid(lat, lon) || precision == 0 {
        return None;
    }
    let mut n = 1;
    let point = [lon, lat];
    let mut min = [-180., -90.];
    let mut max = [180., 90.];
    for bit in 0..precision.min(12) * 5 {
        let a = (bit & 1) as usize;
        let mid = (min[a] + max[a]) * 0.5;
        n <<= 1;
        if point[a] >= mid {
            n |= 1;
            min[a] = mid
        } else {
            max[a] = mid
        }
    }
    Some(Hash(n))
}

/// Signed double area of an oriented triangle in the coordinate plane.
pub fn turn(x: f64, y: f64, bx: f64, by: f64, cx: f64, cy: f64) -> f64 {
    (bx - x) * (cy - y) - (by - y) * (cx - x)
}

/// Ray crossing test for a simple ring. The last vertex joins the first automatically.
pub fn inside(point: [f64; 2], ring: &[[f64; 2]]) -> bool {
    let Some(&mut_start) = ring.last() else {
        return false;
    };
    let [x, y] = point;
    let [mut x0, mut y0] = mut_start;
    let mut hit = false;
    for &[x1, y1] in ring {
        if (y1 > y) != (y0 > y) && x < (x0 - x1) * (y - y1) / (y0 - y1) + x1 {
            hit = !hit
        }
        x0 = x1;
        y0 = y1
    }
    hit
}
