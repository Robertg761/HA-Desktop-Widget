/** Keep the temporary Right now selection separate from persisted dashboard pages. */

// --- Right now page ---
// A page nobody builds: what is on, open, running, low on battery or offline, worked out from the
// live states each time it is drawn (see right-now.js). It is not stored with the pages, and being
// on it is not saved either: the widget opens on the person's own page.
const rightNowState = {
  rightNowSelected: false,
};

export { rightNowState };
