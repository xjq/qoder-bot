// D407 (Issue #27): inject only android.permission.REQUEST_INSTALL_PACKAGES so the
// system installer can accept the handed-off APK. No other permission is added.
// Applied through app.json plugins; prebuild-generated files are never hand-edited.
const { withAndroidManifest, createRunOncePlugin } = require('expo/config-plugins');

const PERMISSION = 'android.permission.REQUEST_INSTALL_PACKAGES';

function withRequestInstallPackages(config) {
  return withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults.manifest;
    if (!manifest['uses-permission']) manifest['uses-permission'] = [];
    const present = manifest['uses-permission'].some(
      (entry) => entry.$ && entry.$['android:name'] === PERMISSION,
    );
    if (!present) {
      manifest['uses-permission'].push({ $: { 'android:name': PERMISSION } });
    }
    return cfg;
  });
}

module.exports = createRunOncePlugin(withRequestInstallPackages, 'with-request-install-packages', '1.0.0');