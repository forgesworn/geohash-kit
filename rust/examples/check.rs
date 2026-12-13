use forgesworn_geo::*;
use std::io::{self, BufRead};
fn main() {
    for line in io::stdin().lock().lines() {
        let line = line.unwrap();
        let (op, args) = line.split_once(' ').unwrap();
        let a: Vec<f64> = args
            .split_whitespace()
            .map(|v| v.parse().unwrap())
            .collect();
        match op {
            "encode" => println!(
                "{}",
                encode(a[0], a[1], a[2] as u32)
                    .map(|h| h.to_string())
                    .unwrap_or_default()
            ),
            "axis" => println!(
                "{}",
                Hash::new(args.split_whitespace().next().unwrap().parse().unwrap())
                    .unwrap()
                    .axis(a[1] as u32)
            ),
            "area" => println!("{}", Hash::new(args.parse().unwrap()).unwrap().area()),
            "bearing" => println!("{}", bearing(a[0], a[1], a[2], a[3])),
            "distance" => println!("{}", distance(a[0], a[1], a[2], a[3])),
            "journey" => println!("{}", journey(a[0], a[1], a[2], a[3], a[4])),
            "turn" => println!("{}", turn(a[0], a[1], a[2], a[3], a[4], a[5])),
            "planning" => {
                let (t, w) = a.split_at(a.len() / 2);
                let s = fairness(t, w).unwrap();
                println!("{} {} {}", s.longest, s.total, s.spread)
            }
            _ => panic!("unknown operation"),
        }
    }
}
