function createDisplayIdentities(runtime) {
  const {
    process,
    nativeElectronScreen,
    log,
    createDisplayIdentityScreen,
    loadWindowsDisplayIdentities,
    loadMacOSDisplayIdentities,
  } = runtime;
  const loadPlatformDisplayIdentities =
    process.platform === 'darwin' ? loadMacOSDisplayIdentities : loadWindowsDisplayIdentities;
  let displayIdentities = {};
  let displayIdentityRevision = 0;
  let displayIdentityRead = null;
  const electronScreen =
    process.platform === 'win32' || process.platform === 'darwin'
      ? createDisplayIdentityScreen(
          nativeElectronScreen,
          () => displayIdentities,
          ensureDisplayIdentities
        )
      : nativeElectronScreen;

  function invalidateDisplayIdentities() {
    displayIdentityRevision += 1;
    displayIdentities = {};
  }

  async function refreshDisplayIdentities() {
    if (process.platform !== 'win32' && process.platform !== 'darwin') return;
    const revision = ++displayIdentityRevision;
    const read = loadPlatformDisplayIdentities()
      .then((identities) => {
        if (revision === displayIdentityRevision) displayIdentities = identities;
      })
      .catch((error) => {
        log.warn('Could not read persistent monitor identities:', error.message);
      })
      .finally(() => {
        if (displayIdentityRead === read) displayIdentityRead = null;
      });
    displayIdentityRead = read;
    return read;
  }

  async function ensureDisplayIdentities(id) {
    if ((process.platform !== 'win32' && process.platform !== 'darwin') || id === '') return;
    const ready = () => {
      const ids = id
        ? [id]
        : nativeElectronScreen
            .getAllDisplays()
            .filter((display) => display.id >= 0)
            .map((display) => String(display.id));
      return ids.every((key) => displayIdentities[key]);
    };
    // An event may invalidate an in-flight query. Await a fresh inventory rather
    // than downgrading a persistent preference to an ephemeral runtime ID.
    for (let attempt = 0; attempt < 2 && !ready(); attempt += 1) {
      await (displayIdentityRead || refreshDisplayIdentities());
    }
    if (!ready()) throw new Error('Could not load displays. Reopen Settings to try again.');
  }

  return {
    electronScreen,
    invalidateDisplayIdentities,
    refreshDisplayIdentities,
    ensureDisplayIdentities,
  };
}

module.exports = { createDisplayIdentities };
