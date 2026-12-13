// Geometry-only reader for the line and polygon layers in our basemap.
// https://github.com/mapbox/vector-tile-spec/tree/master/2.1
// Ignore all source properties, URLs and labels. No styles or HTML come from tiles.
const decoder = new TextDecoder()
function invalid() {
  throw new RangeError('Invalid vector tile')
}

class Reader {
  constructor(bytes) {
    this.bytes = bytes
    this.pos = 0
  }
  uint() {
    let result = 0
    for (let i = 0; i <= 28; i += 7) {
      const v = this.bytes[this.pos++]
      if (v === undefined || (i === 28 && v > 15)) invalid()
      result += (v & 127) * 2 ** i
      if (v < 128) return result
    }
    invalid()
  }
  delta() {
    const v = this.uint()
    return (v >>> 1) ^ -(v & 1)
  }
  // Visit only length-delimited fields and the requested uint32 field.
  visit(number, field) {
    let value
    while (this.pos < this.bytes.length) {
      const start = this.pos
      const tag = this.uint()
      const id = tag >>> 3
      if (!id) invalid()
      switch (tag & 7) {
        case 0:
          if (id === number) value = this.uint()
          else {
            // Unused feature IDs can be 64 bits.
            let n = 0
            while (this.bytes[this.pos++] >= 128) if (++n === 10) invalid()
          }
          break
        case 1:
          this.pos += 8
          break
        case 2: {
          const length = this.uint()
          const offset = this.pos
          this.pos += length
          if (this.pos > this.bytes.length) invalid()
          field(id, this.bytes.subarray(offset, this.pos), start, this.pos)
          break
        }
        case 5:
          this.pos += 4
          break
        default:
          invalid()
      }
      if (this.pos > this.bytes.length) invalid()
    }
    return value
  }
}

/** Read each named layer, keeping its original field for fixed local extracts. */
export function parts(tile) {
  if (!(tile instanceof Uint8Array) || tile.length > 2 * 1024 * 1024) invalid()
  const layers = []
  new Reader(tile).visit(0, (id, bytes, start, end) => {
    if (id !== 3) return
    let name
    const extent =
      new Reader(bytes).visit(5, (key, data) => {
        if (key === 1 && data.length <= 64) name = decoder.decode(data)
      }) ?? 4096
    if (!extent || extent > 65536 || layers.length >= 64) invalid()
    if (name) layers.push({ name, extent, bytes, raw: tile.subarray(start, end) })
  })
  return layers
}

/** Append either lines (2) or polygons (3) to a path in native tile coordinates. */
export function trace(layer, ctx, target = 2) {
  if (target !== 2 && target !== 3) invalid()
  new Reader(layer.bytes).visit(0, (id, feature) => {
    if (id !== 2) return
    let geometry
    const type = new Reader(feature).visit(3, (key, bytes) => {
      if (key === 4) geometry = bytes
    })
    if (!geometry || type !== target) return
    if (geometry[0] !== 9) invalid() // Every line and ring starts with one MoveTo.
    const reader = new Reader(geometry)
    let x = 0,
      y = 0
    while (reader.pos < geometry.length) {
      const command = reader.uint()
      const op = command & 7
      const count = command >>> 3
      if (op === 7 && count === 1) {
        ctx.closePath()
        continue
      }
      if (!count || (op !== 1 && op !== 2) || count > (geometry.length - reader.pos) / 2) invalid()
      for (let i = 0; i < count; i++) {
        x += reader.delta()
        y += reader.delta()
        if (Math.abs(x) > 131072 || Math.abs(y) > 131072) invalid()
        if (op === 1) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      }
    }
  })
}
