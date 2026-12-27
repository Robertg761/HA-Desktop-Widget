import qrCode from 'qrcode-generator';
import { showConfirm } from '../dialogs.js';
import { formatNumber, formatTime, getLocaleState, t } from '../i18n.js';
import { formatPercent } from '../format.js';
import { hostScanner } from './peer.js';
import prompts from './phone-text.json';
import { action, el, field, heading, note } from './controls.js';

// Draw locally with a four-module quiet zone. The one-use URL never goes to a
// QR service, into the DOM as a link, or into an HTTP request log.
function qr(url) {
  const code = qrCode(0, 'M');
  code.addData(url);
  code.make();
  const count = code.getModuleCount(),
    step = 6;
  const canvas = el('canvas', 'hs-qr');
  canvas.width = canvas.height = (count + 8) * step;
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', t('Scan with phone'));
  const pen = canvas.getContext('2d');
  pen.fillStyle = 'white';
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.fillStyle = '#071723';
  for (let y = 0; y < count; y++)
    for (let x = 0; x < count; x++) {
      if (code.isDark(y, x)) pen.fillRect((x + 4) * step, (y + 4) * step, step, step);
    }
  return canvas;
}

export async function pairPhone({
  body,
  footer,
  api,
  signal,
  open,
  restart,
  back,
  address,
  temporary,
}) {
  const status = el('p', 'hs-pair-status', t('Connecting...'));
  status.setAttribute('role', 'status');
  const retry = action(t('New code'), () => restart(address, temporary), 'refresh-cw');
  retry.hidden = true;
  body.append(heading(t('Scan with phone')), status);
  footer.append(action(t('Back'), back), retry);
  let timer, session;
  const stop = () => {
    clearTimeout(timer);
    session?.stop?.();
    if (session?.id) api.stopRoomCapture(session.id).catch(() => {});
  };
  signal.addEventListener('abort', stop, { once: true });
  try {
    session = await api.startRoomCapture(address, temporary);
    if (session?.direct && !signal.aborted) {
      session = await hostScanner({
        origin: session.origin,
        address: session.address,
        signal,
        language: getLocaleState().activeLocale,
      });
    }
  } catch {
    session = { error: session?.direct ? 'hosted' : 'network' };
  }
  if (signal.aborted) {
    stop();
    return;
  }
  if (!session?.url) {
    if (session?.error === 'hosted') {
      status.textContent = t(
        'Could not open the scanner. Check your internet connection or import a video.'
      );
      footer.append(action(t('Use file transfer'), () => restart(undefined, false)));
    } else if (session?.error === 'setup') {
      status.textContent = t(
        'Could not create a test certificate. Install OpenSSL or supply a trusted certificate.'
      );
      footer.append(action(t('Use file transfer'), () => restart(address, false)));
    } else
      status.textContent =
        session?.error === 'tls'
          ? t('Check the HTTPS certificate and key, then restart the widget.')
          : t('Connect this computer to the same private Wi-Fi network as your phone.');
    retry.hidden = false;
    return;
  }
  address = session.address;
  temporary = session.direct ? undefined : !!session.certificate;
  const labels = {
    waiting: t('Waiting for phone...'),
    paired: t('Open the camera or choose a video on your phone.'),
    linking: t('Connecting...'),
    failed: t(
      'Could not connect directly. Check that both devices are on the same Wi-Fi and allow local network access.'
    ),
    connected: t('Phone connected'),
    recording: t('Recording...'),
    review: t('Reviewing on phone'),
    uploading: t('Receiving video...'),
    expired: t('Code expired'),
  };
  const copy = action(
    t('Copy link'),
    async () => {
      try {
        await api.writeClipboardText(session.url);
        copy.textContent = t('Copied');
      } catch {
        copy.textContent = t('Copy failed');
      }
    },
    'copy'
  );
  const image = qr(session.url);
  const help = note(
    t('On the same Wi-Fi, scan this code with your phone camera. Keep this window open.')
  );
  const expiry = note(
    t('Expires at {{time}}', {
      time: formatTime(new Date(session.expiresAt), { hour: 'numeric', minute: '2-digit' }),
    })
  );
  const network = el('select');
  for (const ip of session.addresses || []) network.add(new Option(ip, ip));
  network.value = session.address;
  network.dir = 'ltr';
  network.addEventListener('change', () => restart(network.value));
  const choice = field(t('Network address'), network);
  choice.hidden = (session.addresses?.length || 0) < 2;
  const security = el(
    'p',
    session.secure ? 'hs-note' : 'hs-warning',
    session.direct
      ? t('Internet is used for pairing. Your video goes directly to this computer over Wi-Fi.')
      : session.secure
        ? t('Live guidance is available over HTTPS.')
        : t(
            'Recording and file transfer only. This link is unencrypted. Use trusted Wi-Fi or set up HTTPS for live guidance.'
          )
  );
  const waiting = el('div', 'hs-stack');
  const code = el('div', 'hs-pair', image, el('div', 'hs-stack', help, expiry, choice));
  const stage = note('');
  const count = heading('');
  const capture = el('div', 'hs-stack', count, stage);
  capture.hidden = true;
  const transfer = el('progress', 'hs-progress');
  transfer.setAttribute('aria-label', t('Receiving video...'));
  transfer.max = 1;
  transfer.hidden = true;
  body.append(waiting, capture, transfer);
  if (session.secure) waiting.append(code, security);
  else waiting.append(security);
  if (session.supportsSetup && !session.secure) {
    const setup = action(
      t('Set up live guidance'),
      async () => {
        const accepted = await showConfirm(
          t('Create a test certificate?'),
          t(
            'Use a test phone only. You will need to trust a temporary certificate on the phone and remove it after testing.'
          ),
          { confirmText: t('Create certificate'), confirmClass: 'btn-primary' }
        );
        if (accepted && !signal.aborted) restart(address, true);
      },
      'shield-check',
      'hs-primary'
    );
    waiting.append(setup);
  }
  if (!session.secure) waiting.append(code);
  if (session.certificate) {
    const details = el('details', 'hs-details');
    const fingerprint = el('bdi', 'hs-fingerprint', 'SHA-256 ' + session.certificate.fingerprint);
    fingerprint.dir = 'ltr';
    details.append(el('summary', '', session.certificate.issuer), fingerprint);
    const reveal = action(
      t('Show certificate'),
      async () => {
        if (!(await api.revealRoomCertificate(session.id).catch(() => false)))
          status.textContent = t('Code expired');
      },
      'external-link'
    );
    security.textContent = t(
      'Before scanning, transfer the .cer file to your test phone by AirDrop or USB. Verify its fingerprint, install it and enable trust. Remove it after testing.'
    );
    waiting.append(
      details,
      el(
        'div',
        'hs-row',
        reveal,
        action(t('Use file transfer'), () => restart(address, false))
      )
    );
  }
  footer.append(copy);
  let last = '';
  const poll = async () => {
    let info;
    try {
      info = session.direct ? session.read() : await api.readRoomCapture(session.id);
    } catch {
      info = { phase: 'expired' };
    }
    if (signal.aborted) return;
    if (info?.video) {
      const { marks, data, type, lens } = info.video;
      open(data ? new Blob([data], { type }) : null, marks, lens);
      return;
    }
    const phase = info?.phase || 'expired';
    if (phase !== last) {
      last = phase;
      status.textContent = labels[phase] || labels.expired;
      waiting.hidden = copy.hidden = phase !== 'waiting';
      if (phase !== 'waiting') body.append(expiry);
      retry.hidden = phase === 'waiting';
      choice.hidden = phase !== 'waiting' || (session.addresses?.length || 0) < 2;
    }
    capture.hidden = phase !== 'recording' || !info.progress;
    if (!capture.hidden) {
      const marking = info.progress.step === 'corners';
      status.textContent = marking ? t(prompts.corners) : labels.recording;
      const key = marking ? (info.progress.count ? 'markNext' : 'markFirst') : info.progress.step;
      count.textContent =
        t(marking ? prompts.corners : prompts.views) + ' · ' + formatNumber(info.progress.count);
      stage.textContent = t(prompts[key]);
    }
    transfer.hidden = phase !== 'uploading' || !Number.isFinite(info.fraction);
    if (!transfer.hidden) {
      transfer.value = info.fraction;
      status.textContent = labels.uploading + ' ' + formatPercent(100 * info.fraction);
    }
    if (!['expired', 'failed'].includes(phase))
      timer = setTimeout(poll, session.direct ? 250 : 750);
    else {
      stop();
      expiry.hidden = true;
    }
  };
  await poll();
}
