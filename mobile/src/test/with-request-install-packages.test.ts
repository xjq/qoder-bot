// D407 (Issue #27): the local config plugin must inject exactly REQUEST_INSTALL_PACKAGES,
// idempotently, without touching other permissions or hand-editing prebuild output.
import plugin from '../../plugins/with-request-install-packages';

const register = plugin as unknown as (config: { name: string; slug: string }) => ModConfig;
const PERMISSION = 'android.permission.REQUEST_INSTALL_PACKAGES';

type UsesPermission = { $: { 'android:name': string } };
interface ModConfig {
  name: string;
  slug: string;
  mods?: { android?: { manifest?: (cfg: unknown) => Promise<ModConfig> } };
  modResults?: { manifest: { 'uses-permission'?: UsesPermission[] } };
  modRequest?: Record<string, unknown>;
}

// Register the plugin, then run its android.manifest mod against a synthetic manifest.
// withAndroidManifest mods are async and expect a modRequest; the noop nextMod is injected
// by the config-plugins runtime, so an empty modRequest is sufficient here.
async function runManifestMod(manifest: { 'uses-permission'?: UsesPermission[] }): Promise<UsesPermission[]> {
  const registered = register({ name: 'QoderBot', slug: 'qoder-bot' });
  const mod = registered.mods?.android?.manifest;
  expect(typeof mod).toBe('function');
  const output = await mod!({
    name: 'QoderBot',
    slug: 'qoder-bot',
    modRequest: {},
    modResults: { manifest },
  });
  return output.modResults?.manifest['uses-permission'] ?? [];
}

test('空清单注入唯一 REQUEST_INSTALL_PACKAGES 权限', async () => {
  await expect(runManifestMod({})).resolves.toEqual([{ $: { 'android:name': PERMISSION } }]);
});

test('已存在该权限时幂等不重复注入', async () => {
  const permissions = await runManifestMod({ 'uses-permission': [{ $: { 'android:name': PERMISSION } }] });
  expect(permissions).toHaveLength(1);
});

test('保留既有权限且只追加这一项', async () => {
  const permissions = await runManifestMod({ 'uses-permission': [{ $: { 'android:name': 'android.permission.INTERNET' } }] });
  expect(permissions).toEqual([
    { $: { 'android:name': 'android.permission.INTERNET' } },
    { $: { 'android:name': PERMISSION } },
  ]);
});