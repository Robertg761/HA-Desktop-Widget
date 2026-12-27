import { t, formatNumber } from '../i18n.js';
import { action, el, heading, note } from './controls.js';

// The main process owns one optional download. A user can keep setting up
// rooms, close the dialog, and check the same installation in Manage home.
export function enginePanel({ api, signal, container, detailed, onReady }) {
  if (!api.roomEngineStatus) return;
  let timer,
    previous,
    request = 0;
  const stop = () => clearTimeout(timer);
  signal.addEventListener('abort', stop, { once: true });
  const text = note('');
  text.setAttribute('role', 'status');
  const bar = el('progress', 'hs-progress');
  bar.setAttribute('aria-label', t('Video matching'));
  const install = action(
    t('Install video matching'),
    () => poll(api.installRoomEngine()),
    'download',
    'hs-compact'
  );
  const cancel = action(
    t('Cancel download'),
    () => poll(api.cancelRoomEngineInstall()),
    'x',
    'hs-compact'
  );
  async function poll(operation) {
    if (signal.aborted) return;
    stop();
    const serial = ++request;
    install.disabled = cancel.disabled = true;
    let status;
    try {
      if (operation) await operation;
      status = await api.roomEngineStatus();
    } catch {
      status = { error: 'network', supported: true };
    }
    if (signal.aborted || request !== serial) return;
    install.disabled = cancel.disabled = false;
    if (status.ready && onReady) {
      onReady();
      return;
    }
    // A fresh capture screen needs no setup prompt for an existing install.
    // Keep the completion message if someone just finished a download here.
    if (status.ready && !detailed && !previous) {
      container.replaceChildren();
      return;
    }
    const stage = status.ready
      ? 'ready'
      : !status.supported
        ? 'unsupported'
        : status.installing
          ? 'installing'
          : status.error
            ? 'error'
            : 'available';
    if (stage !== previous) {
      previous = stage;
      container.replaceChildren(heading(t('Video matching')), text);
      if (stage === 'installing') container.append(bar, cancel);
      if (stage === 'error' || stage === 'available') container.append(install);
    }
    text.textContent =
      stage === 'ready'
        ? t('Installed. Videos are processed on this computer.')
        : stage === 'unsupported'
          ? t(
              'Video matching is unavailable on this computer. Use the phone to mark corners, or draw the room.'
            )
          : stage === 'error'
            ? t(
                'Could not install video matching. Check your connection and free disk space, then try again.'
              )
            : stage === 'installing'
              ? t('Installing video matching...')
              : t(
                  'Optional {{size}} MB download for unmarked videos. No download is needed to mark corners or draw.',
                  { size: formatNumber(Math.ceil(status.bytes / 1000000)) }
                );
    if (stage === 'installing') {
      bar.max = status.bytes;
      if (status.received < status.bytes) bar.value = status.received;
      else bar.removeAttribute('value');
      timer = setTimeout(() => poll(), 450);
    }
  }
  void poll();
}
