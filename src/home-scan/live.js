// A room marker is only a link. Look up the live registry entry again after
// any confirmation dialog. A rename, availability change or reconnect can
// otherwise direct a delayed action to the wrong entity.
import state from '../state.js';
import { showToast } from '../dialogs.js';
import { t } from '../i18n.js';
import { discover, readDevice } from './devices.js';
import { roomKey } from './geometry.js';

const CONTROL_DOMAINS = new Set([
  'light',
  'camera',
  'climate',
  'fan',
  'cover',
  'media_player',
  'sensor',
  'vacuum',
]);
const FLASH = 8; // Home Assistant LightEntityFeature.FLASH

export function homeControls(
  { connection, retry, openControls, openTimeline, runLight, flashLight },
  key,
  read
) {
  const online = () =>
    roomKey(state.CONFIG) === key && (!connection || ['connected', 'demo'].includes(connection()));
  const canFlash = (d) =>
    !d.unconfirmed &&
    !!flashLight &&
    d.domain === 'light' &&
    !!(d.entity?.attributes?.supported_features & FLASH);
  const canOpen = (d) =>
    !d.unconfirmed &&
    !d.missing &&
    !!((CONTROL_DOMAINS.has(d.domain) && openControls) || openTimeline);
  function current(device) {
    if (!device || device.missing || device.unconfirmed || device.pin?.unconfirmed || !online())
      return;
    const now = discover(state, read()).byId.get(device.id);
    if (!now || now.registryId !== device.registryId) return;
    const fresh = readDevice(now, state);
    if (fresh.available) return fresh;
  }
  async function send(device, flash) {
    const fresh = current(device);
    if (
      !fresh ||
      !['light', 'switch'].includes(fresh.domain) ||
      !['on', 'off'].includes(fresh.entity.state)
    )
      return false;
    if (flash ? !canFlash(fresh) : !runLight) return false;
    try {
      const result = await (flash ? flashLight : runLight)(fresh.entity);
      return result !== false && result?.ok !== false;
    } catch {
      showToast(t('Could not reach this device. Check the connection and try again.'), 'error');
      return false;
    }
  }
  return {
    online,
    connection,
    retry,
    hasControls: (device) =>
      !device.unconfirmed && !!openControls && CONTROL_DOMAINS.has(device.domain),
    canFlash,
    canOpen,
    open(device) {
      const fresh = current(device);
      if (!fresh || !canOpen(fresh)) return false;
      if (CONTROL_DOMAINS.has(fresh.domain) && openControls && openControls(fresh.entity) !== false)
        return true;
      if (!openTimeline) return false;
      openTimeline(fresh.id);
      return true;
    },
    toggle: (device) => send(device, false),
    flash: (device) => send(device, true),
  };
}
