"""Local, sparse reconstruction from the widget's ordered, bounded JPEG sample.

The project provides its own disposable working directory. No downloads,
features learned from training data, depth sensor, or external service.
"""
import json
from pathlib import Path

import numpy as np
import pycolmap as pc


def unit(vector):
    return vector / max(np.linalg.norm(vector), 1e-9)


def horizontal_frame(points, cameras, down, rng):
    """Prefer a large horizontal plane below the lens and most of the scene."""
    sample = points[rng.choice(len(points), min(4000, len(points)), replace=False)]
    size = np.max(np.ptp(np.percentile(sample, [3, 97], axis=0), axis=0))
    if not np.isfinite(size) or size < 1e-6:
        return None
    # Reject table tops where points on the actual floor contradict them.
    # The floor can occupy only a small strip of a frame. Bias half of the
    # samples toward lower points, then score against the entire scene.
    bottom = sample[sample @ down >= np.percentile(sample @ down, 72)]
    tri = np.concatenate((
        sample[rng.integers(0, len(sample), (1600, 3))],
        bottom[rng.integers(0, len(bottom), (1600, 3))],
    ))
    normal = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0])
    normal /= np.maximum(np.linalg.norm(normal, axis=1, keepdims=True), 1e-9)
    normal *= np.sign(normal @ down)[:, None]
    offset = (normal * tri[:, 0]).sum(axis=1)
    camera = np.median(cameras, axis=0)
    candidate = (normal @ down > 0.75) & (offset - normal @ camera > size * 0.04)
    normal, offset = normal[candidate], offset[candidate]
    best = None
    threshold = size * 0.007
    for start in range(0, len(normal), 96):
        normals = normal[start:start + 96]
        offsets = offset[start:start + 96]
        distance = sample @ normals.T - offsets
        count = (np.abs(distance) < threshold).sum(axis=0)
        penalty = (distance > threshold * 2.5).sum(axis=0)
        scores = count - 3 * penalty
        i = np.argmax(scores)
        if scores[i] > max(35, 0.035 * len(sample)) and (best is None or scores[i] > best[0]):
            best = scores[i], normals[i], offsets[i]
    if best is None:
        return None
    _, normal, offset = best
    for _ in range(3):
        plane = points[np.abs(points @ normal - offset) < threshold]
        if len(plane) < 20:
            return None
        normal = np.linalg.eigh(np.cov(plane.T))[1][:, 0]
        if normal @ down < 0:
            normal *= -1
        offset = np.median(plane @ normal)
    # A horizontal slice through points on several vertical walls can also
    # have many inliers. A real floor produces a distinct peak compared to
    # an equally thick parallel slice immediately above it.
    residual = offset - points @ normal
    core = np.count_nonzero(np.abs(residual) <= threshold)
    above = np.count_nonzero((residual > threshold) & (residual <= threshold * 3))
    if core < max(30, 1.6 * above):
        return None
    heights = offset - cameras @ normal
    height = float(np.median(heights))
    if height < size * 0.04 or np.percentile(heights, 5) < height * 0.4:
        return None
    return normal, offset, height


def wall_fit(horizontal, y, path):
    """Test perpendicular room axes. Require independent support for all four walls."""
    # Measure support below the typical ceiling. Otherwise the top edges
    # of a ceiling can create evidence for a wall that was never seen.
    usable = (y > 0.15) & (y < 1.95)
    if usable.sum() < 100:
        return None
    horizontal, y = horizontal[usable], y[usable]
    best = None
    for degree in range(90):
        c, s = np.cos(np.deg2rad(degree)), np.sin(np.deg2rad(degree))
        rotation = np.array([[c, -s], [s, c]])
        uv = horizontal @ rotation
        lower, upper = np.percentile(uv, [2, 98], axis=0)
        if np.any(upper - lower < 0.8) or np.any(upper - lower > 25):
            continue
        # A person could not have walked through a proposed wall.
        camera_uv = path @ rotation
        if np.any(camera_uv < lower - 0.35) or np.any(camera_uv > upper + 0.35):
            continue
        score = 0
        good = True
        for boundary in (lower, upper):
            for axis in (0, 1):
                along = 1 - axis
                span = upper[along] - lower[along]
                margin = min(0.28, span * 0.14)
                # Exclude the two adjoining walls and require a distribution
                # of points across the interior of this proposed face.
                inside = ((np.abs(uv[:, axis] - boundary[axis]) < 0.12)
                          & (uv[:, along] > lower[along] + margin)
                          & (uv[:, along] < upper[along] - margin))
                if inside.sum() < max(15, len(uv) * 0.018):
                    good = False
                    break
                # A single stripe or furniture leg is insufficient evidence of a wall.
                spread = np.ptp(np.percentile(uv[inside, along], [5, 95]))
                if np.ptp(np.percentile(y[inside], [5, 95])) < 0.48 or spread < max(0.4, span * 0.18):
                    good = False
                    break
                boundary[axis] = np.median(uv[inside, axis])
                score += np.sqrt(inside.sum())
            if not good:
                break
        if good and (best is None or score > best[0]):
            best = (score, rotation, lower, upper)
    return None if best is None else best[1:]


def ceiling_height(horizontal, y, extent):
    """Estimate only when there is a broad high plane away from the walls."""
    interior = np.all((horizontal > 0.18) & (horizontal < extent - 0.18), axis=1)
    high = interior & (y >= 2) & (y < 6)
    if high.sum() < 30:
        return None
    heights = y[high]
    counts, edges = np.histogram(heights, bins=80, range=(2, 6))
    height = edges[np.argmax(counts)] + 0.025
    support = high & (np.abs(y - height) < 0.065)
    if support.sum() < max(30, 0.5 * high.sum()) or (y > height + 0.15).sum() > 0.025 * len(y):
        return None
    region = horizontal[support] / extent
    # A narrow shelf or the top of a cabinet isn't a ceiling.
    quadrants = np.unique((region > 0.5).astype(int), axis=0)
    if len(quadrants) != 4 or np.any(np.ptp(region, axis=0) < 0.55):
        return None
    return round(float(np.median(y[support])), 3)


def floor_outline(horizontal, y, path, extent):
    """Look for two perpendicular inner walls before filling the outer rectangle."""
    w, d = extent
    rectangle = [[0, 0], [w, 0], [w, d], [0, d]]
    walls = (y > 0.15) & (y < 2.35)
    inside = walls & np.all((horizontal > 0.16) & (horizontal < extent - 0.16), axis=1)
    interior = horizontal[inside]
    required = max(16, 0.012 * walls.sum())
    if len(interior) < 2 * required:
        return rectangle

    # Find a concentrated plane on each axis, excluding the outer walls,
    # floor and ceiling. Smooth across bin edges before refining the location.
    corner = np.zeros(2)
    for axis in range(2):
        values = interior[:, axis]
        counts, bins = np.histogram(values, bins=np.arange(0, extent[axis] + 0.05, 0.05))
        peak = bins[np.argmax(np.convolve(counts, [1, 1, 1], mode='same'))] + 0.025
        band = values[np.abs(values - peak) < 0.095]
        if len(band) < max(required, 0.14 * len(interior)):
            return rectangle
        corner[axis] = np.median(band)
    if np.any(np.minimum(corner, extent - corner) < 0.5):
        return rectangle

    for direction in ([1, 1], [-1, 1], [-1, -1], [1, -1]):
        # A visible floor or ceiling behind furniture rules out a cutout.
        # A path through it also rules it out, even if no floor features match.
        relative = (horizontal - corner) * direction
        if np.any(np.all((path - corner) * direction > 0.12, axis=1)):
            continue
        if np.all(relative > 0.16, axis=1).sum() > max(3, 0.004 * len(y)):
            continue
        positive = np.array(direction) > 0
        lengths = np.where(positive, extent - corner, corner)
        faces = [inside & (np.abs(relative[:, 1 - a]) < 0.1) & (relative[:, a] > 0.12)
                 for a in (0, 1)]
        if any(mask.sum() < required for mask in faces):
            continue
        for axis, mask in enumerate(faces):
            spread = np.ptp(np.percentile(relative[mask, axis], [5, 95]))
            height = np.ptp(np.percentile(y[mask], [5, 95]))
            if spread < max(0.35, 0.35 * lengths[axis]) or height < 0.9:
                # Conflicting evidence. Offer tracing rather than count
                # an uncertain corner as occupied or empty floor space.
                return []
        x, z = extent - lengths
        loop = [[0, 0], [w, 0], [w, z], [x, z], [x, d], [0, d]]
        loop = np.where(positive, loop, extent - loop)
        return (loop if positive[0] == positive[1] else loop[::-1]).tolist()
    return rectangle


def wall_support(horizontal, y, outline):
    """Locate gaps in measured vertical surfaces, independent of camera tracking.

    Work on the full reconstruction, before subsampling the display cloud.
    Percentages are fractions of observed wall length, not probabilities.
    """
    result = []
    for index, start in enumerate(outline):
        vector = np.asarray(outline[(index + 1) % len(outline)]) - start
        length = np.linalg.norm(vector)
        along = vector / length
        relative = horizontal - start
        distance = relative @ along
        # A neighbouring wall at the endpoint, the floor and ceiling cannot
        # support this wall. Ignore points outside the proposed segment.
        margin = min(0.13, 0.12 * length)
        on_wall = ((y > 0.15) & (y < 2.25)
                   & (distance > margin) & (distance < length - margin)
                   & (np.abs(relative @ [-along[1], along[0]]) < 0.115))
        n = max(1, round(length / 0.5))
        sections = np.floor(distance[on_wall] / length * n).astype(int)
        heights = y[on_wall]
        observed = []
        for section in range(n):
            values = heights[sections == section]
            observed.append(len(values) >= 3 and np.ptp(values) >= 0.25)

        gaps = []
        first = None
        for section, seen in enumerate(observed + [True]):
            if not seen and first is None:
                first = section
            if seen and first is not None:
                # A small isolated gap is common between textured patches.
                # Flag continuous gaps, and scattered gaps on a sparse wall.
                if (section - first) * length / n >= 0.8 or sum(observed) / n < 0.65:
                    gaps.append([round(first / n, 4), round(section / n, 4)])
                first = None
        result.append({'points': int(on_wall.sum()),
                       'coverage': round(sum(observed) / n, 3), 'gaps': gaps})
    return result


def fit_scene(points, centers, camera_down, seed=24):
    """Return a plan in approximate metres or a point cloud a person can trace."""
    rng = np.random.default_rng(seed)
    if points.ndim != 2 or points.shape[1] != 3:
        return {'error': 'coverage'}
    points = points[np.isfinite(points).all(axis=1)]
    if len(points) < 80:
        return {'error': 'coverage'}
    origin = np.median(centers, axis=0)
    down = unit(camera_down.mean(axis=0))
    if np.linalg.norm(down) < 0.9:
        return {'error': 'coverage'}
    floor = horizontal_frame(points, centers, down, rng)
    if floor is not None:
        down, offset, height = floor
    else:
        # Only a display orientation and rough scale for manual tracing. Never
        # generate an automatic footprint without a credible floor plane.
        offset = np.percentile(points @ down, 96)
        height = offset - origin @ down
        if height < 1e-6:
            return {'error': 'coverage'}
    camera_axis = np.eye(3)[np.argmin(np.abs(down))]
    east = unit(np.cross(down, camera_axis))
    basis = np.stack([east, np.cross(east, down)], axis=1)
    factor = 1.5 / height
    horizontal = (points - origin) @ basis * factor
    y = (offset - points @ down) * factor
    path = (centers - origin) @ basis * factor
    keep = (np.linalg.norm(horizontal, axis=1) < 30) & (y > -0.3) & (y < 7)
    horizontal, y = horizontal[keep], y[keep]
    if len(y) < 60:
        return {'error': 'coverage'}
    fit = wall_fit(horizontal, y, path) if floor is not None else None
    outline, ceiling = [], None
    if fit:
        rotation, lower, upper = fit
        horizontal = horizontal @ rotation - lower
        path = path @ rotation - lower
        w, d = upper - lower
        ceiling = ceiling_height(horizontal, y, upper - lower)
        # The solver can choose an arbitrary world basis on each run. Give
        # the long wall the horizontal axis in the editor and rotate all of
        # the evidence with it, without mirroring the camera path.
        if d > w:
            horizontal = np.column_stack((horizontal[:, 1], w - horizontal[:, 0]))
            path = np.column_stack((path[:, 1], w - path[:, 0]))
            w, d = d, w
        outline = floor_outline(horizontal, y, path, np.array([w, d]))
        if not outline:
            ceiling = None
    else:
        low = np.percentile(horizontal, 2, axis=0)
        horizontal -= low
        path -= low
    subset = rng.choice(len(y), min(5000, len(y)), replace=False)
    cloud = np.column_stack((horizontal[subset], y[subset]))
    return {
        'outline': np.round(outline, 3).tolist(),
        'walls': wall_support(horizontal, y, outline),
        'ceiling': ceiling,
        'cloud': np.round(cloud, 3).tolist(),
        'floor': floor is not None,
        'path': np.round(path, 3).tolist(),
    }


def reconstruct():
    images = Path('frames')
    count = len(list(images.glob('*.jpg')))
    if count < 8 or count > 180:
        return {'error': 'frames'}
    database = 'features.db'
    Path('sparse').mkdir()
    # Explicit CPU SIFT and sequential feature matching. Loop retrieval is off
    # so no vocabulary tree, trained model or internet access is required.
    # The last upstream wheel for Intel Macs uses COLMAP 3.12. Apart from
    # the Python argument names, both paths use the same SIFT pipeline.
    legacy = pc.__version__ == '3.12.5'
    threads = dict(num_threads=4, use_gpu=False)
    if legacy:
        pc.set_random_seed(24)
        extraction = dict(sift_options=pc.SiftExtractionOptions(
            **threads, max_image_size=1024, max_num_features=2800))
    else:
        extraction = dict(extraction_options=pc.FeatureExtractionOptions(
            **threads, max_image_size=1024,
            sift=pc.SiftExtractionOptions(max_num_features=2800)))
    pc.extract_features(
        database, str(images), camera_mode=pc.CameraMode.SINGLE,
        camera_model='SIMPLE_RADIAL', device=pc.Device.cpu,
        # Decoded video has no EXIF intrinsics. Start near a phone's wide
        # camera, and let bundle adjustment refine the shared focal length.
        reader_options=pc.ImageReaderOptions(default_focal_length_factor=0.76),
        **extraction,
    )
    pairs = dict(overlap=8, quadratic_overlap=False, loop_detection=False, num_threads=4)
    if legacy:
        matching = dict(sift_options=pc.SiftMatchingOptions(**threads),
                        matching_options=pc.SequentialMatchingOptions(**pairs))
    else:
        matching = dict(matching_options=pc.FeatureMatchingOptions(**threads),
                        pairing_options=pc.SequentialPairingOptions(**pairs))

    def match():
        pc.match_sequential(database, device=pc.Device.cpu, **matching)

    open_db = pc.Database if legacy else pc.Database.open
    match()
    if count > 16:
        # Match the last views back to the first without a trained loop
        # detector. The sequential matcher reads names in sorted order and
        # skips pairs it already checked. Shift that order by half a tour.
        with open_db(database) as db:
            ordered = sorted(db.read_all_images(), key=lambda image: image.name)
            names = {image.image_id: image.name for image in ordered}
            for i, image in enumerate(ordered):
                image.name = f'loop-{(i+len(ordered)//2) % len(ordered):04d}'
                db.update_image(image)
        match()
        with open_db(database) as db:
            for image in db.read_all_images():
                image.name = names[image.image_id]
                db.update_image(image)

    results = pc.incremental_mapping(
        database, str(images), 'sparse',
        options=pc.IncrementalPipelineOptions(
            num_threads=4, ba_use_gpu=False, ba_refine_extra_params=False,
            **({} if legacy else dict(random_seed=24)),
            min_focal_length_ratio=0.38, max_focal_length_ratio=1.7,
            ba_global_max_num_iterations=30, ba_global_max_refinements=3,
        ),
    )
    if not results:
        return {'error': 'coverage'}
    rec = max(results.values(), key=lambda model: model.num_reg_images())
    registered = rec.num_reg_images()
    if registered < 8 or rec.num_points3D() < 80 or rec.compute_mean_reprojection_error() > 3:
        return {'error': 'coverage'}
    images = sorted(rec.images.values(), key=lambda image: image.name)
    centers = np.array([image.projection_center() for image in images])
    camera_down = np.array([image.cam_from_world().rotation.matrix()[1] for image in images])
    points = np.array([p.xyz for p in rec.points3D.values() if p.error < 2.5])
    scene = fit_scene(points, centers, camera_down)
    # A single fragment of a tour is useful for tracing, but should not be
    # silently accepted as the bounding box of the whole room.
    steps = np.linalg.norm(np.diff(centers, axis=0), axis=1)
    # Large jumps compared with the rest of a tour are a sign of drift,
    # especially with repetitive textures and many frames of pure rotation.
    if registered < count * 0.7 or np.max(steps) > 15 * max(1e-6, np.median(steps)):
        scene['outline'] = []
        scene['ceiling'] = None
    scene.update(registered=registered, frames=count)
    return scene


if __name__ == '__main__':
    print(json.dumps(reconstruct(), allow_nan=False, separators=(',', ':')))
