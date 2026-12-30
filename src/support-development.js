import { t } from './i18n.js';
import log from './logger.js';
import { openDialog, closeDialog, disableControlsKeepingFocus, showToast } from './dialogs.js';

const GITHUB_SPONSORS_URL = 'https://github.com/sponsors/robertg761';
// GitHub Sponsors caps custom amounts at $12,000; higher values 404 the checkout page.
const GITHUB_SPONSORS_MAX_AMOUNT = 12000;
// The donation service refuses less (services/donations); GitHub Sponsors takes $1.
const CARD_DONATION_MIN_AMOUNT = 3;
function getSelectedDonationAmount(modal) {
  const customInput = modal.querySelector('#donate-custom-amount');
  if (customInput && (customInput.value !== '' || customInput.validity.badInput)) {
    const amount = customInput.valueAsNumber;
    const valid =
      customInput.validity.valid &&
      Number.isInteger(amount) &&
      amount >= 1 &&
      amount <= GITHUB_SPONSORS_MAX_AMOUNT;
    return valid ? { valid: true, amount } : { valid: false, amount: null };
  }
  const selectedChip = modal.querySelector('.donate-amount-chip.selected');
  const chipAmount = Number(selectedChip?.dataset.amount);
  if (Number.isFinite(chipAmount) && chipAmount >= 1) {
    return { valid: true, amount: chipAmount };
  }
  return { valid: false, amount: null };
}

function buildDonationUrl(modal) {
  const frequency =
    modal.querySelector('input[name="donate-frequency"]:checked')?.value === 'recurring'
      ? 'recurring'
      : 'one-time';
  const url = new URL(`${GITHUB_SPONSORS_URL}/sponsorships`);
  url.searchParams.set('frequency', frequency);
  const { amount } = getSelectedDonationAmount(modal);
  if (amount) url.searchParams.set('amount', String(amount));
  return url.toString();
}

// Wires the donate dialog and returns the function that opens it (null when it is not in the page).
function bindSupportDevelopmentUi() {
  const modal = document.getElementById('donate-modal');
  const openBtn = document.getElementById('open-donate-modal-btn');
  if (!modal) return null;

  const closeDonateModal = () => closeDialog(modal);

  const continueBtn = modal.querySelector('#donate-continue-btn');
  const openDonateModal = () => {
    resetDonation();
    openDialog(modal, {
      describedBy: 'donate-intro',
      dismiss: closeDonateModal,
      // Enter in the amount field goes on, as it does in the confirmation dialog.
      onEnter: (event) => {
        if (event.target === customInput) continueBtn?.click();
      },
    });
  };
  if (openBtn) openBtn.onclick = openDonateModal;

  const customInput = modal.querySelector('#donate-custom-amount');
  const chips = [...modal.querySelectorAll('.donate-amount-chip')];
  const amountError = modal.querySelector('#donate-amount-error');
  // The error stays under the field until the amount changes, and the field says so: a toast gone in
  // a few seconds is not tied to the field and covered the paragraph below it.
  const setAmountError = (message) => {
    if (!customInput || !amountError) return;
    amountError.textContent = message;
    amountError.hidden = !message;
    if (message) {
      customInput.setAttribute('aria-invalid', 'true');
      customInput.setAttribute('aria-describedby', amountError.id);
    } else {
      customInput.removeAttribute('aria-invalid');
      customInput.removeAttribute('aria-describedby');
    }
  };
  const setChipSelected = (chip, selected) => {
    chip.classList.toggle('selected', selected);
    chip.setAttribute('aria-pressed', String(selected));
  };
  // Each visit starts at a monthly $5: the dialog is kept between visits, so without this a
  // cancelled or failed attempt reopened on what it was left at, with a rejected amount and no chip
  // chosen. Monthly is the default because steady support is what keeps the project going; One-time
  // (and the card button that comes with it) is one click away.
  function resetDonation() {
    const monthly = modal.querySelector('input[name="donate-frequency"][value="recurring"]');
    if (monthly) monthly.checked = true;
    if (customInput) customInput.value = '';
    chips.forEach((chip) => setChipSelected(chip, chip.dataset.amount === '5'));
    setAmountError('');
    syncFrequency();
  }
  // Card donations are one-time only, so Monthly trades the card button for a line saying so.
  const cardBtn = modal.querySelector('#donate-card-btn');
  const monthlyNote = modal.querySelector('#donate-monthly-note');
  function syncFrequency() {
    const recurring =
      modal.querySelector('input[name="donate-frequency"]:checked')?.value === 'recurring';
    if (cardBtn) cardBtn.hidden = recurring;
    if (monthlyNote) monthlyNote.hidden = !recurring;
  }
  modal.querySelectorAll('input[name="donate-frequency"]').forEach((radio) => {
    radio.onchange = syncFrequency;
  });
  chips.forEach((chip) => {
    chip.onclick = () => {
      chips.forEach((other) => setChipSelected(other, other === chip));
      if (customInput) customInput.value = '';
      setAmountError('');
    };
  });
  if (customInput) {
    customInput.oninput = () => {
      setAmountError('');
      if (customInput.value !== '' || customInput.validity.badInput) {
        chips.forEach((chip) => setChipSelected(chip, false));
      }
    };
  }

  const closeBtn = modal.querySelector('#close-donate-modal');
  if (closeBtn) closeBtn.onclick = () => closeDonateModal();
  const cancelBtn = modal.querySelector('#donate-cancel-btn');
  if (cancelBtn) cancelBtn.onclick = () => closeDonateModal();

  const rejectInvalidAmount = () => {
    if (getSelectedDonationAmount(modal).valid) return false;
    setAmountError(t('Please enter a whole dollar amount between $1 and $12,000.'));
    customInput?.focus();
    customInput?.select();
    return true;
  };

  if (cardBtn) {
    cardBtn.onclick = async () => {
      if (cardBtn.getAttribute('aria-busy') === 'true' || rejectInvalidAmount()) return;
      const { amount } = getSelectedDonationAmount(modal);
      if (amount < CARD_DONATION_MIN_AMOUNT) {
        setAmountError(t('Card donations start at $3.'));
        customInput?.focus();
        customInput?.select();
        return;
      }
      // The button stays busy while the checkout window is open, also if this dialog is closed
      // and opened again meanwhile: a second checkout would only bring the first one forward.
      const label = cardBtn.textContent;
      cardBtn.textContent = t('Waiting for checkout...');
      cardBtn.setAttribute('aria-busy', 'true');
      const reenableCardBtn = disableControlsKeepingFocus([cardBtn]);
      try {
        const result = await window.electronAPI.startCardDonation(amount);
        if (result?.status === 'complete') {
          if (!modal.classList.contains('hidden')) await closeDonateModal();
          showToast(t('Thank you for your donation!'), 'success', 4000);
        } else if (result?.status === 'failed' || !result) {
          showToast(t('Could not open card checkout. Please try again.'), 'error', 3500);
        }
        // Cancelled: nothing was charged, and the dialog is still here for another try.
      } catch (error) {
        log.error('Card donation failed:', error);
        showToast(t('Could not open card checkout. Please try again.'), 'error', 3500);
      } finally {
        cardBtn.textContent = label;
        cardBtn.removeAttribute('aria-busy');
        reenableCardBtn();
      }
    };
  }

  if (continueBtn) {
    continueBtn.onclick = async () => {
      if (rejectInvalidAmount()) return;
      try {
        const result = await window.electronAPI.openExternal(buildDonationUrl(modal));
        if (result?.success === false) {
          throw new Error(result.error || 'Failed to open GitHub Sponsors link');
        }
        await closeDonateModal();
        // Whether anything was donated is for the sponsors page to say, so this only says what
        // happened here: it reads as neither a payment nor a thank-you for one.
        showToast(t('Opened GitHub Sponsors in your browser.'), 'info', 3000);
      } catch (error) {
        log.error('Failed to open GitHub Sponsors link:', error);
        showToast(t('Could not open GitHub Sponsors. Please try again.'), 'error', 3500);
      }
    };
  }
  return openDonateModal;
}

/**
 * Open the donate dialog from outside Settings: the tray's Support Development item and the
 * after-update notice. It is the same dialog the Support this project button opens.
 */
function openSupportDevelopment() {
  const open = bindSupportDevelopmentUi();
  open?.();
  return !!open;
}

export { bindSupportDevelopmentUi, openSupportDevelopment };
