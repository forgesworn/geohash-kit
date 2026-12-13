#pragma once
#include <stdint.h>
uint64_t geo_encode(double lat, double lon, uint32_t precision);
double geo_axis(uint64_t code, uint32_t index);
double geo_area(uint64_t code);
double geo_distance(double lat, double lon, double to_lat, double to_lon);
double geo_bearing(double lat, double lon, double to_lat, double to_lon);
double geo_journey(double lat, double lon, double to_lat, double to_lon, double speed_kmh);
double geo_turn(double x, double y, double bx, double by, double cx, double cy);
