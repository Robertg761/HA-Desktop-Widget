/**
 * Which sync states need a person, not just a status line: a choice to make, a failed
 * run, or a paused encryption change. Used to say so outside Settings.
 */
export function profileSyncNeedsAttention(status) {
  return (
    !!status?.enabled &&
    (!!status.needsResolution ||
      status.lastSyncStatus === 'error' ||
      typeof status.encryptionChangePending === 'boolean' ||
      !!status.rewriteRecoveryRequired)
  );
}
