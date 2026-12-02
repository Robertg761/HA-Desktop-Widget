/**
 * @jest-environment node
 *
 * The profile sync paths that exist to keep this computer, its remembered passphrase and the sync
 * file consistent when something fails part-way: a passphrase change (rekey) whose local save
 * fails after the file was already rewritten, the completion marker of a rewrite, and the
 * first-enable choices (cancel, upload this computer's settings) with and without a failing save.
 * Each runs the real engine on simulated computers (tests/helpers/profile-sync-devices.js).
 */

const fs = require('fs');
const { createProfileSyncHarness, profileSyncCore } = require('../helpers/profile-sync-devices.js');

const harness = createProfileSyncHarness();
const { syncFilePath, readSyncFile, createDevice } = harness;

const OLD_PASSPHRASE = 'correct horse battery';
const NEW_PASSPHRASE = 'staple orbit lantern';

beforeEach(() => harness.setup());
afterEach(() => harness.teardown());

const readRaw = () => fs.readFileSync(syncFilePath(), 'utf8');
const unlocks = async (passphrase) => {
  try {
    await profileSyncCore.decodeEnvelopeSections(readSyncFile(), passphrase);
    return true;
  } catch {
    return false;
  }
};

/** Fails this device's next config save only, as a disk that filled up for a moment. */
const failNextConfigSave = (device, message = 'disk full') =>
  device.interceptNextConfigWrite(() => {
    throw new Error(message);
  });

/** A desktop whose sync file is encrypted with OLD_PASSPHRASE, which it remembers. */
async function encryptedDesktop() {
  const desktop = createDevice('desktop', { syncing: false });
  const enabled = await desktop.saveSettings({
    profileSync: { enabled: true, encryptionEnabled: true },
    passphrase: OLD_PASSPHRASE,
    remember: true,
  });
  expect(enabled.passphrase.success).toBe(true);
  return desktop;
}

describe('changing the sync passphrase (rekey)', () => {
  test('rewrites the file for the new passphrase and remembers it', async () => {
    const desktop = await encryptedDesktop();

    const result = await desktop.saveSettings({
      profileSync: { encryptionEnabled: true },
      passphrase: NEW_PASSPHRASE,
      remember: true,
    });

    expect(result.passphrase.success).toBe(true);
    expect(await unlocks(NEW_PASSPHRASE)).toBe(true);
    expect(await unlocks(OLD_PASSPHRASE)).toBe(false);
    expect(desktop.config.profileSync).toMatchObject({
      encryptionEnabled: true,
      rememberPassphrase: true,
      passphraseTransition: null,
      remoteRewritePending: false,
    });
    expect(desktop.status().lastSyncStatus).toBe('success');

    // After a restart it still reads the file, so the new passphrase was what it saved.
    desktop.restart();
    desktop.edit((config) => {
      config.opacity = 0.5;
    });
    await expect(desktop.sync()).resolves.toMatchObject({ ok: true });
    const laptop = createDevice('laptop', { syncing: false });
    const joined = await laptop.saveSettings({
      profileSync: { enabled: true, encryptionEnabled: true },
      passphrase: NEW_PASSPHRASE,
    });
    expect(joined.passphrase.success).toBe(true);
  });

  test('a save that fails after the file was rewritten keeps the way back to the new key', async () => {
    const desktop = await encryptedDesktop();
    const before = JSON.parse(JSON.stringify(desktop.config.profileSync));
    desktop.afterSyncFileCommit(() => failNextConfigSave(desktop));

    const result = await desktop.saveSettings({
      profileSync: { encryptionEnabled: true },
      passphrase: NEW_PASSPHRASE,
      remember: true,
    });

    // The file is already in the new key: other computers need the new passphrase now.
    expect(await unlocks(NEW_PASSPHRASE)).toBe(true);
    expect(result.passphrase.success).toBe(false);
    expect(result.passphrase.error).toContain(
      'The remote rewrite committed, but local key promotion could not be saved: disk full'
    );
    // Nothing was promoted: the old passphrase is still the remembered one, and the staged
    // rewrite (which holds the new key) is kept for recovery instead of being dropped.
    expect(desktop.config.profileSync).toMatchObject({
      rememberPassphrase: before.rememberPassphrase,
      storedPassphrase: before.storedPassphrase,
      lastSuccessfulSyncAt: before.lastSuccessfulSyncAt,
      remoteRewritePending: true,
    });
    expect(desktop.config.profileSync.passphraseTransition).toBeTruthy();
    expect(desktop.writtenConfig().profileSync.passphraseTransition).toBeTruthy();
    expect(desktop.status().lastSyncStatus).toBe('error');

    // Once the disk takes writes again, Sync now finishes the change from what was staged.
    desktop.fs = fs;
    await desktop.sync('auto', 'manual');
    expect(desktop.config.profileSync).toMatchObject({
      passphraseTransition: null,
      remoteRewritePending: false,
    });
    expect(desktop.status().lastSyncStatus).toBe('success');
    desktop.restart();
    desktop.edit((config) => {
      config.opacity = 0.45;
    });
    await expect(desktop.sync()).resolves.toMatchObject({ ok: true });
    expect(await unlocks(NEW_PASSPHRASE)).toBe(true);
  });
});

describe('the marker that a rewrite finished', () => {
  test('stays set when it cannot be saved, so the rewrite is retried', async () => {
    const desktop = createDevice('desktop');
    await desktop.sync();
    // Left over from a change of encryption mode whose file rewrite is still owed. The file is
    // already in this computer's mode, so Sync now has only the marker left to clear.
    desktop.config.profileSync.remoteRewritePending = true;
    desktop.save();
    await desktop.settle();
    failNextConfigSave(desktop);

    await expect(desktop.sync('auto', 'manual')).rejects.toThrow(
      'Remote profile was rewritten, but the local completion marker could not be saved: disk full'
    );
    expect(desktop.config.profileSync.remoteRewritePending).toBe(true);
    expect(desktop.status().lastSyncStatus).toBe('error');

    await expect(desktop.sync('auto', 'manual')).resolves.toMatchObject({ ok: true });
    expect(desktop.config.profileSync.remoteRewritePending).toBe(false);
    expect(desktop.writtenConfig().profileSync.remoteRewritePending).toBe(false);
  });
});

/** A laptop joining a desktop's file with a different opacity, at the first-enable prompt. */
async function laptopAtFirstEnablePrompt() {
  const desktop = createDevice('desktop', { syncing: false });
  desktop.config.opacity = 0.6;
  await desktop.saveSettings({ profileSync: { enabled: true } });
  const laptop = createDevice('laptop', { syncing: false });
  laptop.config.opacity = 0.8;
  await laptop.saveSettings({ profileSync: { enabled: true } });
  expect(laptop.status().needsResolution).toBe(true);
  return { desktop, laptop };
}

describe('first-enable choices', () => {
  test('cancel turns sync off and leaves the file alone', async () => {
    const { laptop } = await laptopAtFirstEnablePrompt();
    const before = readRaw();

    const result = await laptop.invoke('resolve-profile-sync-first-enable', 'cancel');

    expect(result.success).toBe(true);
    expect(readRaw()).toBe(before);
    expect(laptop.config.opacity).toBe(0.8);
    expect(laptop.config.profileSync).toMatchObject({
      enabled: false,
      firstEnableResolutionPending: false,
      remoteRewritePending: false,
    });
    expect(laptop.writtenConfig().profileSync.enabled).toBe(false);
    expect(laptop.status().needsResolution).toBe(false);
    expect(laptop.intervalRunning()).toBe(false);
  });

  test('a cancel that cannot be saved keeps the prompt and sync as they were', async () => {
    const { laptop } = await laptopAtFirstEnablePrompt();
    const written = laptop.writtenConfig().profileSync;
    failNextConfigSave(laptop);

    const result = await laptop.invoke('resolve-profile-sync-first-enable', 'cancel');

    expect(result.success).toBe(false);
    expect(result.error).toBe('Failed to save profile sync cancellation: disk full');
    expect(laptop.config.profileSync).toMatchObject({
      enabled: true,
      firstEnableResolutionPending: written.firstEnableResolutionPending,
    });
    expect(laptop.status().needsResolution).toBe(true);
    expect(laptop.writtenConfig().profileSync.enabled).toBe(true);

    // The prompt still works: choosing again once the disk recovers goes through.
    await expect(
      laptop.invoke('resolve-profile-sync-first-enable', 'use_remote')
    ).resolves.toMatchObject({ success: true });
    expect(laptop.config.opacity).toBe(0.6);
  });

  test("upload_local puts this computer's settings in the file for the others", async () => {
    const { desktop, laptop } = await laptopAtFirstEnablePrompt();

    const result = await laptop.invoke('resolve-profile-sync-first-enable', 'upload_local');

    expect(result.success).toBe(true);
    expect(laptop.status().needsResolution).toBe(false);
    expect(laptop.config.profileSync.firstEnableResolutionPending).toBe(false);
    expect(laptop.writtenConfig().profileSync.firstEnableResolutionPending).toBe(false);
    expect(laptop.intervalRunning()).toBe(true);
    expect(readSyncFile().payload.sections.visualPersonalization.data.opacity).toBe(0.8);

    await desktop.sync();
    expect(desktop.config.opacity).toBe(0.8);
  });

  test('an upload_local whose save fails keeps the gate, and the next start finds no conflict', async () => {
    const { desktop, laptop } = await laptopAtFirstEnablePrompt();
    laptop.afterSyncFileCommit(() => failNextConfigSave(laptop));

    const result = await laptop.invoke('resolve-profile-sync-first-enable', 'upload_local');

    expect(result.success).toBe(false);
    expect(result.error).toBe('Failed to save profile sync state: disk full');
    // The upload itself landed, but the gate is still saved, so a restart cannot start syncing
    // as if the prompt had been answered without first comparing again.
    expect(readSyncFile().payload.sections.visualPersonalization.data.opacity).toBe(0.8);
    expect(laptop.writtenConfig().profileSync.firstEnableResolutionPending).toBe(true);

    laptop.fs = fs;
    laptop.restart();
    const again = await laptop.firstEnable();

    // The file now holds this computer's settings, so there is nothing left to ask.
    expect(again).toMatchObject({ ok: true, needsResolution: false });
    expect(laptop.config.profileSync.firstEnableResolutionPending).toBe(false);
    expect(laptop.status()).toMatchObject({ needsResolution: false, conflictSections: [] });
    await desktop.sync();
    expect(desktop.config.opacity).toBe(0.8);
  });
});

describe('a sync whose save fails after it pushed', () => {
  test('reports the failure, and the next sync finds both sides agree', async () => {
    const { desktop, laptop } = await harness.createSyncedPair();
    desktop.edit((config) => {
      config.opacity = 0.6;
    });
    desktop.afterSyncFileCommit(() => failNextConfigSave(desktop));

    await expect(desktop.sync('auto', 'manual')).rejects.toThrow('disk full');

    // The push landed, but this computer did not save that the two now agree.
    expect(readSyncFile().payload.sections.visualPersonalization.data.opacity).toBe(0.6);
    expect(desktop.status().lastSyncStatus).toBe('error');

    desktop.fs = fs;
    // Its copy and the file's are the same, so the next run is no conflict and pushes nothing.
    await expect(desktop.sync('auto', 'manual')).resolves.toMatchObject({
      ok: true,
      pushed: [],
      pulled: [],
    });
    expect(desktop.status()).toMatchObject({ lastSyncStatus: 'success', conflictSections: [] });
    await laptop.sync();
    expect(laptop.config.opacity).toBe(0.6);
  });
});
