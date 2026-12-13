import ForgeGeo

/// Latitude-first geohash API backed by the Rust static library.
public enum Geo {
    private static let alphabet = Array("0123456789bcdefghjkmnpqrstuvwxyz")
    public static func encode(_ lat: Double, _ lon: Double, _ precision: UInt32 = 5) -> String? {
        var code = geo_encode(lat, lon, precision)
        guard code != 0 else { return nil }
        var chars: [Character] = []
        while code > 1 {
            chars.append(alphabet[Int(code & 31)])
            code >>= 5
        }
        return String(chars.reversed())
    }
    public static func decode(_ hash: String) -> (lat: Double, lon: Double, errorLat: Double, errorLon: Double)? {
        guard (1...12).contains(hash.count) else { return nil }
        var code: UInt64 = 1
        for char in hash {
            guard let index = alphabet.firstIndex(of: char) else { return nil }
            code = (code << 5) + UInt64(index)
        }
        return (geo_axis(code,0), geo_axis(code,1), geo_axis(code,2), geo_axis(code,3))
    }
    public static let distance = geo_distance
    public static let bearing = geo_bearing
    public static let journey = geo_journey
    public static let turn = geo_turn
    public static let area = geo_area
}
