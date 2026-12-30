/** Late-bound controller callbacks. Only event handlers use these, after the entry module binds them. */
export let switchQuickAccessPage,
  exitReorganizeMode,
  renderQuickControls,
  convertDynamicPageToManual,
  showEditPageSourceModal,
  showAddPageModal,
  refreshVisibleEntityCache,
  renderPrimaryCards,
  renderActiveTab,
  addRemoveButtons,
  updateEntityInUI,
  resyncDesktopPinFromState,
  populateQuickControlsList,
  openEntityControls;

export function bindCallbacks(handlers) {
  ({
    switchQuickAccessPage,
    exitReorganizeMode,
    renderQuickControls,
    convertDynamicPageToManual,
    showEditPageSourceModal,
    showAddPageModal,
    refreshVisibleEntityCache,
    renderPrimaryCards,
    renderActiveTab,
    addRemoveButtons,
    updateEntityInUI,
    resyncDesktopPinFromState,
    populateQuickControlsList,
    openEntityControls,
  } = handlers);
}
