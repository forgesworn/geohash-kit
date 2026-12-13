// Deterministic varying inputs and a checksum keep the work observable.
export function measure(distance, count = 200000) {
  let sum = 0
  const start = performance.now()
  for (let i = 0; i < count; i++) sum += distance(51 + (i % 1000) / 1000, -0.1278, 48.8566, 2.3522)
  return [performance.now() - start, sum]
}
