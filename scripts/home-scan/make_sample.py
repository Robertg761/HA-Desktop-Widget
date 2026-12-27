"""Generate repeatable RGB footage of a 5 x 4 x 2.7 m room for an end-to-end test.

This optional fixture uses NumPy, Pillow and imageio-ffmpeg. Neither a video
nor the generator's two extra dependencies ship with the widget. The camera
path, measurements and textures are never inputs to the reconstruction.
"""
import argparse
from pathlib import Path

import imageio_ffmpeg as ffmpeg
import numpy as np
from PIL import Image, ImageDraw

ROOM = np.array([5., 2.7, 4.], np.float32)
PIXELS_PER_METRE = 174
BACKGROUND = [
    (175, 147, 130), (224, 216, 201), (150, 110, 89),
    (233, 220, 200), (165, 183, 184), (178, 185, 194),
]
OUTPUT = Path(__file__).resolve().parents[2] / 'out/home-scan/test-room.mp4'


def textures(l_shaped=False, plain_inside=False):
    """Give every surface its own set of corners for SIFT to track."""
    rng = np.random.default_rng(48)

    def tint(rgb):
        return tuple(np.clip(np.array(rgb) + rng.uniform(-23, 23, 3), 0, 255).astype(int))

    faces = [(side // 2, color) for side, color in enumerate(BACKGROUND)]
    if l_shaped:
        faces.extend([(0, (190, 201, 197)), (2, (205, 183, 174))])
    for side, (axis, background) in enumerate(faces):
        w, h = [round(PIXELS_PER_METRE * ROOM[i]) for i in range(3) if i != axis]
        tile = Image.new('RGB', (w, h), background)
        if plain_inside and side >= 6:
            yield np.array(tile)
            continue
        draw = ImageDraw.Draw(tile)
        if axis == 1:
            grain = (146, 107, 85) if side == 2 else (215, 211, 201)
            for row in range(0, h, 32):
                start = -int(rng.integers(0, 104))
                while start < w:
                    width = int(rng.integers(124, 177))
                    draw.rectangle((start, row, start + width - 1, row + 30), tint(grain))
                    for _ in range(13):
                        x, y = start + rng.uniform(0, width - 12), row + rng.uniform(2, 30)
                        draw.line((x, y, x + rng.uniform(8, 26), y), tint(grain), 2)
                    start += width
        else:
            for col in range(0, w - 150, 165):
                x, y = col + 28, int(rng.integers(120, 216))
                draw.rectangle((x - 8, y - 8, x + 136, y + 182), (62, 58, 56))
                draw.rectangle((x - 4, y - 4, x + 132, y + 178), (224, 218, 200))
                for _ in range(123):
                    u, v = x + rng.integers(5, 97), y + rng.integers(4, 144)
                    ink = tuple(rng.integers(15, 220, size=3).tolist())
                    draw.ellipse((u, v, u + rng.integers(4, 32), v + rng.integers(4, 27)), ink)
            draw.rectangle((0, 0, w, 20), (73, 60, 48))
            for _ in range(500):
                x, y = rng.integers(0, w), rng.integers(23, h)
                box = (x, y, x + rng.integers(1, 6), y + rng.integers(1, 7))
                draw.rectangle(box, tint([123, 118, 99]))
        yield np.array(tile)


def walkthrough(w, h, l_shaped=False, pan_only=False, plain_inside=False):
    tiles = list(textures(l_shaped, plain_inside))
    row, col = np.mgrid[:h, :w].astype(np.float32)
    x, y = (col[..., None] - w / 2) / 472, (row[..., None] - h / 2) / 472
    for angle in np.linspace(0, 2 * np.pi + 0.32, 186):
        eye = np.array([
            2.5 - 1.42 * np.cos(angle - 0.29) + 0.18 * np.sin(3 * angle),
            1.5, 2. - 1.19 * np.sin(angle - 0.29) + 0.17 * np.cos(4 * angle),
        ], np.float32)
        if l_shaped:
            eye[0] = 1.6 - 1.02 * np.cos(angle - 0.29)
            eye[2] = 1.33 - 0.82 * np.sin(angle - 0.29)
        if pan_only:
            eye[:] = [1.6, 1.5, 1.33]
        pitch = 0.165 + 0.1 * np.sin(3 * angle)
        forward = np.array([
            np.cos(pitch) * np.cos(angle), -np.sin(pitch), np.cos(pitch) * np.sin(angle),
        ], np.float32)
        right = np.array([np.sin(angle), 0, -np.cos(angle)], np.float32)
        ray = forward + x * right + y * np.cross(right, forward)
        # A pinhole camera inside the box hits the nearest of three exit planes.
        with np.errstate(divide='ignore'):
            distance = (np.where(ray >= 0, ROOM, 0.) - eye) / ray
        axis = np.argmin(distance, axis=2)
        nearest = np.min(distance, axis=2)
        face = 2 * axis + (np.take_along_axis(ray, axis[..., None], axis=2)[..., 0] > 0)
        if l_shaped:
            # Remove a 2.5 x 2 m corner with two occluding, textured walls.
            for index, dim, plane, limit in [(6, 0, 2.5, 2.), (7, 2, 2., 2.5)]:
                other = 2 - dim
                with np.errstate(divide='ignore', invalid='ignore'):
                    hit = (plane - eye[dim]) / ray[..., dim]
                    along = eye[other] + hit * ray[..., other]
                closer = (hit > 0) & (hit < nearest) & (along >= limit)
                nearest[closer] = hit[closer]
                face[closer] = index
        location = eye + ray * nearest[..., None]
        rgb = np.zeros((h, w, 3), np.uint8)
        for side, tile in enumerate(tiles):
            normal = side // 2 if side < 6 else 2 * (side - 6)
            hit = face == side
            u, v = [location[:, :, dim][hit] for dim in range(3) if dim != normal]
            s = np.clip((u * PIXELS_PER_METRE).astype(int), 0, tile.shape[1] - 1)
            t = np.clip((v * PIXELS_PER_METRE).astype(int), 0, tile.shape[0] - 1)
            rgb[hit] = tile[t, s]
        yield rgb


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, default=OUTPUT)
    parser.add_argument('--portrait', action='store_true')
    parser.add_argument('--l-shaped', action='store_true', help='Cut out one corner for a 15 m² room')
    parser.add_argument('--plain-inside', action='store_true', help='Leave the two inside faces of the L untextured')
    parser.add_argument('--pan-only', action='store_true', help='Stay in one place without parallax')
    args = parser.parse_args()
    if args.output.exists():
        parser.error('Output already exists. Choose a different --output path.')
    args.output.parent.mkdir(parents=True, exist_ok=True)
    size = (480, 640) if args.portrait else (640, 480)
    writer = ffmpeg.write_frames(
        str(args.output), size, fps=6, codec='libx264', quality=8,
        macro_block_size=1, ffmpeg_log_level='error',
    )
    writer.send(None)
    try:
        for frame in walkthrough(*size, l_shaped=args.l_shaped or args.plain_inside,
                                 pan_only=args.pan_only, plain_inside=args.plain_inside):
            writer.send(frame)
    finally:
        writer.close()
    print(args.output)


if __name__ == '__main__':
    main()
