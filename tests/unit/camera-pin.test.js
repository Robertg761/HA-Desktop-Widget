const EventEmitter = require('events');
const { createCameraPinRelay } = require('../../src/camera-pin.js');
const { normalizeDesktopPinActionRequest } = require('../../src/desktop-pin-ipc.cjs');

const id = 'camera.door';
const offer = { type: 'camera/webrtc/offer', offer: 'v=0', key: 'first' };

test('only cameras can request the allowed signaling messages and targeting stays in main', () => {
  const signal = (entityId, payload) =>
    normalizeDesktopPinActionRequest(entityId, 'camera-signal', payload);
  expect(signal('light.door', offer).success).toBe(false);
  expect(signal(id, { type: 'call_service', key: 'first' }).success).toBe(false);
  expect(signal(id, { type: 'stop' }).success).toBe(false);
  expect(
    signal(id, { ...offer, entity_id: 'camera.other', session_id: 'external' }).payload
  ).toEqual(offer);
});

test('replaces one subscription per pin, rejects stale ICE and releases on renderer crash', async () => {
  const ws = new EventEmitter();
  const unsubscribe = jest.fn();
  ws.subscribeMessage = jest.fn(() => unsubscribe);
  ws.request = jest.fn();
  const publish = jest.fn();
  const relay = createCameraPinRelay(ws, publish);
  await relay(id, offer);
  const old = ws.subscribeMessage.mock.calls[0][1];
  await relay(id, { ...offer, key: 'next' });
  expect(unsubscribe).toHaveBeenCalledTimes(1);
  old({ type: 'answer', answer: 'late' });
  expect(publish).not.toHaveBeenCalled();
  ws.subscribeMessage.mock.calls[1][1]({ type: 'session', session_id: 'actual' });
  const ice = { type: 'camera/webrtc/candidate', key: 'first', candidate: { candidate: 'ice' } };
  await relay(id, ice);
  expect(ws.request).not.toHaveBeenCalled();
  await relay(id, { ...ice, key: 'next', session_id: 'wrong' });
  expect(ws.request).toHaveBeenCalledWith({
    type: ice.type,
    entity_id: id,
    candidate: ice.candidate,
    session_id: 'actual',
  });
  await relay(id, { type: 'stop', key: 'first' });
  expect(unsubscribe).toHaveBeenCalledTimes(1);
  await relay(id, { type: 'stop' });
  expect(unsubscribe).toHaveBeenCalledTimes(2);
  await relay(id, { type: 'camera/stream' });
  expect(ws.request).toHaveBeenLastCalledWith({
    type: 'camera/stream',
    entity_id: id,
    format: 'hls',
  });
});

test('the ready overlay yields to the picture except on hover or keyboard focus', () => {
  const css = require('fs').readFileSync(
    require('path').join(__dirname, '../../styles.css'),
    'utf8'
  );
  expect(css).toMatch(
    /\.desktop-pin-camera-control\[data-camera-preview-has-frame='true'\]\[data-camera-preview-state='ready'\]:not\(\s*:hover,\s*:focus-within\s*\)\s*\.desktop-pin-camera-bar\s*\{\s*opacity: 0;/
  );
});
