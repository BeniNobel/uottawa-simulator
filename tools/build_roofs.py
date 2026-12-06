"""Conservative roof classification from DSM samples inside one footprint.

The output is a style hint, not a complete architectural roof mesh. Multiple
roof levels, equipment, and vegetation are marked complex or low confidence.
"""

import math

import numpy as np


def roof_shape(values, rows, cols, pixel_width, pixel_height):
    p10, p50, p90, p98 = np.percentile(values, [10, 50, 90, 98])
    relief = p90 - p10
    if relief < 0.85 and p98 - p50 < 1.8:
        return "flat", None, "high"
    if not 1.0 <= relief <= 9 or len(values) < 80:
        return "complex", None, "low"
    high = values >= np.percentile(values, 78)
    coords = np.column_stack((cols[high] * pixel_width, -rows[high] * pixel_height))
    if len(coords) < 12:
        return "complex", None, "low"
    covariance = np.cov(coords, rowvar=False)
    eigenvalues, eigenvectors = np.linalg.eigh(covariance)
    if eigenvalues[1] < eigenvalues[0] * 2.2:
        return "complex", None, "low"
    east, north = eigenvectors[:, 1]
    ridge = round(math.degrees(math.atan2(east, north)) % 180, 1)
    return "pitched", ridge, "medium"
