import ForgeGeo
while let line = readLine() {
    let fields = line.split(separator: " ")
    let a = fields.dropFirst().map { Double($0)! }
    switch fields[0] {
    case "encode": print(Geo.encode(a[0],a[1],UInt32(a[2])) ?? "")
    case "axis": print(geo_axis(UInt64(fields[1])!,UInt32(a[1])))
    case "area": print(Geo.area(UInt64(fields[1])!))
    case "distance": print(Geo.distance(a[0],a[1],a[2],a[3]))
    case "bearing": print(Geo.bearing(a[0],a[1],a[2],a[3]))
    case "journey": print(Geo.journey(a[0],a[1],a[2],a[3],a[4]))
    case "turn": print(Geo.turn(a[0],a[1],a[2],a[3],a[4],a[5]))
    default: fatalError("Unknown operation")
    }
}
