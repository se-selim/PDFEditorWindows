// Store packages carry this marker in their packaged package.json. It also
// covers sideloaded certification builds, where process.windowsStore may be false.
function isStorePackage() {
  return process.windowsStore === true || require('../package.json').distributionChannel === 'microsoft-store';
}

module.exports = { isStorePackage };
