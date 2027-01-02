const { readSettingControls } = require('../../src/settings/inputs');
const { bindIntegrationGuidance } = require('../../src/settings/integration-guidance');
const html = require('../helpers/settings-content');

test('built-in reporting explains the override and preserves independent Companion choices', () => {
  document.body.innerHTML = html;
  const byId = (id) => document.getElementById(id);
  const mobile = byId('mobile-app-enabled');
  const notice = byId('mobile-app-takeover');
  const presence = byId('report-pc-presence');
  const media = byId('report-pc-media-devices');
  const guides = [...document.querySelectorAll('.integration-guide')];
  expect(guides[0].dataset.i18n).toContain('notify.mobile_app_*');
  expect(guides[1].dataset.i18n).toContain('switch pages');
  presence.checked = true;
  mobile.checked = true;
  bindIntegrationGuidance();
  expect(notice.hidden).toBe(false);
  for (const control of [presence, media]) {
    expect(control.disabled).toBe(true);
    expect(control.getAttribute('aria-describedby')).toBe(notice.id);
  }
  for (const id of [
    'report-pc-system-metrics',
    'report-pc-active-app',
    'allow-lock-screen',
    'mobile-app-media-devices',
  ]) {
    expect(byId(id).disabled).toBe(false);
  }
  mobile.click();
  expect(notice.hidden).toBe(true);
  expect(presence.checked).toBe(true);
  expect(media.checked).toBe(false);
  for (const control of [presence, media]) {
    expect(control.disabled).toBe(false);
    expect(control.getAttribute('aria-describedby')).toBe(control.id + '-help');
    expect(byId(control.id + '-help').hidden).toBe(false);
  }
  mobile.click();
  expect(presence.disabled).toBe(true);
  mobile.checked = false;
  bindIntegrationGuidance();
  expect(presence.disabled).toBe(false);
});

test.each([true, false])(
  'Save retains Companion edits from %s after enabling built-in reporting',
  (initial) => {
    document.body.innerHTML = html;
    const presence = document.getElementById('report-pc-presence');
    const media = document.getElementById('report-pc-media-devices');
    const lock = document.getElementById('allow-lock-screen');
    lock.disabled = true;
    presence.checked = media.checked = initial;
    bindIntegrationGuidance();

    presence.click();
    media.click();
    document.getElementById('mobile-app-enabled').click();
    expect(presence.disabled).toBe(true);
    expect(media.disabled).toBe(true);

    const saved = readSettingControls({
      ui: { reportPcPresence: initial, reportPcMediaDevices: initial, allowLockScreen: true },
    });
    expect(saved.ui).toMatchObject({
      mobileAppEnabled: true,
      reportPcPresence: !initial,
      reportPcMediaDevices: !initial,
      allowLockScreen: true,
    });
  }
);
