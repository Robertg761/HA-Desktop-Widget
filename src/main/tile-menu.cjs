/** Build native entity menus and dispatch actions back to the requesting tile. */
const { Menu } = require('electron');
const log = require('electron-log');
const { normalizeEntityId } = require('../desktop-pin-bounds.js');
const { buildEntityHomeAssistantMenuItems } = require('../ha-deep-links.cjs');
const { supportsEntityHotkey } = require('../entity-hotkeys.cjs');

function registerTileMenu(runtime) {
  const {
    LIVE_TRAY_VALUES_ENABLED,
    routeExternalHttpLink,
    runSerializedConfigMutation,
    windowAutoHide,
    latestEntityStates,
    mainT,
    ipcRoutes,
    resolveDesktopPinSupportDecision,
    pinEntityToDesktopInternal,
    unpinEntityFromDesktopInternal,
    setTrayEntityInternal,
    getActiveHomeAssistantUrl,
    desktopStripMenuItems,
  } = runtime;

  // The hotkey items of a tile's menu: Add or Edit only where a hotkey has an action to run, and
  // Remove wherever one is set, which also clears one an earlier version let a sensor or a camera
  // save. `requestHotkey(remove)` hands the request to the renderer.
  function entityTileHotkeyMenuItems(entityId, hasHotkey, requestHotkey) {
    const items = [];
    if (supportsEntityHotkey(entityId)) {
      items.push({
        label: hasHotkey ? mainT('Edit Hotkey') : mainT('Add Hotkey'),
        click: () => requestHotkey(false),
      });
    }
    if (hasHotkey) {
      items.push({ label: mainT('Remove Hotkey'), click: () => requestHotkey(true) });
    }
    return items;
  }

  // The first items of a tile's menu: its settings (name, icon, size, colour) and Reorganize mode,
  // which a right-click is where people look for them. Reorganize mode and the pins' edit mode go
  // together, so `reorganizing` offers the way out instead. `requestTileAction(action)` hands the
  // request to the renderer.
  function entityTileEditMenuItems(reorganizing, requestTileAction) {
    return [
      {
        label: mainT('Edit Tile Settings...'),
        click: () => requestTileAction('edit-settings'),
      },
      reorganizing
        ? {
            label: mainT('Finish Reorganizing'),
            click: () => requestTileAction('finish-reorganize'),
          }
        : { label: mainT('Reorganize Quick Access'), click: () => requestTileAction('reorganize') },
    ];
  }

  // Move to Page, listing the pages the renderer offers (every page of the person's own but the one
  // the tile is on). Only pages the config has are listed, by the names the renderer shows; an `&`
  // in a name is doubled so the menu shows it rather than reading it as a mnemonic.
  const MAX_TILE_MOVE_PAGES = 100;

  function entityTileMoveMenuItems(movePages, knownPageIds, requestMove) {
    if (!Array.isArray(movePages)) return [];
    const seen = new Set();
    const pages = movePages
      .filter(
        (page) =>
          typeof page?.id === 'string' &&
          typeof page?.name === 'string' &&
          page.name.trim() &&
          knownPageIds.has(page.id) &&
          !seen.has(page.id) &&
          seen.add(page.id)
      )
      .slice(0, MAX_TILE_MOVE_PAGES);
    if (!pages.length) return [];
    return [
      {
        label: mainT('Move to Page'),
        submenu: pages.map((page) => ({
          label: page.name.trim().slice(0, 80).replace(/&/g, '&&'),
          click: () => requestMove(page.id),
        })),
      },
    ];
  }

  ipcRoutes.handle(
    'show-entity-tile-menu',
    (sender, entityId, supportInfo = null, pages = null) => {
      const normalizedEntityId = normalizeEntityId(entityId);
      if (!normalizedEntityId) {
        return { success: false, error: 'Invalid entity ID' };
      }

      const senderWindow = sender.window;

      const isPinned = !!runtime.config?.desktopPins?.[normalizedEntityId];
      const isInTray = !!runtime.config?.trayEntities?.[normalizedEntityId];
      const supportProfile = resolveDesktopPinSupportDecision(normalizedEntityId, supportInfo);
      const canPinToDesktop = supportProfile.supported;
      const existingHotkeyConfig = runtime.config?.globalHotkeys?.hotkeys?.[normalizedEntityId];
      const existingHotkey =
        typeof existingHotkeyConfig === 'object' && existingHotkeyConfig?.hotkey
          ? existingHotkeyConfig.hotkey
          : existingHotkeyConfig;
      const hasHotkey = typeof existingHotkey === 'string' && existingHotkey.trim().length > 0;
      const hotkeyItems = entityTileHotkeyMenuItems(normalizedEntityId, hasHotkey, (remove) => {
        senderWindow.focus();
        senderWindow.webContents.send('entity-tile-hotkey-requested', {
          entityId: normalizedEntityId,
          remove,
        });
      });
      const editItems = entityTileEditMenuItems(runtime.desktopPinEditMode, (action) => {
        senderWindow.focus();
        senderWindow.webContents.send('entity-tile-action-requested', {
          entityId: normalizedEntityId,
          action,
        });
      });
      const moveItems = entityTileMoveMenuItems(
        pages,
        new Set(
          (Array.isArray(runtime.config?.customTabs) ? runtime.config.customTabs : []).map(
            (tab) => tab?.id
          )
        ),
        (pageId) => {
          senderWindow.focus();
          senderWindow.webContents.send('entity-tile-action-requested', {
            entityId: normalizedEntityId,
            action: 'move-to-page',
            pageId,
          });
        }
      );
      const rightNowItems =
        supportInfo?.onRightNowPage && !supportInfo?.isAlarm
          ? [
              {
                label: mainT('Hide from Right now'),
                click: () => {
                  senderWindow.focus();
                  senderWindow.webContents.send('entity-tile-action-requested', {
                    entityId: normalizedEntityId,
                    action: 'hide-from-right-now',
                  });
                },
              },
            ]
          : [];
      const activityItems = [
        {
          label: mainT('View activity history'),
          click: () => {
            senderWindow.focus();
            senderWindow.webContents.send('entity-tile-action-requested', {
              entityId: normalizedEntityId,
              action: 'view-activity',
            });
          },
        },
      ];
      const cachedHaEntity = latestEntityStates.get(normalizedEntityId);
      const rawHaEditId =
        cachedHaEntity?.attributes?.id ??
        (typeof supportInfo?.haEditId === 'string' || typeof supportInfo?.haEditId === 'number'
          ? supportInfo.haEditId
          : null);
      const haEntityForLink = {
        entity_id: normalizedEntityId,
        ...(rawHaEditId !== null && rawHaEditId !== undefined && String(rawHaEditId).trim()
          ? { attributes: { id: String(rawHaEditId).trim() } }
          : {}),
      };
      const haItems = buildEntityHomeAssistantMenuItems({
        baseUrl: getActiveHomeAssistantUrl(),
        entity: haEntityForLink,
        t: mainT,
        openUrl: (url) => routeExternalHttpLink(url),
      });
      const menu = Menu.buildFromTemplate([
        ...editItems,
        ...activityItems,
        ...moveItems,
        ...(canPinToDesktop
          ? desktopStripMenuItems(normalizedEntityId, supportInfo?.stripCandidates)
          : []),
        ...rightNowItems,
        ...(haItems.length ? [{ type: 'separator' }, ...haItems] : []),
        { type: 'separator' },
        ...hotkeyItems,
        ...(hotkeyItems.length ? [{ type: 'separator' }] : []),
        {
          label: isPinned
            ? mainT('Unpin from Desktop')
            : canPinToDesktop
              ? mainT('Pin to Desktop')
              : mainT('Desktop Pin Not Supported Yet'),
          enabled: isPinned || canPinToDesktop,
          click: () => {
            void runSerializedConfigMutation(() =>
              isPinned
                ? unpinEntityFromDesktopInternal(normalizedEntityId)
                : pinEntityToDesktopInternal(normalizedEntityId, supportProfile)
            )
              .then((result) => {
                if (result?.success === false) {
                  log.warn(`Desktop pin menu action failed: ${result.error}`);
                  return;
                }
                // The pin button's own path gets this as its answer; the menu has nobody to answer,
                // so the widget is told and says where the new pin opened.
                if (result?.placement && runtime.mainWindow && !runtime.mainWindow.isDestroyed()) {
                  runtime.mainWindow.webContents.send('desktop-pin-opened', {
                    entityId: normalizedEntityId,
                    placement: result.placement,
                  });
                }
              })
              .catch((error) => {
                log.warn('Desktop pin menu action failed:', error.message);
              });
          },
        },
        ...(LIVE_TRAY_VALUES_ENABLED
          ? [
              { type: 'separator' },
              {
                label: isInTray
                  ? mainT('Remove from Tray')
                  : `${mainT('Show in Tray')} (${mainT('Beta')})`,
                click: () => {
                  void runSerializedConfigMutation(() =>
                    setTrayEntityInternal(normalizedEntityId, !isInTray)
                  )
                    .then((result) => {
                      if (result?.success === false) {
                        log.warn(`Tray entity menu action failed: ${result.error}`);
                      }
                    })
                    .catch((error) => {
                      log.warn('Tray entity menu action failed:', error.message);
                    });
                },
              },
            ]
          : []),
      ]);

      const resumeAutoHide = windowAutoHide.suspend();
      try {
        menu.popup({ window: senderWindow, callback: resumeAutoHide });
      } catch (error) {
        resumeAutoHide();
        throw error;
      }
      return { success: true, pinned: isPinned, supportProfile };
    }
  );
}

module.exports = { registerTileMenu };
