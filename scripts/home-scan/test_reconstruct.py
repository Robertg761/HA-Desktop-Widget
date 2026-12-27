"""Deterministic metric fixtures, independent of detection and decoder timing."""
import importlib.util
import unittest
from pathlib import Path

import numpy as np

WORKER = Path(__file__).resolve().parents[2] / "src/home-scan/reconstruct.py"
spec = importlib.util.spec_from_file_location("reconstruct", WORKER)
solver = importlib.util.module_from_spec(spec)
spec.loader.exec_module(solver)


def room(walls=4, floor=True, ceiling=True, *, notch=False, cabinet=False, seed=53, inner_count=410):
    rng = np.random.default_rng(seed)
    length = np.array([5.0, 4.0, 2.7])
    parts = []
    for index in range(walls):
        points = rng.random((800, 3)) * length
        axis = index // 2
        points[:, axis] = length[axis] * (index % 2)
        # Without a floor, don't imply a floor via perfectly even wall ends.
        if not floor:
            points[:, 2] = rng.uniform(0.45, 2.35, len(points))
        parts.append(points)
    for level, enabled in [(0, floor), (2.7, ceiling)]:
        if enabled:
            points = rng.random((850, 3)) * length
            points[:, 2] = level
            parts.append(points)
    points = np.vstack(parts)
    if notch or cabinet:
        # The L and a cabinet in the corner both have perpendicular inner
        # faces. In the cabinet scene the room continues behind them.
        if notch:
            points = points[~((points[:, 0] > 2.5) & (points[:, 1] > 2.0))]
        start = np.array([2.5, 2., 0.])
        for axis in (0, 1):
            face = start + rng.random((inner_count, 3)) * (length - start)
            face[:, axis] = start[axis]
            if cabinet:
                face[:, 2] *= 0.7
            points = np.vstack((points, face))
    points += rng.normal(0, 0.006, points.shape)
    turns = np.arange(32) * np.pi / 16
    if notch or cabinet:
        eye = np.column_stack((1.6 + 0.9 * np.cos(turns), 1.4 + 0.8 * np.sin(turns),
                               np.full_like(turns, 1.5)))
    else:
        eye = np.column_stack((2.5 + np.cos(turns), 2 + np.sin(turns),
                               np.full_like(turns, 1.5)))
    down = np.tile([0., 0., -1.], (len(eye), 1))
    # Structure from motion can choose an arbitrary basis, origin and scale.
    rotation = np.linalg.qr(rng.normal(size=(3, 3)))[0]
    return solver.fit_scene(2.9 * points @ rotation + 12, 2.9 * eye @ rotation + 12, down @ rotation)


class GeometryTest(unittest.TestCase):
    def test_l_room_does_not_fill_in_its_missing_corner(self):
        for seed in (0, 2, 5, 53):
            with self.subTest(seed=seed):
                result = room(notch=True, seed=seed)
                self.assertTrue(result['floor'])
                self.assertEqual(len(result['outline']), 6)
                self.assertAlmostEqual(result['ceiling'], 2.7, delta=0.03)
                x, z = np.array(result['outline']).T
                area = (x @ np.roll(z, -1) - z @ np.roll(x, -1)) / 2
                self.assertAlmostEqual(area, 15, delta=0.25)

                self.assertFalse(any(wall['gaps'] for wall in result['walls']))

    def test_sparse_or_blank_notch_never_silently_fills_the_corner(self):
        for count in (0, 10, 30, 40):
            for seed in (0, 2, 5, 53):
                with self.subTest(count=count, seed=seed):
                    result = room(notch=True, seed=seed, inner_count=count)
                    if len(result['outline']) == 4:
                        gaps = [i for i, wall in enumerate(result['walls']) if wall['gaps']]
                        self.assertEqual(len(gaps), 2)
                        self.assertIn(gaps[1] - gaps[0], [1, 3])
                    else:
                        self.assertEqual(len(result['outline']), 6)

    def test_gap_in_middle_of_wall_and_horizontal_surfaces(self):
        # The middle of a U is unsupported even with a dense floor behind it.
        rng = np.random.default_rng(0)
        points = rng.uniform([0, -0.02, 0.2], [6, 0.02, 2.1], (1600, 3))
        points[(points[:, 0] > 2) & (points[:, 0] < 4), 2] = 0
        result = solver.wall_support(points[:, :2], points[:, 2], [[0,0],[6,0],[6,4],[0,4]])
        self.assertEqual(result[0]['gaps'], [[0.3333, 0.6667]])
        self.assertLess(result[0]['points'], len(points))
        self.assertEqual(result[2]['gaps'], [[0., 1.]])

    def test_inner_surfaces_do_not_remove_a_furnished_corner(self):
        result = room(cabinet=True)
        self.assertEqual(len(result['outline']), 4)
        np.testing.assert_allclose(result['outline'][2], [5, 4], atol=0.05)

    def test_cutout_requires_two_tall_faces_and_clear_space(self):
        extent = np.array([6., 4.])
        corner = np.array([4., 1.5])
        # Two perpendicular faces reaching from the inside corner to the
        # outer walls. Reflect them along both axes to check winding as well.
        steps = np.linspace(0.2, 1.8, 24)
        faces = np.vstack((np.column_stack((steps, np.zeros_like(steps))),
                           np.column_stack((np.zeros_like(steps), steps))))
        height = np.tile([0.3, 1.0, 1.6, 2.1], 12)
        for flip in ([True, True], [False, True], [False, False], [True, False]):
            with self.subTest(flip=flip):
                def reflect(points):
                    return np.where(flip, points, extent - points)

                points = reflect(corner + faces)
                path = reflect(np.array([[2., 1.]]))
                outline = solver.floor_outline(points, height, path, extent)
                self.assertEqual(len(outline), 6)
                self.assertIn(reflect(corner).tolist(), outline)
                x, z = np.array(outline).T
                self.assertAlmostEqual((x @ np.roll(z, -1) - z @ np.roll(x, -1)) / 2, 19.)
                # A camera in the proposed cutout disproves the hypothesis.
                inside = reflect(np.array([[5., 2.]]))
                self.assertEqual(len(solver.floor_outline(points, height, inside, extent)), 4)
                # Two short surfaces alone aren't sufficient for an outline.
                self.assertEqual(solver.floor_outline(points, height / 4 + .2, path, extent), [])

    def test_metric_room_with_noisy_planes(self):
        result = room()
        self.assertTrue(result['floor'])
        self.assertEqual(len(result['outline']), 4)
        np.testing.assert_allclose(result['outline'][2], [5, 4], atol=0.04)
        self.assertAlmostEqual(result['ceiling'], 2.7, delta=0.03)
        self.assertEqual(len(result['path']), 32)
        self.assertLessEqual(len(result['cloud']), 5000)

    def test_no_fabricated_ceiling(self):
        self.assertIsNone(room(ceiling=False)['ceiling'])
        self.assertIsNone(room(notch=True, ceiling=False)['ceiling'])

    def test_missing_wall_is_trace_only(self):
        result = room(walls=3)
        self.assertEqual(result['outline'], [])
        self.assertIsNone(result['ceiling'])
        self.assertGreater(len(result['cloud']), 0)

    def test_missing_floor_is_trace_only(self):
        result = room(floor=False, ceiling=False)
        self.assertFalse(result['floor'])
        self.assertEqual(result['outline'], [])

    def test_empty_or_unreliable_scene(self):
        for points in [np.array([]), np.zeros((50, 3)), np.full((90, 3), np.nan)]:
            self.assertEqual(solver.fit_scene(points, None, None), {'error': 'coverage'})


if __name__ == '__main__':
    unittest.main()
