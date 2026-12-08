import { requireNativeModule } from 'expo-modules-core';

interface QoderbotApkCertNativeModule {
  // SHA-256 of the APK signing certificate bytes, lowercase hex.
  // Rejects (fail-closed) on unreadable archive, missing signing info, or multiple signers.
  apkCertSha256(path: string): Promise<string>;
}

export default requireNativeModule<QoderbotApkCertNativeModule>('QoderbotApkCert');