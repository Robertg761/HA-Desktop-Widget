/** @jest-environment node */
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const fs = require('node:fs');
const path = require('node:path');
const { createRoomEngine, validFrames } = require('../../src/home-scan/engine.cjs');

function frame(size = 100) {
  const image = new Uint8Array(size);
  image.set([255, 216, 255, 224, 0, 8, 1, 2, 3, 4, 5, 6, 255, 192, 0, 17, 8, 1, 224, 2, 128, 3]);
  image.set([255, 217], size - 2);
  return image;
}
const images = Array.from({ length: 8 }, () => frame());
test('preflights bounded JPEG byte arrays and decoded dimensions', () => {
  expect(validFrames(images)).toBe(true);
  const huge = frame();
  huge[17] = 249;
  const malformed = frame();
  malformed[5] = 0;
  const truncated = frame();
  truncated[99] = 0;
  for (const bad of [
    undefined,
    [],
    Array(12),
    Array(181).fill(frame()),
    [...images, {}],
    [...images, huge],
    [...images, malformed],
    [...images, truncated],
    [...images, frame(800000)],
    Array(100).fill(frame(700000)),
  ]) {
    expect(validFrames(bad)).toBe(false);
  }
});
test('does not launch when opted out or when supplied malformed input', async () => {
  const launch = jest.fn();
  const engine = createRoomEngine({ enabled: false, launch });
  expect(engine.available()).toBe(false);
  expect(await engine.run(null, images)).toEqual({ error: 'unavailable' });
  const ready = createRoomEngine({ enabled: true, python: process.execPath, launch });
  expect(await ready.run(null, [])).toEqual({ error: 'frames' });
  expect(launch).not.toHaveBeenCalled();
});
function fixture() {
  let started, dir;
  const start = new Promise((resolve) => {
    started = resolve;
  });
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.kill = jest.fn(() => child.emit('close', null));
  const launch = jest.fn((binary, args, options) => {
    dir = options.cwd;
    started({ binary, args, options });
    return child;
  });
  const owner = new EventEmitter();
  const engine = createRoomEngine({ enabled: true, python: process.execPath, launch });
  return {
    start,
    child,
    owner,
    engine,
    finished: () => {
      expect(fs.existsSync(dir)).toBe(false);
      expect(owner.eventNames()).toHaveLength(0);
    },
  };
}
test('runs only the fixed local script on ordered images and removes the temporary files', async () => {
  const { owner, engine, child, start, finished } = fixture();
  const result = engine.run(owner, images);
  const { binary, args, options } = await start;
  expect(binary).toBe(process.execPath);
  expect(args).toEqual(['-I', path.join(options.cwd, 'reconstruct.py')]);
  expect(fs.readFileSync(args[1], 'utf8')).toContain('pc.extract_features');
  expect(fs.readdirSync(path.join(options.cwd, 'frames')).sort()).toEqual(
    images.map((_, i) => '000' + i + '.jpg')
  );
  expect(options.env.HADW_SCAN_KEY).toBeUndefined();
  expect(await engine.run(owner, images)).toEqual({ error: 'busy' });
  engine.cancel(new EventEmitter());
  expect(child.kill).not.toHaveBeenCalled();
  child.stdout.write('{"cloud":');
  child.stdout.write('[[2,4,1]]}');
  child.emit('close', 0);
  expect(await result).toEqual({ cloud: [[2, 4, 1]] });
  finished();
});
test.each([
  'destroyed',
  'render-process-gone',
  'did-start-navigation',
  'close',
  'cancel',
  'too much output',
])('kills and cleans the job on %s', async (cause) => {
  const { owner, engine, child, start, finished } = fixture();
  const result = engine.run(owner, images);
  await start;
  if (cause === 'close') engine.close();
  else if (cause === 'cancel') engine.cancel(owner);
  else if (cause === 'too much output') child.stdout.write('x'.repeat(530000));
  else owner.emit(cause);
  expect(await result).toEqual({ error: 'canceled' });
  expect(child.kill).toHaveBeenCalledWith('SIGKILL');
  finished();
});
test.each(['malformed', 'exit', 'spawn'])('cleans up on a worker error (%s)', async (type) => {
  const { owner, engine, child, start, finished } = fixture();
  const result = engine.run(owner, images);
  await start;
  if (type === 'spawn') child.emit('error', new Error('spawn failed'));
  else child.emit('close', type === 'exit' ? 2 : 0);
  expect(await result).toEqual({ error: 'engine' });
  finished();
});
