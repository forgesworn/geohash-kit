import dev.forgesworn.geo.Geo

fun main() {
    generateSequence(::readlnOrNull).forEach { line ->
        val parts = line.split(" ")
        val a = parts.drop(1).map { it.toDouble() }
        println(when (parts.first()) {
            "encode" -> if (Geo.packed(a[0],a[1],a[2].toInt()) == 0L) "" else Geo.encode(a[0],a[1],a[2].toInt())
            "axis" -> Geo.decode(parts[1].toLong())[a[1].toInt()]
            "area" -> Geo.area(parts[1].toLong())
            "distance" -> Geo.distance(a[0],a[1],a[2],a[3])
            "bearing" -> Geo.bearing(a[0],a[1],a[2],a[3])
            "journey" -> Geo.journey(a[0],a[1],a[2],a[3],a[4])
            "turn" -> Geo.turn(a[0],a[1],a[2],a[3],a[4],a[5])
            else -> error("Unknown operation")
        })
    }
}
