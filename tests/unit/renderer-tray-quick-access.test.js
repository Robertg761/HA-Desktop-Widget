/**
 * @jest-environment jsdom
 */

const { createRendererHarness, warmUpRenderer } = require('../helpers/renderer-harness');

describe("the tray's Quick Access list after a reconnect", () => {
  const harness = createRendererHarness();
  const { oauthConfig, flushAsync } = harness;

  const light = {
    entity_id: 'light.kitchen',
    state: 'on',
    attributes: { friendly_name: 'Kitchen' },
  };
  const config = () => ({ ...oauthConfig(), favoriteEntities: ['light.kitchen'] });

  const loadRenderer = () =>
    harness.load({
      config: config(),
      configureApi: (api) => {
        api.publishTrayQuickAccess = jest.fn().mockResolvedValue({ success: true });
      },
      settings: { revealUpdateStatus: jest.fn() },
      constants: { WS_INITIAL_STATES_TIMEOUT_MS: 90000 },
    });

  // Logs in and answers get_states with the kitchen light, as Home Assistant does on each connect.
  const connect = async () => {
    const { websocket } = harness;
    let requestId = 20;
    const ids = {
      get_states: 10,
      get_services: 11,
      'config/area_registry/list': 12,
      get_config: 13,
    };
    websocket.request.mockImplementation((payload) => {
      const request = new Promise(() => {});
      request.id = ids[payload.type] ?? requestId++;
      return request;
    });
    websocket.emit('message', { type: 'auth_ok' });
    websocket.emit('message', { type: 'result', id: 10, success: true, result: [light] });
    websocket.connected = true;
    await flushAsync();
  };

  warmUpRenderer(loadRenderer, () => harness.cleanup());
  afterEach(() => harness.cleanup());

  it('publishes the list again on every snapshot, though nothing in it changed', async () => {
    // Main empties its copy whenever the computer sleeps or the window stops answering. If the
    // renderer only sent a list that differs from the last one, the submenu would stay gone
    // after a wake until a favourite changed state.
    await loadRenderer();
    await connect();
    const publish = harness.electronAPI.publishTrayQuickAccess;
    const published = publish.mock.calls.filter(([items]) => items.length > 0);
    expect(published.length).toBeGreaterThan(0);
    const before = publish.mock.calls.length;

    harness.websocket.connected = false;
    harness.websocket.emit('close', {});
    await flushAsync();
    await connect();

    expect(publish.mock.calls.length).toBeGreaterThan(before);
    expect(publish.mock.calls.at(-1)[0]).toEqual(published.at(-1)[0]);
  });
});
