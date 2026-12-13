// Issue #24: pin the iOS app-link config contract — identity, scripts, and no new permissions.
import appJson from '../../app.json';
import pkgJson from '../../package.json';

const appConfig = appJson.expo;
const scripts = pkgJson.scripts;

describe('iOS app link configuration', () => {
  it('uses the approved bundle identity and stays iPhone-only in portrait', () => {
    expect(appConfig.ios.bundleIdentifier).toBe('com.qoderbot.mobile');
    expect(appConfig.ios.bundleIdentifier).toBe(appConfig.android.package);
    expect(appConfig.ios.supportsTablet).toBe(false);
    expect(appConfig.orientation).toBe('portrait');
  });

  it('adds iOS entry scripts without changing the Android ones', () => {
    expect(scripts.ios).toBe('expo run:ios');
    expect(scripts['prebuild:ios']).toBe('expo prebuild --platform ios');
    expect(scripts['export:ios']).toBe('expo export --platform ios --output-dir build/export');
    expect(scripts.android).toBe('expo run:android');
    expect(scripts['prebuild:android']).toBe('expo prebuild --platform android');
    expect(scripts['export:android']).toBe('expo export --platform android --output-dir build/export');
  });

  it('declares no extra iOS permissions or ATS exceptions', () => {
    expect(Object.keys(appConfig.ios).sort()).toEqual(['bundleIdentifier', 'supportsTablet']);
  });
});