// The assembly job writes the reference outside release-files. The signing job
// compares every byte before it generates and signs its own checksum list.
const fs = require('node:fs');
const { buildChecksums } = require('./sign-release-checksums.cjs');

function inventory(mode, directory = 'release-files', reference = 'checked/SHA256SUMS') {
  for (const file of fs.readdirSync(directory, { withFileTypes: true })) {
    if (!file.isFile() || ['SHA256SUMS', 'SHA256SUMS.sig'].includes(file.name)) {
      throw new Error(`Unexpected release entry: ${file.name}`);
    }
  }
  const hashes = buildChecksums(directory);
  if (mode === 'record') {
    fs.writeFileSync(reference, hashes, { flag: 'wx' });
  } else if (mode !== 'verify' || fs.readFileSync(reference, 'utf8') !== hashes) {
    throw new Error('Restored files differ from the checked release inventory');
  }
}
if (require.main === module) {
  if (process.argv[2] === 'record') fs.mkdirSync('checked');
  inventory(process.argv[2]);
}
// A preparation can outlive one of its platform artifacts. Rebuild in that case.
const platforms = [
  'platform-windows-x64-nsis-setup',
  'platform-windows-arm64-nsis-setup',
  'platform-windows-x64-portable',
  'platform-linux-x64',
  'platform-linux-arm64',
  'platform-macos',
];
function completePlatforms(artifacts) {
  const bundles = artifacts.filter((a) => a.name.startsWith('platform-'));
  return (
    bundles.length === platforms.length &&
    platforms.every((name) =>
      bundles.some(
        (a) =>
          a.name === name &&
          a.expired === false &&
          Number.isSafeInteger(a.id) &&
          /^sha256:[a-f0-9]{64}$/.test(a.digest)
      )
    )
  );
}
module.exports = { inventory, platforms, completePlatforms };
