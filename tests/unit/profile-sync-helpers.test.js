/** @jest-environment node */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { createProfileSyncBackups } = require('../../src/profile-sync/backups.cjs');
const { createProfileSyncConflicts } = require('../../src/profile-sync/conflicts.cjs');
const { createProfileSyncSecrets } = require('../../src/profile-sync/secrets.cjs');

test('remote backups restore section data without remote metadata', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ha-backups-'));
  try {
    const applyLocalProfileSections = jest.fn();
    const backups = createProfileSyncBackups({
      fs,
      app: { getPath: () => dir },
      Date,
      applyLocalProfileSections,
      isPlainObject: (value) => !!value && typeof value === 'object' && !Array.isArray(value),
      mainT: (key) => key,
    });
    const data = { opacity: 0.8 };
    await backups.backupRemoteSectionsBeforePush({
      visualPersonalization: { data, updatedAt: '2025-01-01' },
    });
    const [entry] = await backups.listProfileSyncBackups();
    expect(entry).toMatchObject({
      kind: 'remote',
      reason: 'push',
      sections: ['visualPersonalization'],
    });
    await backups.restoreProfileSyncBackup(entry.id);
    expect(applyLocalProfileSections).toHaveBeenCalledWith(
      { visualPersonalization: data },
      { clearNullUiKeys: true },
      'restore'
    );
    await expect(backups.restoreProfileSyncBackup('../' + entry.id)).rejects.toThrow(
      'no longer available'
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('conflict copies are reported without approving them as sync destinations', async () => {
  const dir = path.resolve('chosen');
  const conflicts = createProfileSyncConflicts({
    fs: {
      promises: {
        readdir: async () => ['sync.json', 'sync 2.json', 'sync-DESK.json', 'other 2.json'],
      },
    },
    PROFILE_SYNC_DEFAULT_FILE_NAME: 'sync.json',
    app: { getPath: () => path.resolve('default') },
  });
  const file = path.join(dir, 'sync.json');
  expect(conflicts.isApprovedProfileSyncFilePath(file)).toBe(false);
  conflicts.approveCopyDestinationFolder(dir);
  expect(await conflicts.findSyncFolderConflictCopies(file)).toEqual([
    'sync 2.json',
    'sync-DESK.json',
  ]);
  expect(conflicts.isApprovedProfileSyncFilePath(file)).toBe(true);
  expect(conflicts.isApprovedProfileSyncFilePath(path.join(dir, 'sync 2.json'))).toBe(false);
  expect(conflicts.isApprovedProfileSyncFilePath(path.join(dir, 'nested', 'sync.json'))).toBe(
    false
  );
});

test('transition secrets preserve empty values and read older unmarked records', () => {
  const secrets = createProfileSyncSecrets({
    process,
    isSecureProfileSyncStorageAvailable: () => true,
    safeStorage: {
      encryptString: (value) => Buffer.from(value),
      decryptString: (value) => value.toString(),
    },
  });
  const sealed = secrets.sealProfileSyncTransitionSecret('');
  expect(sealed).not.toBe('');
  expect(secrets.unsealProfileSyncTransitionSecret(sealed)).toBe('');
  expect(secrets.unsealProfileSyncTransitionSecret(Buffer.from('legacy').toString('base64'))).toBe(
    'legacy'
  );
});
