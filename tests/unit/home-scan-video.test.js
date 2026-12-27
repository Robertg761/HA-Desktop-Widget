const { openVideo, extractFrames } = require('../../src/home-scan/video.js');
const { SAMPLE_WIDTH, SAMPLE_HEIGHT } = require('../../src/home-scan/quality.js');

function player(duration = 4, options = {}) {
  const video = new EventTarget();
  video.duration = duration;
  video.videoWidth = 1920;
  video.videoHeight = 1080;
  video.seeks = [];
  Object.defineProperty(video, 'src', {
    set() {
      if (options.error) throw new Error('bad codec');
      if (!options.stall) video.dispatchEvent(new Event('loadeddata'));
    },
  });
  Object.defineProperty(video, 'currentTime', {
    set(value) {
      video.seeks.push(value);
      if (value > 9999 && options.webm) video.duration = 31;
      video.dispatchEvent(new Event(options.seekError ? 'error' : 'seeked'));
    },
  });
  return video;
}

function canvas({ blank = 0, size = 72, movement = 12 } = {}) {
  const rgba = new Uint8ClampedArray(4 * SAMPLE_WIDTH * SAMPLE_HEIGHT);
  const next = new Uint8ClampedArray(rgba.length);
  for (let i = 0; i < rgba.length; i += 4) {
    const light = (i / 4) % 2 ? 114 : 182;
    rgba.fill(light, i, i + 4);
    next.fill(light + movement, i, i + 4);
  }
  const drawImage = jest.fn();
  const black = new Uint8ClampedArray(rgba.length);
  let count = 0;
  const getImageData = jest.fn(() => ({ data: blank-- > 0 ? black : count++ % 2 ? next : rgba }));
  jest
    .spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockReturnValue({ drawImage, getImageData });
  const encode = jest
    .spyOn(HTMLCanvasElement.prototype, 'toBlob')
    .mockImplementation((callback) => {
      callback(size ? { size, arrayBuffer: async () => new ArrayBuffer(72) } : null);
    });
  return { drawImage, encode };
}
const signal = () => new AbortController().signal;
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test('opens a file and derives a missing WebM duration from the last timestamp', async () => {
  const clip = player(Infinity, { webm: true });
  expect(await openVideo(clip, 'blob:video', signal())).toBe(31);
  expect(clip.seeks).toEqual([1e6, 0]);
  expect(await openVideo(player(5), 'blob:video', signal())).toBe(5);
  await expect(openVideo(player(Infinity), 'blob:video', signal())).rejects.toThrow('decode');
  await expect(openVideo(player(4, { error: true }), 'blob:bad', signal())).rejects.toThrow(
    'decode'
  );
  const audio = player();
  audio.videoHeight = 0;
  await expect(openVideo(audio, 'blob:audio', signal())).rejects.toThrow('decode');
});
test('cancel and decode errors stop pending work and clear the watchdog', async () => {
  jest.useFakeTimers();
  const controller = new AbortController();
  const file = player(6, { stall: true });
  const job = openVideo(file, 'blob:clip', controller.signal);
  controller.abort();
  await expect(job).rejects.toThrow('canceled');
  await expect(openVideo(file, 'blob:clip', controller.signal)).rejects.toThrow('canceled');
  const timeout = openVideo(file, 'blob:clip', signal());
  jest.advanceTimersByTime(12000);
  await expect(timeout).rejects.toThrow('decode');
  expect(jest.getTimerCount()).toBe(0);
});
test('samples the middle of each time interval, skips blank frames and scales to bounded JPEGs', async () => {
  const clip = player();
  const { drawImage, encode } = canvas({ blank: 3 });
  const progress = jest.fn();
  const result = await extractFrames(clip, signal(), progress);
  expect(clip.seeks).toHaveLength(12);
  expect(clip.seeks[0]).toBeCloseTo(1 / 6);
  expect(clip.seeks.at(-1)).toBeCloseTo(4 - 1 / 6);
  expect(result.frames).toHaveLength(9);
  expect(result.frames[0]).toBeInstanceOf(Uint8Array);
  expect(result.issue).toBeUndefined();
  expect(encode).toHaveBeenCalledWith(expect.any(Function), 'image/jpeg', 0.86);
  expect(drawImage).toHaveBeenCalledWith(clip, 0, 0, 960, 540);
  expect(progress).toHaveBeenLastCalledWith(1);
});
test('caps long recordings, handles portrait inputs and checks for aborts between seeks', async () => {
  const clip = player(120);
  clip.videoWidth = 1080;
  clip.videoHeight = 1920;
  const { drawImage } = canvas();
  expect((await extractFrames(clip, signal(), jest.fn())).frames).toHaveLength(180);
  expect(drawImage).toHaveBeenCalledWith(clip, 0, 0, 540, 960);
  const controller = new AbortController();
  const short = player();
  await expect(extractFrames(short, controller.signal, () => controller.abort())).rejects.toThrow(
    'canceled'
  );
  expect(short.seeks).toHaveLength(1);
});
test.each([
  [1, {}, 'length'],
  [121, {}, 'length'],
  [4, { blank: 8 }, 'dark'],
  [4, { blank: 5 }, 'coverage'],
  [4, { movement: 0 }, 'coverage'],
  [4, { movement: 1 }, 'coverage'],
  [4, { seekError: true }, 'decode'],
  [4, { size: 0 }, 'decode'],
  [4, { size: 800000 }, 'size'],
  [50, { size: 500000 }, 'size'],
])('rejects unusable clips (%s s, %j) with %s', async (duration, opts, reason) => {
  canvas(opts);
  await expect(extractFrames(player(duration, opts), signal(), jest.fn())).rejects.toThrow(reason);
});
