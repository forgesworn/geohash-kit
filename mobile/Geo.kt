package dev.forgesworn.geo

import kotlin.math.*

/** Geohash coordinates are latitude first. Invalid packed encodings return zero. */
object Geo {
    private const val alphabet = "0123456789bcdefghjkmnpqrstuvwxyz"
    private const val rad = PI / 180
    private const val radius = 6371000.0
    private fun valid(y: Double, x: Double) = y in -90.0..90.0 && x in -180.0..180.0

    fun packed(lat: Double, lon: Double, precision: Int = 5): Long {
        if (!valid(lat, lon) || precision < 1) return 0
        var code = 1L
        var west = -180.0
        var east = 180.0
        var south = -90.0
        var north = 90.0
        repeat(precision.coerceAtMost(12) * 5) { bit ->
            code = code shl 1
            if (bit % 2 == 0) {
                val mid = (west + east) / 2
                if (lon >= mid) { west = mid; code++ } else east = mid
            } else {
                val mid = (south + north) / 2
                if (lat >= mid) { south = mid; code++ } else north = mid
            }
        }
        return code
    }

    fun encode(lat: Double, lon: Double, precision: Int = 5): String {
        var code = packed(lat, lon, precision)
        require(code != 0L)
        val out = CharArray(precision.coerceAtMost(12))
        for (i in out.indices.reversed()) {
            out[i] = alphabet[(code and 31).toInt()]
            code = code shr 5
        }
        return out.concatToString()
    }

    fun decode(hash: String): DoubleArray {
        require(hash.length in 1..12)
        var code = 1L
        for (c in hash) {
            val index = alphabet.indexOf(c)
            require(index >= 0)
            code = (code shl 5) + index
        }
        return decode(code)
    }

    /** Centre latitude and longitude, then the two half extents in degrees. */
    fun decode(code: Long): DoubleArray {
        val bits = 63 - code.countLeadingZeroBits()
        require(bits in 5..60 && bits % 5 == 0)
        val lo = doubleArrayOf(-90.0, -180.0)
        val hi = doubleArrayOf(90.0, 180.0)
        repeat(bits) { i ->
            val axis = 1 - i % 2
            val mid = (lo[axis] + hi[axis]) / 2
            if (code and (1L shl (bits-i-1)) == 0L) hi[axis] = mid else lo[axis] = mid
        }
        return doubleArrayOf((lo[0]+hi[0])/2, (lo[1]+hi[1])/2, (hi[0]-lo[0])/2, (hi[1]-lo[1])/2)
    }

    fun area(code: Long): Double {
        val (lat, _, dy, dx) = decode(code)
        return 4*radius*radius*dx*rad*cos(lat*rad)*sin(dy*rad)
    }
    fun distance(a: Double, b: Double, c: Double, d: Double): Double {
        require(valid(a,b) && valid(c,d))
        val y = sin((c-a)*rad/2)
        val x = sin((d-b)*rad/2)
        val h = y*y + cos(a*rad)*cos(c*rad)*x*x
        return 2*radius*atan2(sqrt(h), sqrt(max(0.0,1-h)))
    }
    fun bearing(a: Double, b: Double, c: Double, d: Double): Double {
        require(valid(a,b) && valid(c,d))
        val dx = (d-b)*rad
        return (atan2(sin(dx)*cos(c*rad),cos(a*rad)*sin(c*rad)-sin(a*rad)*cos(c*rad)*cos(dx))/rad+360)%360
    }
    fun journey(a: Double, b: Double, c: Double, d: Double, kmh: Double): Double {
        require(kmh.isFinite() && kmh > 0)
        return distance(a,b,c,d)*0.06/kmh
    }
    fun turn(x: Double,y: Double,bx: Double,by: Double,cx: Double,cy: Double) = (bx-x)*(cy-y)-(by-y)*(cx-x)
}
