import { disableControlsKeepingFocus } from '../dialogs.js';
import { setDescribedByLine } from '../settings-help-links.js';

export function bindIntegrationGuidance() {
  const mobile = document.getElementById('mobile-app-enabled');
  const notice = document.getElementById('mobile-app-takeover');
  if (!mobile || !notice) return;
  const controls = ['report-pc-presence', 'report-pc-media-devices'].map((id) =>
    document.getElementById(id)
  );

  function sync() {
    const active = mobile.checked;
    notice.hidden = !active;
    // Preserve the Companion choices for when built-in reporting is turned off.
    if (active) disableControlsKeepingFocus(controls);
    for (const control of controls) {
      if (!active) control.disabled = false;
      const help = document.getElementById(control.id + '-help');
      help.hidden = active;
      setDescribedByLine(control, help, !active);
      setDescribedByLine(control, notice, active);
    }
  }
  mobile.onchange = sync;
  sync();
}
