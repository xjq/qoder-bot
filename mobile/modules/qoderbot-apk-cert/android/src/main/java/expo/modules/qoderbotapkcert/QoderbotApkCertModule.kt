package expo.modules.qoderbotapkcert

import android.content.pm.PackageManager
import android.content.pm.Signature
import android.net.Uri
import android.os.Build
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.security.MessageDigest

// D407 (Issue #27): SHA-256 fingerprint of a downloaded APK's signing certificate.
// Reads only the given archive file; never inspects installed packages.
// Fail-closed: unreadable archive, missing signing info, or multiple signers all reject,
// so a test-signed or tampered package can never reach the install handoff.
class QoderbotApkCertModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("QoderbotApkCert")

    AsyncFunction("apkCertSha256") { path: String ->
      val context = appContext.reactContext
        ?: throw IllegalStateException("Android context is unavailable")
      // The controller builds destPath from Paths.cache.uri, so accept file:// URIs
      // as well as plain filesystem paths.
      val filePath = if (path.startsWith("file://")) {
        Uri.parse(path).path ?: throw IllegalArgumentException("Invalid file URI: cannot resolve a filesystem path")
      } else {
        path
      }
      val packageManager = context.packageManager
      val archiveInfo = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        packageManager.getPackageArchiveInfo(filePath, PackageManager.GET_SIGNING_CERTIFICATES)
      } else {
        @Suppress("DEPRECATION")
        packageManager.getPackageArchiveInfo(filePath, PackageManager.GET_SIGNATURES)
      } ?: throw IllegalStateException("Unable to read the APK archive signing info")

      val signatures: Array<Signature> = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        val signingInfo = archiveInfo.signingInfo
          ?: throw IllegalStateException("APK signing info is missing")
        if (signingInfo.hasMultipleSigners()) {
          throw IllegalStateException("APK has multiple signers; refusing to fingerprint")
        }
        signingInfo.apkContentsSigners
          ?: throw IllegalStateException("APK signing info is missing")
      } else {
        @Suppress("DEPRECATION")
        archiveInfo.signatures
          ?: throw IllegalStateException("APK signing info is missing")
      }
      if (signatures.size != 1) {
        throw IllegalStateException("APK must carry exactly one signing certificate")
      }
      val digest = MessageDigest.getInstance("SHA-256").digest(signatures[0].toByteArray())
      digest.joinToString("") { byte -> "%02x".format(byte.toInt() and 0xff) }
    }
  }
}