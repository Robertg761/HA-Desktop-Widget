/**
 * The 'Which file?' table at the top of a release's notes: one row for each file a person
 * downloads, saying which computer it is for, and a line on what the other files are for.
 *
 *   node scripts/release-file-table.cjs <release files> <tag> [notes file]
 *
 * <release files> is the folder of files about to be published, or, for a release that is
 * published already, a file holding what `gh release view <tag> --json assets` prints. Prints the
 * table for those files. With a notes file, prints those notes with the table on top, in place of
 * the table they start with if they have one. The links need GITHUB_REPOSITORY (owner/name),
 * which GitHub Actions sets. Exits 3, printing nothing, when there is no file to put in a table.
 *
 * It is made from the files themselves, so a release never offers a file it does not have, and it
 * runs in jobs that install nothing: only Node itself is required here.
 */
const fs = require('node:fs');
const path = require('node:path');

const TABLE_HEADING = '## Which file?';
/* Where the table ends, in a comment the release page does not show: what follows it is the
   release's own notes, whatever they look like, and stays when the table is made again. */
const TABLE_END = '<!-- end of Which file? -->';

/** Where the steps for installing each file are, so that the table only has to say which. */
const DOWNLOAD_PAGE = 'https://hadesktopwidget.com/download';

const UPDATES = 'Updates itself.';
const MAC_ZIP = 'The same app, zipped instead of in a disk image.';
const APPIMAGE = `One file that runs on its own. ${UPDATES}`;

/**
 * Every kind of file a release has, the first match winning. One with `computer` is a row of the
 * table, in this order; the others are named after the table, grouped by `kind`.
 */
const FILE_KINDS = [
  { kind: 'update data', pattern: /\.blockmap$|^latest(?:-[a-z0-9-]+)?\.yml$/ },
  {
    kind: 'win-x64-setup',
    pattern: /-win-x64-Setup\.exe$/,
    computer: 'Windows 10 or 11',
    note: `The installer. ${UPDATES}`,
  },
  {
    kind: 'win-x64-portable',
    pattern: /-win-x64-Portable\.exe$/,
    computer: 'Windows 10 or 11, without installing',
    note: 'Portable: one file that runs where you put it.',
  },
  {
    kind: 'win-arm64-setup',
    pattern: /-win-arm64-Setup\.exe$/,
    computer: 'Windows on Arm (a Snapdragon PC, for one)',
    note: `The installer built for ARM processors. ${UPDATES}`,
  },
  {
    kind: 'mac-dmg',
    pattern: /(?<!-macos12)-universal\.dmg$/,
    computer: 'macOS 13 or later, Intel or Apple silicon',
  },
  {
    kind: 'mac-zip',
    pattern: /(?<!-macos12)-universal-mac\.zip$/,
    computer: 'macOS 13 or later, as a zip',
    note: MAC_ZIP,
  },
  // Release 4.1.0 had a second build, for macOS 12.
  {
    kind: 'mac12-dmg',
    pattern: /-macos12-universal\.dmg$/,
    computer: 'macOS 12, Intel or Apple silicon',
  },
  {
    kind: 'mac12-zip',
    pattern: /-macos12-universal-mac\.zip$/,
    computer: 'macOS 12, as a zip',
    note: MAC_ZIP,
  },
  // Releases 3.2.1 to 3.6.0, before the universal build, had one for Apple silicon only.
  {
    kind: 'mac-arm64-dmg',
    pattern: /-arm64\.dmg$/,
    computer: 'macOS on Apple silicon (not Intel)',
  },
  {
    kind: 'mac-arm64-zip',
    pattern: /-arm64-mac\.zip$/,
    computer: 'macOS on Apple silicon (not Intel), as a zip',
    note: MAC_ZIP,
  },
  {
    kind: 'linux-x64-deb',
    pattern: /-linux-amd64\.deb$/,
    computer: 'Linux: Debian, Ubuntu, Mint',
  },
  {
    kind: 'linux-x64-rpm',
    pattern: /-linux-x86_64\.rpm$/,
    computer: 'Linux: Fedora, openSUSE',
  },
  {
    kind: 'linux-x64-appimage',
    pattern: /-linux-x86_64\.AppImage$/,
    computer: 'Linux: any other, or without installing',
    note: APPIMAGE,
  },
  {
    kind: 'linux-arm64-deb',
    pattern: /-linux-arm64\.deb$/,
    computer: 'Linux on ARM (arm64): Debian, Ubuntu',
  },
  {
    kind: 'linux-arm64-rpm',
    pattern: /-linux-aarch64\.rpm$/,
    computer: 'Linux on ARM (arm64): Fedora, openSUSE',
  },
  {
    kind: 'linux-arm64-appimage',
    pattern: /-linux-arm64\.AppImage$/,
    computer: 'Linux on ARM (arm64): any other',
    note: APPIMAGE,
  },
  {
    kind: 'arch-pkgbuild',
    pattern: /^PKGBUILD$/,
    computer: 'Arch Linux, Omarchy (x86_64)',
    note: 'Save it in an empty folder and run `makepkg -si` there.',
    // A recipe of a few hundred bytes: its size tells nobody anything.
    sizeless: true,
  },
  { kind: 'checksums', pattern: /^SHA256SUMS(?:\.sig)?$/ },
  { kind: 'arch-bundle', pattern: /^ha-desktop-widget-.+-linux-x64\.tar\.gz$/ },
];

/** What the files that are not rows are for, in the order they are listed. */
const OTHER_FILES = [
  {
    kind: 'update data',
    line: () => '`.blockmap` and `latest*.yml`: what the app’s updater reads.',
  },
  {
    kind: 'checksums',
    line: (names) =>
      `${code(names)}: the SHA-256 hash of every file here, and the signature of that list. ` +
      'The app checks an update against them before it installs it. To check a download ' +
      'yourself, compare its SHA-256 hash with its line in `SHA256SUMS`.',
  },
  {
    kind: 'arch-bundle',
    line: (names) => `${code(names)}: what \`PKGBUILD\` builds the Arch package from.`,
  },
];

const byName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

function code(names) {
  return names.map((name) => `\`${name}\``).join(' and ');
}

/** There is nothing to make a table of: not a failure of the files that are there. */
class NoDownloadsError extends Error {}

/** The kind of a release file, or null for one this script has never heard of. */
function describeReleaseFile(name) {
  return FILE_KINDS.find((kind) => kind.pattern.test(name)) || null;
}

/** As the download page gives sizes (website/site.js). */
function formatSize(bytes) {
  return `${Math.round(bytes / 1048576)} MB`;
}

/**
 * The table for `files` ({ name, size } each), linking to them in the release `tag` of
 * `repository`.
 */
function whichFileTable(files, { repository, tag }) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(String(repository))) {
    throw new Error(`Not a repository: ${repository}`);
  }
  if (!/^v\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(String(tag))) {
    throw new Error(`Not a release tag: ${tag}`);
  }
  if (files.length === 0) throw new NoDownloadsError('There are no release files.');

  const sorted = [...files].sort(byName);
  const ofKind = (kind) => sorted.filter((file) => describeReleaseFile(file.name)?.kind === kind);

  const rows = [];
  for (const kind of FILE_KINDS.filter((entry) => entry.computer)) {
    for (const file of ofKind(kind.kind)) {
      const url = `https://github.com/${repository}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(file.name)}`;
      const size = !kind.sizeless && file.size > 0 ? ` (${formatSize(file.size)})` : '';
      const note = kind.note ? `<br>${kind.note}` : '';
      rows.push(`| ${kind.computer} | [${file.name}](${url})${size}${note} |`);
    }
  }
  if (rows.length === 0) {
    const names = sorted.map((file) => file.name).join(', ');
    throw new NoDownloadsError(
      `None of the ${sorted.length} ${sorted.length === 1 ? 'file is' : 'files are'} one a person downloads: ${names}`
    );
  }

  const lines = [
    TABLE_HEADING,
    '',
    '| Your computer | File |',
    '| --- | --- |',
    ...rows,
    '',
    // The page always offers the latest stable release, which this one may not be.
    `Not sure? The [download page](${DOWNLOAD_PAGE}) picks the file of the latest stable release for your computer and shows how to install it.`,
    '',
  ];
  const others = OTHER_FILES.map((other) => ({ other, found: ofKind(other.kind) })).filter(
    ({ found }) => found.length > 0
  );
  if (others.length > 0) {
    lines.push('The other files:', '');
    for (const { other, found } of others) {
      lines.push(`- ${other.line(found.map((file) => file.name))}`);
    }
    lines.push('');
  }
  const unknown = sorted.filter((file) => !describeReleaseFile(file.name));
  if (unknown.length > 0) {
    lines.push(
      `Also in this release: ${unknown.map((file) => `\`${file.name}\``).join(', ')}.`,
      ''
    );
  }
  lines.push(TABLE_END, '');
  return lines.join('\n');
}

const NOTES_HEADING = "## What's new";

/**
 * `notes` with `table` on top. Notes that do not open with a heading of their own get one, so
 * that the sections of a CHANGELOG.md entry (### Added, ### Fixed) do not read as parts of the
 * table. Notes that already start with a table, as a release filled in a second time would, get
 * this one in its place: everything after the old table's end mark is kept.
 */
function withWhichFileTable(notes, table) {
  let rest = String(notes);
  const end = rest.indexOf(TABLE_END);
  if (end !== -1 && /^\s*## Which file\?[ \t]*\r?\n/.test(rest)) {
    rest = rest.slice(end + TABLE_END.length);
  }
  rest = rest.replace(/^\s+/, '');
  if (!rest.trim()) return table;
  const heading = /^#{1,2} /.test(rest) ? '' : `${NOTES_HEADING}\n\n`;
  return `${table}\n${heading}${rest}`;
}

/** The files of a release folder, as whichFileTable takes them. */
function releaseFilesIn(directory) {
  return fs
    .readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => ({
      name: entry.name,
      size: fs.statSync(path.join(directory, entry.name)).size,
    }))
    .sort(byName);
}

/** The files of a published release, from what `gh release view <tag> --json assets` prints. */
function releaseFilesOf(assetsJson) {
  let assets;
  try {
    assets = JSON.parse(assetsJson).assets;
  } catch (error) {
    throw new Error(`Not the JSON of a release's assets: ${error.message}`, { cause: error });
  }
  if (
    !Array.isArray(assets) ||
    !assets.every((asset) => typeof asset?.name === 'string' && Number.isFinite(asset.size))
  ) {
    throw new Error("Not the JSON of a release's assets: it has no list of named, sized assets.");
  }
  return assets.map(({ name, size }) => ({ name, size })).sort(byName);
}

if (require.main === module) {
  const [source, tag, notesFile] = process.argv.slice(2);
  if (!source || !tag) {
    console.error('Usage: node scripts/release-file-table.cjs <release files> <tag> [notes file]');
    process.exit(2);
  }
  try {
    const files = fs.statSync(source).isDirectory()
      ? releaseFilesIn(source)
      : releaseFilesOf(fs.readFileSync(source, 'utf8'));
    const table = whichFileTable(files, { repository: process.env.GITHUB_REPOSITORY, tag });
    process.stdout.write(
      notesFile ? withWhichFileTable(fs.readFileSync(notesFile, 'utf8'), table) : table
    );
  } catch (error) {
    console.error(error.message);
    process.exit(error instanceof NoDownloadsError ? 3 : 1);
  }
}

module.exports = {
  DOWNLOAD_PAGE,
  NOTES_HEADING,
  TABLE_END,
  TABLE_HEADING,
  describeReleaseFile,
  releaseFilesIn,
  releaseFilesOf,
  whichFileTable,
  withWhichFileTable,
};
