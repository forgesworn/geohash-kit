use super::*;
#[test]
fn identity() {
    let h = encode(0., 0., 5).unwrap();
    assert_eq!(h.to_string(), "s0000");
    assert_eq!(h, "s0000".parse().unwrap());
    assert_eq!(h.parent().unwrap().to_string(), "s000");
    assert_eq!(encode(-90., -180., 12).unwrap().to_string(), "000000000000");
    assert!(Hash::new(0).is_none());
    assert!(Hash::new(1).is_none());
    assert!("a".parse::<Hash>().is_err());
    assert!(encode(f64::NAN, 0., 3).is_none());
    assert!(encode(0., 0., 0).is_none());
}
#[test]
fn finite_metrics() {
    assert!(journey(0., 0., 0., 1., 0.).is_nan());
    assert!(distance(91., 0., 0., 1.).is_nan());
    assert!(fairness(&[0., 1.], &[0., 1.]).is_none());
}

#[test]
fn planar_and_axis_order() {
    let triangle = [[0., 0.], [2., 0.], [0., 2.]];
    assert!(inside([0.4, 0.4], &triangle));
    assert!(!inside([1.5, 1.5], &triangle));
    assert_eq!(
        "gcpvj".parse::<Hash>().unwrap().decode(),
        [51.52587890625, -0.10986328125, 0.02197265625, 0.02197265625]
    );
}
