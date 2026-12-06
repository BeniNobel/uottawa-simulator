"""Coordinates shared by the Ottawa terrain bake and the browser world."""

import math

from source_config import WORLD_ORIGIN


def metres_per_degree():
    latitude = math.radians(WORLD_ORIGIN[1])
    sin_latitude = math.sin(latitude)
    major = 6_378_137
    eccentricity_squared = 0.00669437999014
    factor = 1 - eccentricity_squared * sin_latitude ** 2
    east_radius = major / math.sqrt(factor)
    north_radius = major * (1 - eccentricity_squared) / factor ** 1.5
    return (math.pi / 180 * east_radius * math.cos(latitude),
            math.pi / 180 * north_radius)


METRES_PER_LON, METRES_PER_LAT = metres_per_degree()


def to_world(lon, lat):
    return ((lon - WORLD_ORIGIN[0]) * METRES_PER_LON,
            (WORLD_ORIGIN[1] - lat) * METRES_PER_LAT)


def to_lon_lat(x, z):
    return (WORLD_ORIGIN[0] + x / METRES_PER_LON,
            WORLD_ORIGIN[1] - z / METRES_PER_LAT)
