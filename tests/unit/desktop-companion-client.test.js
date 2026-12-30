/**
 * @jest-environment jsdom
 */

const EventEmitter = require('events');

const mockLogger = {
  debug: jest.fn(),
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
};
jest.mock('../../src/logger', () => mockLogger);

const {
  ALLOWED_ACTIONS,
  COMMAND_CLOCK_SKEW_MS,
  DesktopCompanionClient,
  PROTOCOL_VERSION,
  normalizeState,
} = require('../../src/desktop-companion-client');

class FakeWebSocket extends EventEmitter {
  constructor() {
    super();
    this.connected = true;
    this.requests = [];
    this.commandHandler = null;
    this.unsubscribe = jest.fn();
  }

  isConnected() {
    return this.connected;
  }

  async request(message) {
    this.requests.push(message);
    if (message.type === 'ha_desktop_widget/get_info') {
      return { success: true, result: { protocol_version: PROTOCOL_VERSION } };
    }
    return { success: true, result: {} };
  }

  // Answers like Home Assistant, a moment later: accepted, unless a test set subscribeOutcome.
  subscribeMessage(message, handler, { onResult } = {}) {
    this.requests.push(message);
    this.commandHandler = handler;
    const outcome = this.subscribeOutcome || { success: true };
    Promise.resolve().then(() => onResult?.(outcome));
    return this.unsubscribe;
  }
}

function createClient(overrides = {}) {
  const websocket = overrides.websocket || new FakeWebSocket();
  const executeCommand =
    overrides.executeCommand || jest.fn(async () => ({ visible: true, current_page: 'lighting' }));
  const client = new DesktopCompanionClient({
    websocket,
    getRegistration: jest.fn(async () => ({
      desktop_id: 'desktop-1',
      name: 'HA Desktop Widget',
      platform: 'linux',
      architecture: 'x64',
      app_version: '3.8.0',
      capabilities: ['visibility', 'switch_page'],
    })),
    getState:
      overrides.getState || jest.fn(async () => ({ visible: true, current_page: 'default' })),
    executeCommand,
    heartbeatIntervalMs: 60_000,
    logger: mockLogger,
  });
  return { client, executeCommand, websocket };
}

describe('DesktopCompanionClient', () => {
  afterEach(() => {
    jest.clearAllMocks();
    jest.useRealTimers();
  });

  const command = (id, action = 'toggle') => ({
    command_id: id,
    action,
    protocol_version: PROTOCOL_VERSION,
    expires_at: new Date(Date.now() + 30_000).toISOString(),
  });
  const flush = async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  };

  test.each(['lock_screen', 'sleep_computer', 'media_play_pause', 'media_mute'])(
    'routes %s through the companion',
    async (action) => {
      const { client, executeCommand } = createClient();
      expect(await client.executeReceivedCommand(command('id', action))).toMatchObject({
        status: 'completed',
      });
      expect(executeCommand).toHaveBeenCalledWith({ action, payload: {} });
    }
  );

  test('bounds app names and accepts only integer percentages', () => {
    expect(
      normalizeState({
        cpu_usage: 0,
        memory_usage: 100,
        disk_usage: 50,
        active_app: ' Editor ',
        window_title: 'private',
      })
    ).toEqual({ cpu_usage: 0, memory_usage: 100, disk_usage: 50, active_app: 'Editor' });
    expect(
      normalizeState({ cpu_usage: -1, memory_usage: 101, disk_usage: '50', active_app: 42 })
    ).toEqual({});
    expect(normalizeState({ cpu_usage: 0.1, active_app: 'a'.repeat(150) })).toEqual({
      active_app: 'a'.repeat(128),
    });
  });

  test('a sensor rejection keeps previously supported presence fields', async () => {
    const { client, websocket } = createClient();
    client.start();
    await flush();
    const request = jest
      .spyOn(websocket, 'request')
      .mockResolvedValueOnce({ success: false, error: { code: 'invalid_format' } });
    const state = { battery_level: 80, user_active: true };
    const raw = { ...state, cpu_usage: 20, active_app: 'Editor' };
    expect(await client.reportState(null, raw)).toBe(true);
    expect(await client.reportState(null, raw)).toBe(true);
    expect(request.mock.calls.map(([message]) => message.state)).toEqual([raw, state, state]);
    client.stop();
  });

  test('concurrent duplicate delivery executes once and acknowledges each delivery', async () => {
    let release;
    const executeCommand = jest.fn(
      () =>
        new Promise((resolve) => {
          release = resolve;
        })
    );
    const { client, websocket } = createClient({ executeCommand });
    const first = client.handleCommand('desktop-1', command('duplicate'));
    const second = client.handleCommand('desktop-1', command('duplicate'));
    await flush();
    expect(executeCommand).toHaveBeenCalledTimes(1);
    release({ visible: true });
    await Promise.all([first, second]);
    const acknowledgements = websocket.requests.filter((r) => r.type.endsWith('/ack_command'));
    expect(acknowledgements).toHaveLength(2);
    expect(acknowledgements[0]).toEqual(acknowledgements[1]);
  });

  test('distinct commands execute in delivery order', async () => {
    let release;
    const executeCommand = jest
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            release = resolve;
          })
      )
      .mockResolvedValue({ visible: false });
    const { client } = createClient({ executeCommand });
    const first = client.handleCommand('desktop-1', command('first', 'show'));
    const second = client.handleCommand('desktop-1', command('second', 'hide'));
    await flush();
    expect(executeCommand).toHaveBeenCalledTimes(1);
    release({ visible: true });
    await Promise.all([first, second]);
    expect(executeCommand.mock.calls.map(([value]) => value.action)).toEqual(['show', 'hide']);
  });

  describe('session reset with queued commands', () => {
    const ackFor = (websocket, id) =>
      websocket.requests.filter((r) => r.type.endsWith('/ack_command') && r.command_id === id);

    async function resetWithRunningAndQueued({
      start = false,
      restart = (client) => client.resetSession(),
    } = {}) {
      const releases = [];
      const executeCommand = jest.fn(
        () =>
          new Promise((resolve) => {
            releases.push(resolve);
          })
      );
      const { client, websocket } = createClient({ executeCommand });
      if (start) {
        client.start();
        await flush();
      }
      const running = client.handleCommand('desktop-1', command('running', 'show'));
      const queued = client.handleCommand('desktop-1', command('queued', 'hide'));
      await flush();
      expect(executeCommand).toHaveBeenCalledTimes(1);
      await restart(client, websocket);
      return { client, websocket, executeCommand, releases, running, queued };
    }

    test('redelivering a queued command in the next session executes it fresh', async () => {
      const { client, websocket, executeCommand, releases, running, queued } =
        await resetWithRunningAndQueued();
      const redelivered = client.handleCommand('desktop-1', command('queued', 'hide'));
      await flush();
      // The command from the ended session is still running, so nothing else may start yet.
      expect(executeCommand).toHaveBeenCalledTimes(1);
      releases[0]({ visible: true });
      await flush();
      expect(executeCommand).toHaveBeenCalledTimes(2);
      releases[1]({ visible: false });
      await Promise.all([running, queued, redelivered]);
      expect(executeCommand.mock.calls.map(([value]) => value.action)).toEqual(['show', 'hide']);
      const acks = ackFor(websocket, 'queued');
      expect(acks).toHaveLength(1);
      expect(acks[0].status).toBe('completed');
      expect(ackFor(websocket, 'running')).toHaveLength(0);
    });

    test('a replacement socket that authenticates without closing also starts fresh', async () => {
      const { client, websocket, executeCommand, releases, running, queued } =
        await resetWithRunningAndQueued({
          start: true,
          restart: async (_client, socket) => {
            socket.emit('message', { type: 'auth_ok' });
            await flush();
          },
        });
      const redelivered = client.handleCommand('desktop-1', command('queued', 'hide'));
      releases[0]({ visible: true });
      await flush();
      expect(executeCommand).toHaveBeenCalledTimes(2);
      releases[1]({ visible: false });
      await Promise.all([running, queued, redelivered]);
      expect(ackFor(websocket, 'queued').map((ack) => ack.status)).toEqual(['completed']);
    });

    test('a running command redelivered in the next session executes once', async () => {
      const { client, websocket, executeCommand, releases, running, queued } =
        await resetWithRunningAndQueued();
      const redelivered = client.handleCommand('desktop-1', command('running', 'show'));
      await flush();
      expect(executeCommand).toHaveBeenCalledTimes(1);
      releases[0]({ visible: true, current_page: 'real' });
      await Promise.all([running, queued, redelivered]);
      expect(executeCommand).toHaveBeenCalledTimes(1);
      const acks = ackFor(websocket, 'running');
      expect(acks).toHaveLength(1);
      expect(acks[0].status).toBe('completed');
      expect(acks[0].state.current_page).toBe('real');
    });

    test('a command dropped by a session reset is not cached for later redelivery', async () => {
      const { client, websocket, executeCommand, releases, running, queued } =
        await resetWithRunningAndQueued();
      releases[0]({ visible: true });
      await Promise.all([running, queued]);
      expect(executeCommand).toHaveBeenCalledTimes(1);
      expect(client.commandResults.size).toBe(1);
      expect(ackFor(websocket, 'queued')).toHaveLength(0);

      const redelivered = client.handleCommand('desktop-1', command('queued', 'hide'));
      await flush();
      expect(executeCommand).toHaveBeenCalledTimes(2);
      releases[1]({ visible: false });
      await redelivered;
      expect(ackFor(websocket, 'queued').map((ack) => ack.status)).toEqual(['completed']);
    });
  });

  test.each(['get_info', 'register_device', 'report_state', 'put_config_snapshot'])(
    'stop during %s leaves no subscription or heartbeat',
    async (stage) => {
      const { client, websocket } = createClient();
      client.getConfigDocument = async () => ({ ui: { theme: 'dark' } });
      let release;
      const answer = websocket.request.bind(websocket);
      websocket.request = (message) =>
        message.type === `ha_desktop_widget/${stage}`
          ? new Promise((resolve) => {
              release = resolve;
            })
          : answer(message);
      client.started = true;
      const initializing = client.initializeSession();
      await flush();
      expect(release).toEqual(expect.any(Function));
      client.stop();
      release({ success: true, result: { protocol_version: PROTOCOL_VERSION } });
      expect(await initializing).toBe(false);
      expect(client.heartbeatTimer).toBeNull();
      expect(client.unsubscribeCommands).toBeNull();
      expect(client.lastConfigSnapshot).toBeNull();
    }
  );

  test('each new session republishes an unchanged layout', async () => {
    const { client, websocket } = createClient();
    client.getConfigDocument = async () => ({ ui: { theme: 'dark' } });
    client.started = true;
    await client.initializeSession();
    client.resetSession();
    await client.initializeSession();
    client.stop();
    expect(websocket.requests.filter((r) => r.type.endsWith('/put_config_snapshot'))).toHaveLength(
      2
    );
  });

  test('registers, subscribes, and reports state for an authenticated session', async () => {
    const { client, websocket } = createClient();
    client.start();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(websocket.requests).toEqual(
      expect.arrayContaining([
        { type: 'ha_desktop_widget/get_info' },
        expect.objectContaining({
          type: 'ha_desktop_widget/register_device',
          desktop_id: 'desktop-1',
          protocol_version: PROTOCOL_VERSION,
        }),
        {
          type: 'ha_desktop_widget/subscribe_commands',
          desktop_id: 'desktop-1',
        },
        expect.objectContaining({
          type: 'ha_desktop_widget/report_state',
          desktop_id: 'desktop-1',
          state: { visible: true, current_page: 'default' },
        }),
      ])
    );
    client.stop();
    expect(websocket.unsubscribe).toHaveBeenCalledTimes(1);
  });

  test('executes and acknowledges a valid command exactly once', async () => {
    const { client, executeCommand, websocket } = createClient();
    client.start();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const command = {
      protocol_version: PROTOCOL_VERSION,
      command_id: 'command-1',
      action: 'switch_page',
      payload: { page_id: 'lighting' },
      expires_at: new Date(Date.now() + 30_000).toISOString(),
    };

    await websocket.commandHandler(command);
    await websocket.commandHandler(command);

    expect(executeCommand).toHaveBeenCalledTimes(1);
    expect(executeCommand).toHaveBeenCalledWith({
      action: 'switch_page',
      payload: { page_id: 'lighting' },
    });
    const acknowledgements = websocket.requests.filter(
      (request) => request.type === 'ha_desktop_widget/ack_command'
    );
    expect(acknowledgements).toHaveLength(2);
    expect(acknowledgements[0]).toMatchObject({
      desktop_id: 'desktop-1',
      command_id: 'command-1',
      status: 'completed',
      state: { visible: true, current_page: 'lighting' },
    });
    client.stop();
  });

  test.each([
    [
      'expired',
      {
        protocol_version: PROTOCOL_VERSION,
        action: 'show',
        expires_at: new Date(Date.now() - COMMAND_CLOCK_SKEW_MS - 1000).toISOString(),
      },
      'expired',
    ],
    [
      'protocol mismatch',
      {
        protocol_version: PROTOCOL_VERSION + 1,
        action: 'show',
        expires_at: new Date(Date.now() + 30_000).toISOString(),
      },
      'protocol',
    ],
    [
      'unsupported action',
      {
        protocol_version: PROTOCOL_VERSION,
        action: 'run_shell_command',
        expires_at: new Date(Date.now() + 30_000).toISOString(),
      },
      'action',
    ],
  ])('rejects an %s command without executing it', async (_label, command, errorFragment) => {
    const { client, executeCommand, websocket } = createClient();
    client.start();
    await new Promise((resolve) => setTimeout(resolve, 0));

    await websocket.commandHandler({ command_id: `command-${errorFragment}`, ...command });

    expect(executeCommand).not.toHaveBeenCalled();
    expect(websocket.requests).toContainEqual(
      expect.objectContaining({
        type: 'ha_desktop_widget/ack_command',
        status: 'failed',
        error: expect.stringMatching(new RegExp(errorFragment, 'i')),
      })
    );
    client.stop();
  });

  test('runs a command whose time has passed only because this clock runs ahead of Home Assistant', async () => {
    const { client, executeCommand, websocket } = createClient();
    client.start();
    await new Promise((resolve) => setTimeout(resolve, 0));

    // Home Assistant gave the command 30 seconds from `issued`. It arrives 5 seconds later, and
    // this computer's clock is 90 seconds ahead of Home Assistant's, so by its reading the command
    // ran out a minute ago.
    const issued = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(issued + 5_000 + 90_000);
    try {
      await websocket.commandHandler({
        command_id: 'command-skew',
        action: 'show',
        protocol_version: PROTOCOL_VERSION,
        expires_at: new Date(issued + 30_000).toISOString(),
      });
    } finally {
      clock.mockRestore();
    }

    expect(executeCommand).toHaveBeenCalledWith({ action: 'show', payload: {} });
    expect(websocket.requests).toContainEqual(
      expect.objectContaining({ command_id: 'command-skew', status: 'completed' })
    );
    client.stop();
  });

  test('still refuses a command that is older than the clock tolerance', async () => {
    const { client, executeCommand, websocket } = createClient();
    client.start();
    await new Promise((resolve) => setTimeout(resolve, 0));

    await websocket.commandHandler({
      command_id: 'command-stale',
      action: 'show',
      protocol_version: PROTOCOL_VERSION,
      // Queued for a desktop that was offline for ten minutes.
      expires_at: new Date(Date.now() - 10 * 60_000).toISOString(),
    });

    expect(executeCommand).not.toHaveBeenCalled();
    expect(websocket.requests).toContainEqual(
      expect.objectContaining({
        command_id: 'command-stale',
        status: 'failed',
        error: expect.stringMatching(/expired/i),
      })
    );
    expect(COMMAND_CLOCK_SKEW_MS).toBeLessThan(5 * 60_000);
    client.stop();
  });

  test('executes apply_profile and acknowledges with the applied profile identity', async () => {
    const { buildConfigPatchFromApplyPayload } = require('../../src/profile-schema');
    const updateConfig = jest.fn(async () => ({ success: true }));
    // Mirrors the renderer's apply_profile branch: build the patch, persist it,
    // and acknowledge with the profile identity for drift reporting.
    const executeCommand = jest.fn(async ({ payload }) => {
      const patch = buildConfigPatchFromApplyPayload(payload, { ui: { theme: 'auto' } });
      await updateConfig(patch);
      return {
        visible: true,
        current_page: 'default',
        active_profile_id: patch.haProfile.activeProfileId,
        profile_revision: patch.haProfile.revision,
      };
    });
    const { client, websocket } = createClient({ executeCommand });
    client.start();
    await new Promise((resolve) => setTimeout(resolve, 0));

    await websocket.commandHandler({
      protocol_version: PROTOCOL_VERSION,
      command_id: 'command-apply',
      action: 'apply_profile',
      payload: {
        profile_id: 'profile-1',
        revision: 4,
        schema_version: 1,
        profile: { ui: { theme: 'dark' }, opacity: 0.8 },
      },
      expires_at: new Date(Date.now() + 30_000).toISOString(),
    });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(updateConfig).toHaveBeenCalledWith(
      expect.objectContaining({
        ui: { theme: 'dark' },
        opacity: 0.8,
        haProfile: expect.objectContaining({ activeProfileId: 'profile-1', revision: 4 }),
      })
    );
    expect(websocket.requests).toContainEqual(
      expect.objectContaining({
        type: 'ha_desktop_widget/ack_command',
        command_id: 'command-apply',
        status: 'completed',
        state: {
          visible: true,
          current_page: 'default',
          active_profile_id: 'profile-1',
          profile_revision: 4,
        },
      })
    );
    client.stop();
  });

  test('acknowledges a failed apply_profile when the schema version is unsupported', async () => {
    const { buildConfigPatchFromApplyPayload } = require('../../src/profile-schema');
    const executeCommand = jest.fn(async ({ payload }) => {
      buildConfigPatchFromApplyPayload(payload, {});
      return {};
    });
    const { client, websocket } = createClient({ executeCommand });
    client.start();
    await new Promise((resolve) => setTimeout(resolve, 0));

    await websocket.commandHandler({
      protocol_version: PROTOCOL_VERSION,
      command_id: 'command-apply-bad',
      action: 'apply_profile',
      payload: { profile_id: 'profile-1', revision: 1, schema_version: 99, profile: {} },
      expires_at: new Date(Date.now() + 30_000).toISOString(),
    });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(websocket.requests).toContainEqual(
      expect.objectContaining({
        type: 'ha_desktop_widget/ack_command',
        command_id: 'command-apply-bad',
        status: 'failed',
        error: expect.stringMatching(/schema version/i),
      })
    );
    client.stop();
  });

  test('reports profile identity fields through state normalization', async () => {
    const { client, websocket } = createClient({
      getState: jest.fn(async () => ({
        visible: true,
        current_page: 'default',
        active_profile_id: 'profile-1',
        profile_revision: 2,
        unexpected: 'dropped',
      })),
    });
    client.start();
    await new Promise((resolve) => setTimeout(resolve, 0));

    const report = websocket.requests.find(
      (request) => request.type === 'ha_desktop_widget/report_state'
    );
    expect(report.state).toEqual({
      visible: true,
      current_page: 'default',
      active_profile_id: 'profile-1',
      profile_revision: 2,
    });
    client.stop();
  });

  test('reports the layout snapshot once per unique document', async () => {
    const websocket = new FakeWebSocket();
    const getConfigDocument = jest.fn(async () => ({ ui: { theme: 'dark' } }));
    const client = new DesktopCompanionClient({
      websocket,
      getRegistration: jest.fn(async () => ({ desktop_id: 'desktop-1', name: 'X' })),
      getState: jest.fn(async () => ({ visible: true })),
      getConfigDocument,
      executeCommand: jest.fn(),
      heartbeatIntervalMs: 60_000,
      logger: mockLogger,
    });
    client.start();
    await new Promise((resolve) => setTimeout(resolve, 0));

    const snapshots = () =>
      websocket.requests.filter((r) => r.type === 'ha_desktop_widget/put_config_snapshot');
    expect(snapshots()).toHaveLength(1);
    expect(snapshots()[0].document).toEqual({ ui: { theme: 'dark' } });

    await client.reportConfigSnapshot();
    expect(snapshots()).toHaveLength(1);

    getConfigDocument.mockResolvedValue({ ui: { theme: 'light' } });
    await client.reportConfigSnapshot();
    expect(snapshots()).toHaveLength(2);
    client.stop();
  });

  test('registers again on the open connection when what it can report changes', async () => {
    const websocket = new FakeWebSocket();
    let capabilities = ['visibility'];
    const client = new DesktopCompanionClient({
      websocket,
      getRegistration: jest.fn(async () => ({ desktop_id: 'desktop-1', name: 'X', capabilities })),
      getState: jest.fn(async () => ({ visible: true })),
      getConfigDocument: jest.fn(async () => ({ ui: {} })),
      executeCommand: jest.fn(),
      heartbeatIntervalMs: 60_000,
      logger: mockLogger,
    });
    const registrations = () =>
      websocket.requests.filter((r) => r.type === 'ha_desktop_widget/register_device');

    // Not started: nothing to register again.
    client.restartSession();
    expect(registrations()).toHaveLength(0);

    client.start();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(registrations()).toHaveLength(1);

    capabilities = ['visibility', 'pc_presence'];
    client.presenceFieldsUnsupported = true;
    client.restartSession();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(registrations()).toHaveLength(2);
    expect(JSON.stringify(registrations()[1])).toContain('pc_presence');
    // An integration updated in the meantime gets the presence readings tried again.
    expect(client.presenceFieldsUnsupported).toBe(false);
    client.stop();
  });

  const unknownCommand = {
    success: false,
    error: { code: 'unknown_command', message: 'Unknown command.' },
  };
  const clientWithUnknownCommands = (unknownTypes) => {
    const websocket = new FakeWebSocket();
    const answer = websocket.request.bind(websocket);
    websocket.request = async (message) =>
      unknownTypes.includes(message.type)
        ? (websocket.requests.push(message), unknownCommand)
        : answer(message);
    let layout = 0;
    const client = new DesktopCompanionClient({
      websocket,
      getRegistration: jest.fn(async () => ({ desktop_id: 'desktop-1', name: 'X' })),
      getState: jest.fn(async () => ({ visible: true })),
      // Every call is a new layout, like a dashboard edit.
      getConfigDocument: jest.fn(async () => ({ layout: (layout += 1) })),
      executeCommand: jest.fn(),
      heartbeatIntervalMs: 60_000,
      logger: mockLogger,
    });
    return { client, websocket };
  };

  test('goes quiet for the session when Home Assistant lacks the companion integration', async () => {
    const { client, websocket } = clientWithUnknownCommands([
      'ha_desktop_widget/get_info',
      'ha_desktop_widget/report_state',
      'ha_desktop_widget/put_config_snapshot',
    ]);
    client.start();
    await new Promise((resolve) => setTimeout(resolve, 0));
    for (let i = 0; i < 3; i += 1) {
      await client.reportState();
      await client.reportConfigSnapshot();
    }
    expect(mockLogger.warn).not.toHaveBeenCalled();
    expect(mockLogger.info).toHaveBeenCalledTimes(1);
    expect(websocket.requests.map((request) => request.type)).toEqual([
      'ha_desktop_widget/get_info',
    ]);

    // A new connection checks again, in case the integration was installed meanwhile.
    websocket.emit('message', { type: 'auth_ok' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(websocket.requests.map((request) => request.type)).toEqual([
      'ha_desktop_widget/get_info',
      'ha_desktop_widget/get_info',
    ]);
    expect(mockLogger.warn).not.toHaveBeenCalled();
    client.stop();
  });

  test('keeps reporting state to an older integration that cannot store layouts', async () => {
    const { client, websocket } = clientWithUnknownCommands([
      'ha_desktop_widget/put_config_snapshot',
    ]);
    client.start();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await client.reportConfigSnapshot();
    await client.reportConfigSnapshot();
    expect(await client.reportState()).toBe(true);
    const count = (type) => websocket.requests.filter((request) => request.type === type).length;
    expect(count('ha_desktop_widget/put_config_snapshot')).toBe(1);
    expect(count('ha_desktop_widget/report_state')).toBe(2);
    expect(mockLogger.warn).not.toHaveBeenCalled();
    client.stop();
  });

  test('resets subscriptions and heartbeat state on socket close', async () => {
    jest.useFakeTimers();
    const { client, websocket } = createClient();
    client.start();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    websocket.emit('close');

    expect(websocket.unsubscribe).toHaveBeenCalledTimes(1);
    expect(client.heartbeatTimer).toBeNull();
    client.stop();
  });
});

describe('DesktopCompanionClient session retries', () => {
  const unknownCommand = () =>
    Object.assign(new Error('Unknown command.'), { code: 'unknown_command' });
  const flush = async () => {
    for (let i = 0; i < 30; i += 1) await Promise.resolve();
  };

  // A fake socket whose get_info fails the given number of times before it answers.
  function createFlakyClient(failures, failWith = unknownCommand) {
    const websocket = new FakeWebSocket();
    let remaining = failures;
    const answer = websocket.request.bind(websocket);
    websocket.request = async (message) => {
      if (message.type === 'ha_desktop_widget/get_info' && remaining > 0) {
        remaining -= 1;
        websocket.requests.push(message);
        return {
          success: false,
          error: { code: failWith().code, message: failWith().message },
        };
      }
      return answer(message);
    };
    const { client } = createClient({ websocket });
    return { client, websocket };
  }

  const registrations = (websocket) =>
    websocket.requests.filter((request) => request.type.endsWith('/register_device'));
  const infoRequests = (websocket) =>
    websocket.requests.filter((request) => request.type.endsWith('/get_info'));

  afterEach(() => {
    jest.clearAllMocks();
    jest.useRealTimers();
  });

  test('registers on a later try when Home Assistant did not know the commands yet', async () => {
    jest.useFakeTimers();
    const { client, websocket } = createFlakyClient(1);
    client.start();
    await flush();
    expect(infoRequests(websocket)).toHaveLength(1);
    expect(registrations(websocket)).toHaveLength(0);

    await jest.advanceTimersByTimeAsync(14_999);
    expect(infoRequests(websocket)).toHaveLength(1);
    await jest.advanceTimersByTimeAsync(1);
    await flush();

    expect(infoRequests(websocket)).toHaveLength(2);
    expect(registrations(websocket)).toHaveLength(1);
    expect(client.heartbeatTimer).not.toBeNull();
    client.stop();
  });

  // How long each retry of a session that keeps failing waited, in milliseconds. Time jumps from
  // timer to timer, so a wait of half an hour costs one step.
  async function waitsBetweenAttempts(client, websocket, count) {
    client.start();
    await flush();
    const waits = [];
    for (let attempt = 0; attempt < count; attempt += 1) {
      const before = infoRequests(websocket).length;
      const startedAt = Date.now();
      for (let step = 0; step < 20 && infoRequests(websocket).length === before; step += 1) {
        await jest.advanceTimersToNextTimerAsync();
      }
      waits.push(Date.now() - startedAt);
    }
    client.stop();
    return waits;
  }

  test('waits longer after each failure, up to five minutes', async () => {
    jest.useFakeTimers();
    const { client, websocket } = createFlakyClient(Infinity, () => ({
      code: 'other',
      message: 'Unsupported protocol',
    }));

    expect(await waitsBetweenAttempts(client, websocket, 5)).toEqual([
      15_000, 60_000, 300_000, 300_000, 300_000,
    ]);
  });

  test('asks every half hour once the waits are over when the integration is not installed', async () => {
    jest.useFakeTimers();
    const { client, websocket } = createFlakyClient(Infinity);

    // Most people never install the integration; five-minute asks would go on for as long as the
    // app runs. The first three waits stay short for an integration that is still loading.
    expect(await waitsBetweenAttempts(client, websocket, 5)).toEqual([
      15_000, 60_000, 300_000, 1_800_000, 1_800_000,
    ]);
  });

  test('registers when the integration turns up after the waits are over', async () => {
    jest.useFakeTimers();
    const { client, websocket } = createFlakyClient(4);
    client.start();
    await flush();
    await jest.advanceTimersByTimeAsync(15_000 + 60_000 + 300_000);
    await flush();
    expect(registrations(websocket)).toHaveLength(0);

    await jest.advanceTimersByTimeAsync(29 * 60_000);
    expect(registrations(websocket)).toHaveLength(0);
    await jest.advanceTimersByTimeAsync(60_000);
    await flush();

    expect(registrations(websocket)).toHaveLength(1);
    client.stop();
  });

  test('says the integration is missing once, not on every retry', async () => {
    jest.useFakeTimers();
    const { client } = createFlakyClient(Infinity);
    client.start();
    await flush();
    await jest.advanceTimersByTimeAsync(15_000 + 60_000 + 300_000);
    await flush();

    const notices = mockLogger.info.mock.calls.filter(([message]) =>
      String(message).includes('integration is not installed')
    );
    expect(notices).toHaveLength(1);
    client.stop();
  });

  test('says an unchanged failure once, and a different one when it changes', async () => {
    jest.useFakeTimers();
    let message = 'Unsupported protocol';
    const { client } = createFlakyClient(Infinity, () => ({ code: 'other', message }));
    client.start();
    await flush();
    await jest.advanceTimersByTimeAsync(15_000);
    await flush();
    const warnings = () =>
      mockLogger.warn.mock.calls.filter(([text]) => String(text).includes('session failed'));
    expect(warnings()).toHaveLength(1);

    message = 'Something else';
    await jest.advanceTimersByTimeAsync(60_000);
    await flush();
    expect(warnings()).toHaveLength(2);
    client.stop();
  });

  test('a socket that closes cancels the retry, and the next connection starts the waits over', async () => {
    jest.useFakeTimers();
    const { client, websocket } = createFlakyClient(Infinity);
    client.start();
    await flush();
    await jest.advanceTimersByTimeAsync(15_000);
    await flush();
    expect(infoRequests(websocket)).toHaveLength(2);

    websocket.emit('close', { intentional: false });
    expect(client.sessionRetryTimer).toBeNull();
    await jest.advanceTimersByTimeAsync(10 * 60_000);
    expect(infoRequests(websocket)).toHaveLength(2);

    websocket.emit('message', { type: 'auth_ok' });
    await flush();
    expect(infoRequests(websocket)).toHaveLength(3);
    await jest.advanceTimersByTimeAsync(15_000);
    await flush();
    expect(infoRequests(websocket)).toHaveLength(4);
    client.stop();
  });

  test('stop cancels a pending retry', async () => {
    jest.useFakeTimers();
    const { client, websocket } = createFlakyClient(Infinity);
    client.start();
    await flush();
    client.stop();

    await jest.advanceTimersByTimeAsync(10 * 60_000);

    expect(infoRequests(websocket)).toHaveLength(1);
  });

  test('registers again at the next heartbeat when the commands disappear mid-session', async () => {
    jest.useFakeTimers();
    const { client, websocket } = createClient();
    const answer = websocket.request.bind(websocket);
    let missing = false;
    websocket.request = async (message) => {
      if (missing && message.type === 'ha_desktop_widget/report_state') {
        return { success: false, error: { code: 'unknown_command', message: 'Unknown command.' } };
      }
      return answer(message);
    };
    client.start();
    await flush();
    expect(registrations(websocket)).toHaveLength(1);

    missing = true;
    await jest.advanceTimersByTimeAsync(60_000);
    await flush();
    expect(client.integrationMissing).toBe(true);

    missing = false;
    await jest.advanceTimersByTimeAsync(60_000);
    await flush();

    expect(registrations(websocket)).toHaveLength(2);
    expect(client.integrationMissing).toBe(false);
    client.stop();
  });
});

describe('DesktopCompanionClient rejected layouts', () => {
  const flush = async () => {
    for (let i = 0; i < 30; i += 1) await Promise.resolve();
  };
  const snapshots = (websocket) =>
    websocket.requests.filter((request) => request.type.endsWith('/put_config_snapshot'));

  function createRefusingClient(document) {
    const websocket = new FakeWebSocket();
    const answer = websocket.request.bind(websocket);
    websocket.request = async (message) => {
      if (message.type === 'ha_desktop_widget/put_config_snapshot') {
        websocket.requests.push(message);
        return { success: false, error: { code: 'invalid_format', message: 'Layout too large' } };
      }
      return answer(message);
    };
    const { client } = createClient({ websocket });
    client.getConfigDocument = async () => document.current;
    return { client, websocket };
  }

  // Every layout upload fails the way `failure` says, until `recover()` is called.
  function createFailingClient(document, failure) {
    const websocket = new FakeWebSocket();
    const answer = websocket.request.bind(websocket);
    let failing = true;
    websocket.request = async (message) => {
      if (message.type === 'ha_desktop_widget/put_config_snapshot' && failing) {
        websocket.requests.push(message);
        return failure();
      }
      return answer(message);
    };
    const { client } = createClient({ websocket });
    client.getConfigDocument = async () => document.current;
    return {
      client,
      websocket,
      recover: () => {
        failing = false;
      },
    };
  }

  afterEach(() => {
    jest.clearAllMocks();
    jest.useRealTimers();
  });

  test.each([
    [
      'times out',
      () => Promise.reject(Object.assign(new Error('request timeout'), { code: 'timeout' })),
    ],
  ])(
    'an unchanged layout is uploaded again after the wait when the upload %s',
    async (_name, failure) => {
      jest.useFakeTimers();
      const document = { current: { pages: ['a'] } };
      const { client, websocket, recover } = createFailingClient(document, failure);
      client.start();
      await flush();
      expect(snapshots(websocket)).toHaveLength(1);

      await jest.advanceTimersByTimeAsync(60_000); // the heartbeat, inside the first wait
      await flush();
      expect(snapshots(websocket)).toHaveLength(1);

      recover();
      await jest.advanceTimersByTimeAsync(60_000);
      await flush();
      expect(snapshots(websocket)).toHaveLength(2);
      expect(client.lastConfigSnapshot).toBe(JSON.stringify(document.current));

      await jest.advanceTimersByTimeAsync(10 * 60_000);
      await flush();
      expect(snapshots(websocket)).toHaveLength(2);
      client.stop();
    }
  );

  test('a layout Home Assistant called invalid stays refused after a failure of another kind', async () => {
    jest.useFakeTimers();
    const document = { current: { pages: ['a'] } };
    const answers = [
      () => ({ success: false, error: { code: 'invalid_format', message: 'Layout too large' } }),
      () => Promise.reject(Object.assign(new Error('request timeout'), { code: 'timeout' })),
    ];
    const { client, websocket } = createFailingClient(document, () => {
      const answer = answers.length > 1 ? answers.shift() : answers[0];
      return answer();
    });
    client.start();
    await flush();
    expect(snapshots(websocket)).toHaveLength(1);

    await jest.advanceTimersByTimeAsync(30 * 60_000);
    await flush();

    expect(snapshots(websocket)).toHaveLength(1);
    client.stop();
  });

  test('a refused layout is not uploaded again at every heartbeat', async () => {
    jest.useFakeTimers();
    const document = { current: { pages: ['a'] } };
    const { client, websocket } = createRefusingClient(document);
    client.start();
    await flush();
    expect(snapshots(websocket)).toHaveLength(1);

    await jest.advanceTimersByTimeAsync(10 * 60_000);
    await flush();

    expect(snapshots(websocket)).toHaveLength(1);
    expect(
      mockLogger.warn.mock.calls.filter(([text]) => String(text).includes('not accepted'))
    ).toHaveLength(1);
    client.stop();
  });

  test('a changed layout is tried again once the wait after the refusal is over', async () => {
    jest.useFakeTimers();
    const document = { current: { pages: ['a'] } };
    const { client, websocket } = createRefusingClient(document);
    client.start();
    await flush();
    expect(snapshots(websocket)).toHaveLength(1);

    document.current = { pages: ['a', 'b'] };
    await jest.advanceTimersByTimeAsync(60_000); // the heartbeat, inside the first wait
    await flush();
    expect(snapshots(websocket)).toHaveLength(1);

    await jest.advanceTimersByTimeAsync(60_000);
    await flush();
    expect(snapshots(websocket)).toHaveLength(2);
    client.stop();
  });

  test('a new session sends the layout again, since the integration may have changed', async () => {
    jest.useFakeTimers();
    const document = { current: { pages: ['a'] } };
    const { client, websocket } = createRefusingClient(document);
    client.start();
    await flush();
    expect(snapshots(websocket)).toHaveLength(1);

    websocket.emit('message', { type: 'auth_ok' });
    await flush();

    expect(snapshots(websocket)).toHaveLength(2);
    client.stop();
  });
});

// Home Assistant sends nothing when it ends a companion session on its side (the integration is
// reloaded, the desktop is removed from its device page, another copy of the app takes the
// session). Every report from the desktop is then refused, and that is how the app finds out.
describe('DesktopCompanionClient lost sessions', () => {
  const flush = async () => {
    for (let i = 0; i < 40; i += 1) await Promise.resolve();
  };
  const ofType = (websocket, suffix) =>
    websocket.requests.filter((request) => request.type.endsWith(suffix));
  const noSession = {
    success: false,
    error: {
      code: 'desktop_unavailable',
      message: 'Desktop has no active session on this connection',
    },
  };
  const notLoaded = {
    success: false,
    error: {
      code: 'integration_not_loaded',
      message: 'HA Desktop Widget is not configured in Home Assistant',
    },
  };

  // A fake socket that answers the request types in `refusals` with the given answer (only the
  // next one, for an answer marked `once`).
  function createClientRefusing() {
    const websocket = new FakeWebSocket();
    const answer = websocket.request.bind(websocket);
    const refusals = new Map();
    websocket.request = async (message) => {
      const suffix = message.type.split('/').pop();
      if (refusals.has(suffix)) {
        websocket.requests.push(message);
        const { once, ...refusal } = refusals.get(suffix);
        if (once) refusals.delete(suffix);
        return refusal;
      }
      return answer(message);
    };
    const { client, executeCommand } = createClient({ websocket });
    return { client, websocket, refusals, executeCommand };
  }

  afterEach(() => {
    jest.clearAllMocks();
    jest.useRealTimers();
  });

  test('a refused command subscription is tried again instead of counting as set up', async () => {
    jest.useFakeTimers();
    const { client, websocket } = createClientRefusing();
    websocket.subscribeOutcome = { success: false, error: noSession.error };
    client.start();
    await flush();

    expect(ofType(websocket, '/subscribe_commands')).toHaveLength(1);
    expect(ofType(websocket, '/report_state')).toHaveLength(0);
    expect(mockLogger.info).not.toHaveBeenCalledWith(
      'Registered this desktop with HA Desktop Widget Companion'
    );
    expect(mockLogger.warn).toHaveBeenCalledWith(
      'HA Desktop Widget Companion session failed:',
      'Desktop has no active session on this connection'
    );

    websocket.subscribeOutcome = null;
    await jest.advanceTimersByTimeAsync(15_000);
    await flush();

    expect(ofType(websocket, '/register_device')).toHaveLength(2);
    expect(ofType(websocket, '/subscribe_commands')).toHaveLength(2);
    expect(ofType(websocket, '/report_state')).toHaveLength(1);
    expect(mockLogger.info).toHaveBeenCalledWith(
      'Registered this desktop with HA Desktop Widget Companion'
    );
    client.stop();
  });

  test('a subscribe request that fails on the socket is tried again', async () => {
    jest.useFakeTimers();
    const { client, websocket } = createClientRefusing();
    websocket.subscribeOutcome = {
      success: false,
      error: Object.assign(new Error('WebSocket request timeout'), { code: 'timeout' }),
    };
    client.start();
    await flush();
    websocket.subscribeOutcome = null;
    await jest.advanceTimersByTimeAsync(15_000);
    await flush();

    expect(ofType(websocket, '/subscribe_commands')).toHaveLength(2);
    expect(ofType(websocket, '/report_state')).toHaveLength(1);
    client.stop();
  });

  test('registers and subscribes again as soon as a heartbeat report is refused', async () => {
    jest.useFakeTimers();
    const { client, websocket, refusals } = createClientRefusing();
    client.start();
    await flush();
    const firstUnsubscribe = websocket.unsubscribe;
    expect(ofType(websocket, '/subscribe_commands')).toHaveLength(1);

    // The integration was reloaded: the new one has no session for this desktop.
    refusals.set('report_state', { ...noSession, once: true });
    jest.setSystemTime(Date.now() + 20 * 60_000);
    await jest.advanceTimersByTimeAsync(60_000);
    await flush();

    expect(firstUnsubscribe).toHaveBeenCalled();
    expect(ofType(websocket, '/register_device')).toHaveLength(2);
    expect(ofType(websocket, '/subscribe_commands')).toHaveLength(2);
    expect(mockLogger.info).toHaveBeenCalledWith(
      "Home Assistant ended this desktop's companion session; registering again:",
      'Desktop has no active session on this connection'
    );
    expect(mockLogger.warn).not.toHaveBeenCalled();

    // Commands reach the desktop again.
    await websocket.commandHandler({
      command_id: 'after-reload',
      action: 'show',
      protocol_version: PROTOCOL_VERSION,
      expires_at: new Date(Date.now() + 60_000).toISOString(),
      payload: {},
    });
    expect(ofType(websocket, '/ack_command')).toEqual([
      expect.objectContaining({ command_id: 'after-reload', status: 'completed' }),
    ]);
    client.stop();
  });

  test('waits through a reload that is still going on', async () => {
    jest.useFakeTimers();
    const { client, websocket, refusals } = createClientRefusing();
    client.start();
    await flush();

    refusals.set('report_state', notLoaded);
    refusals.set('get_info', notLoaded);
    jest.setSystemTime(Date.now() + 20 * 60_000);
    await jest.advanceTimersByTimeAsync(60_000);
    await flush();
    expect(ofType(websocket, '/get_info')).toHaveLength(2);
    expect(ofType(websocket, '/register_device')).toHaveLength(1);

    refusals.clear();
    await jest.advanceTimersByTimeAsync(15_000);
    await flush();

    expect(ofType(websocket, '/register_device')).toHaveLength(2);
    expect(ofType(websocket, '/subscribe_commands')).toHaveLength(2);
    client.stop();
  });

  test('registers again when Home Assistant refuses a layout or an acknowledgement for that reason', async () => {
    jest.useFakeTimers();
    const { client, websocket, refusals } = createClientRefusing();
    client.getConfigDocument = async () => ({ pages: ['a'] });
    refusals.set('put_config_snapshot', { ...noSession, once: true });
    client.start();
    await flush();
    // Not a refusal of the layout: the new session sends it.
    expect(ofType(websocket, '/put_config_snapshot')).toHaveLength(2);
    expect(ofType(websocket, '/register_device')).toHaveLength(2);

    jest.setSystemTime(Date.now() + 20 * 60_000);
    refusals.set('ack_command', { ...noSession, once: true });
    await websocket.commandHandler({
      command_id: 'refused-ack',
      action: 'hide',
      protocol_version: PROTOCOL_VERSION,
      expires_at: new Date(Date.now() + 60_000).toISOString(),
      payload: {},
    });
    await flush();

    expect(ofType(websocket, '/register_device')).toHaveLength(3);
    client.stop();
  });

  test('a session lost again soon after it started waits longer each time, then half an hour', async () => {
    jest.useFakeTimers();
    const { client, websocket, refusals } = createClientRefusing();
    client.start();
    await flush();
    refusals.set('report_state', noSession);
    const registered = () => ofType(websocket, '/register_device').length;

    // Each new session is refused at its first report.
    await jest.advanceTimersByTimeAsync(60_000);
    await flush();
    expect(registered()).toBe(2); // the first loss: at once

    await jest.advanceTimersByTimeAsync(14_999);
    expect(registered()).toBe(2);
    await jest.advanceTimersByTimeAsync(1);
    await flush();
    expect(registered()).toBe(3); // 15 s

    await jest.advanceTimersByTimeAsync(60_000);
    await flush();
    expect(registered()).toBe(4); // 1 min

    await jest.advanceTimersByTimeAsync(29 * 60_000);
    await flush();
    expect(registered()).toBe(4);
    await jest.advanceTimersByTimeAsync(60_000);
    await flush();
    expect(registered()).toBe(5); // 30 min
    expect(
      mockLogger.warn.mock.calls.filter(([text]) => String(text).includes('same desktop ID'))
    ).toHaveLength(1);

    await jest.advanceTimersByTimeAsync(30 * 60_000);
    await flush();
    expect(registered()).toBe(6);
    expect(
      mockLogger.warn.mock.calls.filter(([text]) => String(text).includes('same desktop ID'))
    ).toHaveLength(1);
    client.stop();
  });

  test('a session that lasted starts the count over', async () => {
    jest.useFakeTimers();
    const { client, websocket, refusals } = createClientRefusing();
    client.start();
    await flush();
    const registered = () => ofType(websocket, '/register_device').length;

    for (let loss = 1; loss <= 3; loss += 1) {
      jest.setSystemTime(Date.now() + 20 * 60_000);
      refusals.set('report_state', { ...noSession, once: true });
      await jest.advanceTimersByTimeAsync(60_000);
      await flush();
      expect(registered()).toBe(loss + 1);
    }
    client.stop();
  });

  test('a new connection starts the count over', async () => {
    jest.useFakeTimers();
    const { client, websocket, refusals } = createClientRefusing();
    client.start();
    await flush();
    refusals.set('report_state', noSession);
    await jest.advanceTimersByTimeAsync(60_000);
    await flush();
    expect(client.quickSessionLosses).toBe(2);

    refusals.clear();
    websocket.emit('message', { type: 'auth_ok' });
    await flush();
    expect(client.quickSessionLosses).toBe(0);
    client.stop();
  });
});

describe('reports while no companion session is set up', () => {
  afterEach(() => {
    jest.clearAllMocks();
    jest.useRealTimers();
  });

  test('do not count as lost sessions or put off the pending retry', async () => {
    jest.useFakeTimers();
    let integrationLoaded = true;
    let registered = false;
    const sent = [];
    const refuse = (code) => Promise.resolve({ success: false, error: { code, message: code } });
    const websocket = {
      on() {},
      removeListener() {},
      isConnected: () => true,
      request(payload) {
        sent.push(payload.type);
        if (!integrationLoaded) return refuse('integration_not_loaded');
        if (payload.type.endsWith('get_info')) {
          return Promise.resolve({ success: true, result: { protocol_version: PROTOCOL_VERSION } });
        }
        if (payload.type.endsWith('register_device')) registered = true;
        return registered
          ? Promise.resolve({ success: true, result: {} })
          : refuse('desktop_unavailable');
      },
      subscribeMessage(_payload, _onEvent, { onResult }) {
        Promise.resolve().then(() =>
          onResult(
            integrationLoaded
              ? { success: true }
              : { success: false, error: { code: 'integration_not_loaded', message: 'x' } }
          )
        );
        return () => {};
      },
    };
    const client = new DesktopCompanionClient({
      websocket,
      logger: mockLogger,
      getRegistration: async () => ({ desktop_id: 'd1' }),
      getState: async () => ({ visible: true }),
      getConfigDocument: () => ({ a: 1 }),
      executeCommand: async () => ({}),
    });
    client.start();
    await jest.advanceTimersByTimeAsync(10);
    expect(client.hasSession()).toBe(true);

    // The integration goes away. The heartbeat finds out, registers again at once, is refused,
    // and waits to try again.
    await jest.advanceTimersByTimeAsync(20 * 60 * 1000);
    integrationLoaded = false;
    registered = false;
    await jest.advanceTimersByTimeAsync(61 * 1000);
    expect(client.hasSession()).toBe(false);
    const lossesAfterHeartbeat = client.quickSessionLosses;

    // The window is shown and hidden, and pages are switched, during that wait.
    sent.length = 0;
    for (let i = 0; i < 6; i += 1) {
      void client.reportState(null, { visible: i % 2 === 0 });
      void client.reportConfigSnapshot();
      await jest.advanceTimersByTimeAsync(500);
    }
    expect(sent.filter((type) => /report_state|put_config_snapshot/.test(type))).toEqual([]);
    expect(client.quickSessionLosses).toBe(lossesAfterHeartbeat);

    // The integration is back: the session returns on the ordinary retries, not 30 minutes on.
    integrationLoaded = true;
    await jest.advanceTimersByTimeAsync(2 * 60 * 1000);
    expect(client.hasSession()).toBe(true);
    client.stop();
  });

  test('reports optional PC presence fields and falls back cleanly if an older integration rejects them', async () => {
    let rejectPresence = false;
    const websocket = new FakeWebSocket();
    const originalRequest = websocket.request.bind(websocket);
    websocket.request = jest.fn(async (message) => {
      if (
        message.type === 'ha_desktop_widget/report_state' &&
        rejectPresence &&
        'screen_locked' in (message.state || {})
      ) {
        websocket.requests.push(message);
        return {
          success: false,
          error: { code: 'invalid_format', message: 'extra keys not allowed @ data[state]' },
        };
      }
      return originalRequest(message);
    });

    const { client } = createClient({
      websocket,
      getState: jest.fn(async () => ({
        visible: true,
        current_page: 'default',
        screen_locked: false,
        user_active: true,
        idle_seconds: 15,
        on_battery: true,
        suspended: false,
      })),
    });

    client.start();
    for (let i = 0; i < 20; i += 1) await Promise.resolve();

    const firstReport = websocket.requests.find((r) => r.type === 'ha_desktop_widget/report_state');
    expect(firstReport.state).toEqual({
      visible: true,
      current_page: 'default',
      screen_locked: false,
      user_active: true,
      idle_seconds: 15,
      on_battery: true,
      suspended: false,
    });

    // Simulate an older Companion integration rejecting extra presence keys.
    rejectPresence = true;
    websocket.requests.length = 0;
    const ok = await client.reportState(null, {
      visible: false,
      current_page: 'default',
      screen_locked: true,
      user_active: false,
      idle_seconds: 400,
    });
    expect(ok).toBe(true);
    const reports = websocket.requests.filter((r) => r.type === 'ha_desktop_widget/report_state');
    expect(reports).toHaveLength(2);
    expect(reports[0].state).toHaveProperty('screen_locked', true);
    expect(reports[1].state).toEqual({ visible: false, current_page: 'default' });

    // Subsequent reports skip presence fields directly for this session.
    websocket.requests.length = 0;
    await client.reportState(null, {
      visible: true,
      current_page: 'default',
      screen_locked: false,
      user_active: true,
    });
    const followUp = websocket.requests.filter((r) => r.type === 'ha_desktop_widget/report_state');
    expect(followUp).toHaveLength(1);
    expect(followUp[0].state).toEqual({ visible: true, current_page: 'default' });
    client.stop();
  });

  test('normalizes extended PC sensor fields and degrades gracefully to basic presence or widget-only on invalid_format', async () => {
    expect(
      normalizeState({
        visible: true,
        battery_level: 78,
        battery_charging: true,
        mic_active: false,
        camera_active: true,
      })
    ).toEqual({
      visible: true,
      battery_level: 78,
      battery_charging: true,
      mic_active: false,
      camera_active: true,
    });

    // Out-of-range or wrong-typed extended values are dropped cleanly.
    expect(
      normalizeState({
        visible: true,
        battery_level: 105,
        battery_charging: 'yes',
        mic_active: 1,
        camera_active: null,
      })
    ).toEqual({ visible: true });
    expect(normalizeState({ battery_level: -1 })).toEqual({});
    expect(normalizeState({ battery_level: 50.5 })).toEqual({});
    expect(normalizeState({ battery_level: '50' })).toEqual({});
    expect(normalizeState({ battery_level: 0, battery_charging: false })).toEqual({
      battery_level: 0,
      battery_charging: false,
    });

    // Stage 1: Integration accepts basic presence, rejects extended battery/media fields.
    const websocket = new FakeWebSocket();
    const originalRequest = websocket.request.bind(websocket);
    let rejectExtended = true;
    let rejectBasic = false;
    websocket.request = jest.fn(async (message) => {
      if (message.type === 'ha_desktop_widget/report_state') {
        const state = message.state || {};
        const hasExtended =
          'battery_level' in state ||
          'battery_charging' in state ||
          'mic_active' in state ||
          'camera_active' in state;
        const hasBasic = 'screen_locked' in state || 'user_active' in state;
        if ((rejectExtended && hasExtended) || (rejectBasic && hasBasic)) {
          websocket.requests.push(message);
          return {
            success: false,
            error: { code: 'invalid_format', message: 'extra keys not allowed @ data[state]' },
          };
        }
      }
      return originalRequest(message);
    });

    const { client } = createClient({
      websocket,
      getState: jest.fn(async () => ({
        visible: true,
        current_page: 'default',
        screen_locked: false,
        user_active: true,
        idle_seconds: 10,
        on_battery: true,
        suspended: false,
        battery_level: 64,
        battery_charging: false,
        mic_active: true,
        camera_active: false,
      })),
    });

    client.start();
    for (let i = 0; i < 20; i += 1) await Promise.resolve();

    const initialReports = websocket.requests.filter(
      (r) => r.type === 'ha_desktop_widget/report_state'
    );
    expect(initialReports).toHaveLength(2);
    expect(initialReports[0].state).toHaveProperty('battery_level', 64);
    expect(initialReports[0].state).toHaveProperty('mic_active', true);
    expect(initialReports[1].state).toEqual({
      visible: true,
      current_page: 'default',
      screen_locked: false,
      user_active: true,
      idle_seconds: 10,
      on_battery: true,
      suspended: false,
    });
    expect(mockLogger.warn).not.toHaveBeenCalled();

    // Subsequent reports send basic presence directly without retrying extended fields.
    websocket.requests.length = 0;
    await client.reportState();
    const secondReports = websocket.requests.filter(
      (r) => r.type === 'ha_desktop_widget/report_state'
    );
    expect(secondReports).toHaveLength(1);
    expect(secondReports[0].state).not.toHaveProperty('battery_level');
    expect(secondReports[0].state).toHaveProperty('screen_locked', false);

    // Stage 2: If basic presence is also rejected (older integration), fall back to widget-only.
    rejectBasic = true;
    websocket.requests.length = 0;
    const ok = await client.reportState();
    expect(ok).toBe(true);
    const thirdReports = websocket.requests.filter(
      (r) => r.type === 'ha_desktop_widget/report_state'
    );
    expect(thirdReports).toHaveLength(2);
    expect(thirdReports[1].state).toEqual({ visible: true, current_page: 'default' });
    expect(mockLogger.warn).not.toHaveBeenCalled();

    // restartSession clears both flags so an upgraded integration is retried.
    rejectExtended = false;
    rejectBasic = false;
    websocket.requests.length = 0;
    client.restartSession();
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
    const afterRestart = websocket.requests.filter(
      (r) => r.type === 'ha_desktop_widget/report_state'
    );
    expect(afterRestart).toHaveLength(1);
    expect(afterRestart[0].state).toMatchObject({
      battery_level: 64,
      battery_charging: false,
      mic_active: true,
      camera_active: false,
    });
    client.stop();
  });

  test('allows and executes show_popup commands via the Companion command queue', async () => {
    expect(ALLOWED_ACTIONS.has('show_popup')).toBe(true);
    const executeCommand = jest.fn(async () => ({ visible: true, current_page: 'default' }));
    const { client, websocket } = createClient({ executeCommand });
    client.start();
    for (let i = 0; i < 20; i += 1) await Promise.resolve();

    const payload = {
      title: 'Front Door',
      message: 'Visitor detected',
      entity_id: 'binary_sensor.front_door_motion',
      camera: 'camera.front_door',
      actions: [{ entity_id: 'lock.front_door', action: 'unlock', label: 'Unlock' }],
      seconds: 45,
    };
    await websocket.commandHandler({
      protocol_version: PROTOCOL_VERSION,
      command_id: 'cmd-popup-1',
      action: 'show_popup',
      payload,
      expires_at: new Date(Date.now() + 30_000).toISOString(),
    });

    expect(executeCommand).toHaveBeenCalledWith({ action: 'show_popup', payload });
    expect(websocket.requests).toContainEqual(
      expect.objectContaining({
        type: 'ha_desktop_widget/ack_command',
        command_id: 'cmd-popup-1',
        status: 'completed',
      })
    );
    client.stop();
  });
});
