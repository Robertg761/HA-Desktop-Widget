/** Late-bound controller callbacks. Only event handlers use these, after the entry module binds them. */
export let renderPrimaryCardsEntityList,
  renderCustomEntityIconsList,
  updateProfileSyncStatusUi,
  reopenSettingsWithConfig,
  relocalizeOpenSettings;

export function bindCallbacks(handlers) {
  ({
    renderPrimaryCardsEntityList,
    renderCustomEntityIconsList,
    updateProfileSyncStatusUi,
    reopenSettingsWithConfig,
    relocalizeOpenSettings,
  } = handlers);
}
