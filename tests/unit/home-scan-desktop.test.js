const { openHome } = require('../../src/home-scan/desktop.js');
const { roomKey } = require('../../src/home-scan/geometry.js');
const decoder = require('../../src/home-scan/video.js');
const state = require('../../src/state.js').default;

const modal = () => document.querySelector('#home-scan');
function button(name) {
  const control = [...modal().querySelectorAll('button')].find(
    (btn) =>
      !btn.closest('[hidden]') &&
      (btn.textContent.trim() === name || btn.getAttribute('aria-label') === name)
  );
  if (!control) throw new Error('Missing control ' + name);
  return control;
}
function input(name) {
  return [...modal().querySelectorAll('label')]
    .find((label) => label.firstElementChild.textContent === name && !label.closest('[hidden]'))
    .querySelector('input,select');
}
function change(label, value) {
  const control = input(label);
  control.value = value;
  control.dispatchEvent(new Event('change'));
}
const saved = () => JSON.parse(localStorage.getItem(roomKey(state.CONFIG)));
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
let api, session, runLight, unsubscribe;
beforeEach(() => {
  document.body.innerHTML = '<button id="home-scan-btn"></button>';
  localStorage.clear();
  state.setConfig({ homeAssistant: { url: 'https://demo.example' } });
  state.setStates({
    'light.test': {
      entity_id: 'light.test',
      state: 'on',
      attributes: { friendly_name: 'Kitchen light' },
    },
  });
  state.setAreas({ kit: { area_id: 'kit', name: 'Kitchen' } });
  state.setDeviceRegistry([{ id: 'lamp', area_id: 'kit' }]);
  state.setEntityRegistry([{ entity_id: 'light.test', device_id: 'lamp' }]);
  unsubscribe = jest.fn();
  session = { subscribe: jest.fn(() => unsubscribe) };
  api = {
    roomEngineReady: jest.fn(async () => false),
    stopRoomCapture: jest.fn(async () => {}),
    startRoomCapture: jest.fn(async () => ({ error: 'network' })),
  };
  runLight = jest.fn();
  openHome({ api, session, runLight });
});
afterEach(() => {
  if (modal()) button('Close').click();
  document.body.replaceChildren();
  localStorage.clear();
  jest.restoreAllMocks();
});
test('entry does not start a listener, mock data is never saved, invalid and canceled edits do not change saved geometry', () => {
  openHome({ api, session, runLight });
  expect(document.querySelectorAll('#home-scan')).toHaveLength(1);
  expect(api.startRoomCapture).not.toHaveBeenCalled();
  expect(saved()).toBeNull();
  button('Draw room').click();
  expect(button('Save room').disabled).toBe(false);
  change('Width (m)', '4000');
  button('Save room').click();
  expect(saved()).toBeNull();
  change('Width (m)', '5');
  change('Home Assistant area', 'kit');
  button('Save room').click();
  const model = saved();
  expect(model.rooms[0]).toEqual({
    name: 'Kitchen',
    areaId: 'kit',
    height: 2.5,
    points: [
      [0, 0],
      [5, 0],
      [5, 3],
      [0, 3],
    ],
  });
  expect(modal().querySelector('.hs-device').getAttribute('aria-pressed')).toBe('true');
  expect(runLight).not.toHaveBeenCalled();
  modal().querySelector('.hs-device').click();
  expect(runLight).toHaveBeenCalledWith(state.STATES['light.test']);
  button('Edit room').click();
  expect(unsubscribe).toHaveBeenCalledTimes(1);
  change('Depth (m)', '4');
  button('Turn room').click();
  expect(input('Width (m)').value).toBe('4');
  button('Undo').click();
  expect(input('Width (m)').value).toBe('5');
  button('Cancel').click();
  expect(saved()).toEqual(model);
});
test('places a second room, reopens saved geometry, and keeps text as text', () => {
  button('Draw room').click();
  change('Room name', '<img src=x>');
  button('Save room').click();
  button('Add room').click();
  button('Draw room').click();
  change('Wall height (m)', '3');
  button('Add corner').click();
  button('Save room').click();
  expect(saved().rooms).toHaveLength(2);
  expect(saved().rooms[1]).toMatchObject({ height: 3 });
  expect(saved().rooms[1].points).toHaveLength(5);
  expect(saved().rooms[1].points[0][0]).toBeGreaterThan(4);
  button('Close').click();
  openHome({ api, session, runLight });
  expect(modal().querySelector('img')).toBeNull();
  expect(button('<img src=x>')).toBeTruthy();
  button('Floor plan').click();
  expect(modal().querySelectorAll('g[data-room]')).toHaveLength(2);
});
describe('first video import', () => {
  function chooseClip() {
    const input = modal().querySelector('input[type=file]');
    Object.defineProperty(input, 'files', { value: [new File(['clip'], 'room.mp4')] });
    input.dispatchEvent(new Event('change'));
  }
  beforeEach(() => {
    jest.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    jest.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
    URL.createObjectURL = jest.fn(() => 'blob:video');
    URL.revokeObjectURL = jest.fn();
    jest.spyOn(decoder, 'openVideo').mockResolvedValue(30);
    api.roomEngineStatus = jest.fn(async () => ({
      ready: false,
      supported: true,
      bytes: 42384971,
    }));
    api.installRoomEngine = jest.fn(async () => {
      api.roomEngineStatus.mockResolvedValue({ ready: true, supported: true });
    });
    api.reconstructRoom = jest.fn(async () => ({ error: 'coverage' }));
  });
  afterEach(() => {
    if (modal()) button('Close').click();
    delete URL.createObjectURL;
    delete URL.revokeObjectURL;
  });
  test('traces an L from the short end without closing a wall through the room', async () => {
    jest.spyOn(decoder, 'extractFrames').mockResolvedValue({ frames: [new Uint8Array(10)] });
    api.roomEngineReady.mockResolvedValue(true);
    api.reconstructRoom.mockResolvedValue({
      outline: [],
      floor: true,
      path: [],
      registered: 19,
      frames: 21,
      cloud: [
        [0, 0, 0],
        [5, 0, 0],
        [5, 4, 0],
        [0, 4, 0],
      ],
    });
    chooseClip();
    await settle();
    const svg = modal().querySelector('.hs-scene');
    svg.getScreenCTM = () => ({ inverse: () => null });
    svg.setPointerCapture = () => {};
    svg.hasPointerCapture = () => false;
    const tap = ([x, z]) => {
      // Project the four known extents into the viewer's 480 x 270 plan.
      svg.createSVGPoint = () => ({
        matrixTransform: () => ({ x: 103.75 + x * 54.5, y: 26 + z * 54.5 }),
      });
      for (const type of ['pointerdown', 'pointerup'])
        svg.dispatchEvent(new MouseEvent(type, { bubbles: true }));
    };
    const shape = [
      [5, 0],
      [5, 2],
      [2.5, 2],
      [2.5, 4],
      [0, 4],
      [0, 0],
    ];
    shape.slice(0, 4).forEach(tap);
    expect(svg.querySelectorAll('[data-corner]')).toHaveLength(4);
    expect(button('Use outline').disabled).toBe(true);
    expect(svg.querySelector('[data-room] polygon')).toBeNull();
    expect(saved()).toBeNull();
    shape.slice(4).forEach(tap);
    expect(button('Use outline').disabled).toBe(false);
    button('Use outline').click();
    button('Save room').click();
    expect(saved().rooms[0].points).toEqual(shape);
  });
  test('unsupported spans block acceptance and keep the original points visible for correction', async () => {
    jest.spyOn(decoder, 'extractFrames').mockResolvedValue({ frames: [new Uint8Array(10)] });
    api.roomEngineReady.mockResolvedValue(true);
    api.reconstructRoom.mockResolvedValue({
      outline: [
        [0, 0],
        [5, 0],
        [5, 4],
        [0, 4],
      ],
      floor: true,
      path: [],
      registered: 93,
      frames: 93,
      cloud: [
        [0, 0, 0],
        [5, 0, 0],
        [5, 4, 0],
        [0, 4, 0],
      ],
      walls: [[[0, 0.4]], [], [], [[0.5, 1]]].map((gaps) => ({
        gaps,
        coverage: gaps.length ? 0.5 : 1,
        points: 100,
      })),
    });
    chooseClip();
    await settle();
    expect(button('Use outline').disabled).toBe(true);
    expect(modal().querySelectorAll('[data-gap]')).toHaveLength(2);
    change('Measured length (m)', '5.5');
    expect(modal().querySelectorAll('[data-gap]')).toHaveLength(2);
    modal().querySelector('.hs-warning input[type=checkbox]').click();
    button('Use outline').click();
    expect(input('Width (m)').value).toBe('5.5');
    button('Undo').click();
    expect(modal().querySelectorAll('[data-gap]')).toHaveLength(2);
    expect(modal().querySelector('.hs-source-video').hidden).toBe(false);
    button('Undo').click();
    expect(input('Measured length (m)').value).toBe('5');
    expect(saved()).toBeNull();
  });
  test('an invalid clip is rejected before asking about an optional download', async () => {
    jest.spyOn(decoder, 'extractFrames').mockRejectedValue(new Error('length'));
    chooseClip();
    await settle();
    expect(modal().textContent).toContain('Choose a clip between 2 seconds and 2 minutes.');
    expect(api.roomEngineStatus).not.toHaveBeenCalled();
    expect(api.installRoomEngine).not.toHaveBeenCalled();
    expect(api.reconstructRoom).not.toHaveBeenCalled();
  });
  test('a successful install reuses the checked frames without reopening the video', async () => {
    const frames = [new Uint8Array([1, 2, 3])];
    const extract = jest.spyOn(decoder, 'extractFrames').mockResolvedValue({ frames });
    chooseClip();
    await settle();
    expect(api.installRoomEngine).not.toHaveBeenCalled();
    button('Install video matching').click();
    await settle();
    expect(decoder.openVideo).toHaveBeenCalledTimes(1);
    expect(extract).toHaveBeenCalledTimes(1);
    expect(api.reconstructRoom).toHaveBeenCalledWith(frames);
    expect(modal().textContent).toContain('Too few matching views');
  });
  test('canceling during install never resumes the clip later', async () => {
    jest.spyOn(decoder, 'extractFrames').mockResolvedValue({ frames: [new Uint8Array(10)] });
    let finish;
    api.installRoomEngine = jest.fn(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    chooseClip();
    await settle();
    button('Install video matching').click();
    button('Cancel').click();
    api.roomEngineStatus.mockResolvedValue({ ready: true, supported: true });
    finish();
    await settle();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:video');
    expect(api.reconstructRoom).not.toHaveBeenCalled();
    expect(button('Draw room')).toBeTruthy();
  });
});
test('revokes a code if the user leaves before the listener starts', async () => {
  let resolve;
  api.startRoomCapture = jest.fn(
    () =>
      new Promise((done) => {
        resolve = done;
      })
  );
  button('Scan with phone').click();
  button('Back').click();
  resolve({ id: 'obsolete' });
  await settle();
  expect(api.stopRoomCapture).toHaveBeenCalledWith('obsolete');
  expect(saved()).toBeNull();
});
test('private network failure is recoverable without creating a partial room', async () => {
  button('Scan with phone').click();
  await settle();
  expect(modal().textContent).toMatch(/private Wi-Fi/);
  button('New code').click();
  await settle();
  expect(api.startRoomCapture).toHaveBeenCalledTimes(2);
  button('Back').click();
  expect(saved()).toBeNull();
});
test('a phone scan offers only the projected outline until it is reviewed, then drops all video data', async () => {
  const marks = [0, 90, 180, 270].map((alpha, i) => ({ alpha, beta: 55, gamma: 0, time: i + 1 }));
  jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ fillRect: jest.fn() });
  jest.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  jest.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  URL.createObjectURL = jest.fn(() => 'blob:private');
  URL.revokeObjectURL = jest.fn();
  api.startRoomCapture = jest.fn(async () => ({
    id: 'capture',
    url: 'https://scan.example/#one',
    secure: true,
    address: '192.168.3.5',
    addresses: ['192.168.3.5'],
    expiresAt: Date.now() + 20000,
  }));
  api.readRoomCapture = jest.fn(async () => ({
    phase: 'received',
    video: { marks, type: 'video/mp4', data: new Uint8Array(19) },
  }));
  button('Scan with phone').click();
  await settle();
  expect(modal().textContent).toContain('Projected from the floor corners');
  expect(saved()).toBeNull();
  change('Lens height (m)', '1.8');
  button('Use outline').click();
  button('Save room').click();
  expect(saved().rooms[0].points).toHaveLength(4);
  expect(Object.keys(saved().rooms[0]).sort()).toEqual(['areaId', 'height', 'name', 'points']);
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:private');
  expect(api.stopRoomCapture).toHaveBeenCalledWith('capture');
  delete URL.createObjectURL;
  delete URL.revokeObjectURL;
});

test('imports a measured outline without any video or matching pipeline, and checks distortion', async () => {
  const lens = 1.35;
  const marks = [
    [-2.5, -2],
    [2.5, -2],
    [2.745, 2],
    [-2.745, 2],
  ].map(([x, z], time) => ({
    alpha: (360 + (Math.atan2(-x, -z) * 180) / Math.PI) % 360,
    beta: (Math.atan2(Math.hypot(x, z), lens) * 180) / Math.PI,
    gamma: 0,
    time,
  }));
  const file = modal().querySelector('input[accept*="json"]');
  const read = jest
    .fn()
    .mockResolvedValueOnce('{}')
    .mockResolvedValue(JSON.stringify({ kind: '3d-home-outline', version: 1, lens, marks }));
  Object.defineProperty(file, 'files', { value: [{ size: 500, text: read }] });
  file.dispatchEvent(new Event('change'));
  await settle();
  expect(modal().textContent).toContain('Choose a valid outline');
  file.dispatchEvent(new Event('change'));
  await settle();
  expect(api.roomEngineReady).not.toHaveBeenCalled();
  expect(input('Lens height (m)').value).toBe('1.35');
  expect(modal().querySelector('video')).toBeNull();
  expect(input('Measured length (m)').value).toBe('5');
  change('Check another wall', '2');
  change('Second length (m)', '5');
  expect(modal().textContent).toContain('distortion');
  change('Second length (m)', '5.49');
  expect(modal().textContent).toContain('agrees');
  change('Units', 'ft');
  const inches = modal().querySelector('[aria-label="Measured length (m) · Inches"]');
  expect(inches.valueAsNumber).toBeCloseTo(4.85);
  inches.value = '6';
  inches.dispatchEvent(new Event('change'));
  button('Use outline').click();
  button('Save room').click();
  expect(saved().rooms[0].points[1][0] - saved().rooms[0].points[0][0]).toBeCloseTo(198 * 0.0254);
  expect(JSON.stringify(saved())).not.toMatch(/marks|lens|video/i);
});

test('a known wall corrects the scale uniformly and can be undone without changing the wall height', async () => {
  button('Draw room').click();
  const wall = input('Reference wall');
  wall.closest('details').open = true;
  await settle();
  change('Reference wall', '1');
  expect(input('Measured length (m)').value).toBe('3');
  expect(modal().querySelector('.hs-plan line[stroke="#ffcd80"]')).toBeTruthy();
  change('Measured length (m)', '4.5');
  expect(input('Width (m)').value).toBe('6');
  expect(input('Depth (m)').value).toBe('4.5');
  expect(input('Wall height (m)').value).toBe('2.5');
  button('Undo').click();
  expect(input('Width (m)').value).toBe('4');
  expect(input('Measured length (m)').value).toBe('3');
  change('Measured length (m)', '3.75');
  button('Save room').click();
  expect(saved().rooms[0].points[2]).toEqual([5, 3.75]);
});

test('replaces the waiting code with the phone guide and count, without receiving images', async () => {
  jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ fillRect: jest.fn() });
  api.startRoomCapture = jest.fn(async () => ({
    id: 'live',
    url: 'https://scan.example/#once',
    secure: true,
    address: '192.168.1.2',
    addresses: ['192.168.1.2'],
    expiresAt: Date.now() + 60000,
  }));
  api.readRoomCapture = jest.fn(async () => ({
    phase: 'recording',
    progress: { step: 'door', count: 22 },
  }));
  button('Scan with phone').click();
  await settle();
  expect(modal().querySelector('.hs-qr').closest('[hidden]')).not.toBeNull();
  expect(modal().textContent).toContain('Clear views · 22');
  expect(modal().textContent).toContain('Film the doorway');
  expect(modal().querySelector('video')).toBeNull();
  button('Back').click();
  expect(api.stopRoomCapture).toHaveBeenCalledWith('live');
});

test('watches linked devices only and reflects updated area assignments, hidden lights and missing states', () => {
  const events = {};
  session.on = (event, listener) => {
    events[event] = listener;
    return () => delete events[event];
  };
  button('Draw room').click();
  change('Home Assistant area', 'kit');
  button('Save room').click();
  const node = () => modal().querySelector('.hs-device');
  const lamp = node();
  const changed = session.subscribe.mock.calls.at(-1)[0];
  changed([{ entityId: 'sensor.outside' }]);
  expect(node()).toBe(lamp);
  state.setEntityState({ ...state.STATES['light.test'], state: 'off' });
  changed([{ entityId: 'light.test' }]);
  expect(node().getAttribute('aria-pressed')).toBe('false');
  state.setEntityRegistry([{ entity_id: 'light.test', area_id: 'kit', hidden_by: 'user' }]);
  events['registries-updated']();
  expect(node()).toBeNull();
  state.setEntityRegistry([{ entity_id: 'light.test', area_id: 'elsewhere', device_id: 'lamp' }]);
  events['registries-updated']();
  expect(node()).toBeNull();
  state.setEntityRegistry([{ entity_id: 'light.test', area_id: 'kit' }]);
  state.setStates({});
  events.snapshot();
  expect(node()).toBeNull();
  button('Close').click();
  expect(events).toEqual({});
});
