/** @jest-environment node */
const fs = require('fs');
const path = require('path');

// GitHub links each heading by its text, and a second heading of the same name gets "-1" on its
// link. Two Troubleshooting sections both called Linux split one platform's problems in two, and
// the AppImage entry ended up after Common Solutions, away from the others.
describe('the README', () => {
  const readme = fs.readFileSync(path.resolve(__dirname, '../../README.md'), 'utf8');

  // A line starting with # in a code block is a shell comment, not a heading.
  function headings(markdown) {
    let fenced = false;
    return markdown.split(/\r?\n/).flatMap((line) => {
      if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
      if (fenced) return [];
      const heading = line.match(/^#{1,6}\s+(.+?)\s*#*\s*$/);
      return heading ? [heading[1]] : [];
    });
  }

  it('names each heading once', () => {
    const all = headings(readme);
    expect(all).toContain('Troubleshooting');
    expect(all.filter((heading, index) => all.indexOf(heading) !== index)).toEqual([]);
  });

  // What a first-time visitor needs before the app runs: where to get it, and the way past each
  // system's warning about an app that is not signed.
  describe('on getting the app', () => {
    // A note's lines are wrapped, each behind a ">".
    const said = readme.replace(/\r?\n> ?/g, ' ').replace(/\s+/g, ' ');

    it('sends a download to the download page, which picks the file', () => {
      expect(readme).toContain('- Download: https://hadesktopwidget.com/download\n');
      expect(readme).toContain(
        '1. Go to the [download page](https://hadesktopwidget.com/download), which picks the build for your computer'
      );
    });

    it('gets a Windows download past Edge and SmartScreen, and is honest about Smart App Control', () => {
      expect(said).toContain(
        'In Edge, if a download is marked "isn\'t commonly downloaded", open the **…** (More actions) menu beside it and choose **Keep**, then **Show more** and **Keep anyway**.'
      );
      expect(said).toContain(
        'SmartScreen may say "Windows protected your PC": click **More info**, then **Run anyway**.'
      );
      expect(said).toMatch(
        /\*\*Smart App Control\*\* is on .* there is no such button: it blocks an unsigned app it does not know, .* which Windows may not let you turn back on without resetting the PC\./
      );
    });

    it('quotes the warning macOS shows, with the steps for each version', () => {
      expect(said).toContain(
        'on **macOS 15 or later** the warning reads "Apple could not verify “HA Desktop Widget” is free of malware that may harm your Mac or compromise your privacy." Choose **Done**, then open **System Settings > Privacy & Security**, scroll down, choose **Open Anyway** and confirm with your password or Touch ID. On **macOS 13 or 14**, Control-click the app and choose **Open**.'
      );
      expect(said).not.toMatch(/cannot verify the developer/);
    });

    it('says how to check a download against the hashes of its release', () => {
      expect(said).toContain(
        '**Check your download:** Each release from 4.2.1 on has a `SHA256SUMS` file'
      );
      expect(said).toContain(
        '`sha256sum <file>` on Linux, `shasum -a 256 <file>` on macOS, and `Get-FileHash <file>` in PowerShell on Windows.'
      );
    });

    // Show in Tray was in beta builds only, and the README said so wherever it named it. Every
    // build has it now, so nothing in the README may still send a stable user to the betas for it.
    it('no longer marks Show in Tray as in beta builds', () => {
      expect(readme).toContain('### Live tray values\n');
      const listed = readme
        .split(/\r?\n/)
        .filter((line) => line.startsWith('- ') && line.includes('Show in Tray'));
      expect(listed.length).toBeGreaterThanOrEqual(2);
      expect(readme).not.toMatch(/tray[^\n]*\(beta (builds|only)\)/i);
      expect(readme).not.toContain('Live tray values are available only in beta builds');
    });
  });

  it('leaves the shell comments in its code blocks out of the headings', () => {
    expect(headings('# Title\n\n```sh\n# a comment\n```\n\n## Part')).toEqual(['Title', 'Part']);
  });
});
