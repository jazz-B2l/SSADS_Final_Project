import 'dart:io';

import 'package:crypto/crypto.dart';

/// Leaf-certificate pinning on top of normal platform TLS validation.
///
/// Dio calls [approve] only after the platform has already accepted the
/// certificate chain. Returning false rejects the leaf. This class never
/// installs a callback that accepts an otherwise invalid certificate.
abstract final class CertificatePinning {
  static bool approve(X509Certificate? certificate, List<String> pins) {
    if (pins.isEmpty) {
      return true;
    }
    if (certificate == null) {
      return false;
    }
    return pinMatchesDer(certificate.der, pins);
  }

  static bool pinMatchesDer(List<int> der, List<String> pins) {
    final digest = sha256.convert(der).toString();
    return pins.contains(digest);
  }
}
