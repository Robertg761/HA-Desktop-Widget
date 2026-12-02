/* global process */
const fs = require('fs');
const path = require('path');

const SMOKE_TEST_PROFILE_PREFIX = 'ha-desktop-widget-smoke-';

function isSafeSmokeTestProfilePath(profilePath, tempRoot) {
  if (typeof profilePath !== 'string' || typeof tempRoot !== 'string') return false;
  if (!profilePath.trim() || !tempRoot.trim()) return false;

  const resolvedProfilePath = path.resolve(profilePath);
  const resolvedTempRoot = path.resolve(tempRoot);
  const profileName = path.basename(resolvedProfilePath);
  return (
    path.dirname(resolvedProfilePath) === resolvedTempRoot &&
    profileName.startsWith(SMOKE_TEST_PROFILE_PREFIX) &&
    profileName.length > SMOKE_TEST_PROFILE_PREFIX.length
  );
}

function removeSmokeTestProfile(profilePath, tempRoot, fsModule = fs) {
  if (!isSafeSmokeTestProfilePath(profilePath, tempRoot)) {
    return {
      success: false,
      error: 'Refused to remove a path that is not an exact smoke-test profile directory',
    };
  }

  try {
    fsModule.rmSync(path.resolve(profilePath), {
      recursive: true,
      force: true,
      // Windows refuses to delete files the still-running Chromium process has
      // open, so give EBUSY/EPERM retries a few seconds to let handles close.
      maxRetries: 20,
      retryDelay: 250,
    });
    return { success: true };
  } catch (error) {
    return { success: false, error: error?.message || String(error) };
  }
}

// A launcher that cannot see the app's exit code or output, such as the Windows portable build's
// self-extractor, names a file in this variable and reads the result line from it instead.
const SMOKE_TEST_RESULT_ENV = 'HA_WIDGET_SMOKE_TEST_RESULT';

function writeSmokeTestResult(line, env = process.env, fsModule = fs) {
  const resultPath = env[SMOKE_TEST_RESULT_ENV];
  if (typeof resultPath !== 'string' || !resultPath.trim()) return { success: true };
  try {
    fsModule.writeFileSync(resultPath, `${line}\n`, 'utf8');
    return { success: true };
  } catch (error) {
    return { success: false, error: error?.message || String(error) };
  }
}

module.exports = {
  SMOKE_TEST_PROFILE_PREFIX,
  SMOKE_TEST_RESULT_ENV,
  isSafeSmokeTestProfilePath,
  removeSmokeTestProfile,
  writeSmokeTestResult,
};
