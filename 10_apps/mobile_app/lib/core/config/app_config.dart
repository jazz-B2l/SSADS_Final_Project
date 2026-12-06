/// Runtime configuration supplied with `--dart-define`.
///
/// No production host, certificate, or secret is stored in source.
class AppConfig {
  const AppConfig({
    required this.apiBaseUrl,
    required this.certificatePins,
    required this.allowCleartextLoopback,
  });

  final String apiBaseUrl;

  /// Lower-case SHA-256 hex digests of the leaf certificate DER encoding.
  ///
  /// An empty list means certificate pinning is not active. TLS validation
  /// still uses the platform trust store.
  final List<String> certificatePins;

  final bool allowCleartextLoopback;

  bool get pinningActive => certificatePins.isNotEmpty;

  factory AppConfig.fromEnvironment() {
    // Default points to Android Emulator host loopback (10.0.2.2:5002/api).
    // For Web/Windows lab testing pass:
    // --dart-define=API_BASE_URL=http://127.0.0.1:5002/api
    return AppConfig.parse(
      baseUrl: const String.fromEnvironment(
        'API_BASE_URL',
        defaultValue: 'http://10.0.2.2:5002/api',
      ),
      pinList: const String.fromEnvironment('CERT_PIN_SHA256'),
      allowCleartextLoopback: const bool.fromEnvironment(
        'ALLOW_CLEARTEXT_LOOPBACK',
        defaultValue: true,
      ),
    );
  }

  factory AppConfig.parse({
    required String baseUrl,
    required String pinList,
    required bool allowCleartextLoopback,
  }) {
    final trimmed = baseUrl.trim();
    final uri = Uri.tryParse(trimmed);
    if (uri == null || !uri.hasScheme || uri.host.isEmpty) {
      throw const FormatException('API_BASE_URL must be an absolute URL.');
    }
    if (uri.userInfo.isNotEmpty) {
      throw const FormatException('API_BASE_URL must not contain credentials.');
    }
    final pins = _parsePins(pinList);
    if (uri.scheme == 'http') {
      if (!allowCleartextLoopback || !_localLabHost(uri.host)) {
        throw const FormatException(
          'Cleartext API URLs are refused. Use HTTPS, or set '
          'ALLOW_CLEARTEXT_LOOPBACK for a local lab host.',
        );
      }
      if (pins.isNotEmpty) {
        throw const FormatException(
          'Certificate pins require an HTTPS API URL.',
        );
      }
    } else if (uri.scheme != 'https') {
      throw const FormatException('API_BASE_URL must use HTTPS.');
    }
    return AppConfig(
      apiBaseUrl: trimmed.replaceAll(RegExp(r'/+$'), ''),
      certificatePins: pins,
      allowCleartextLoopback: allowCleartextLoopback,
    );
  }

  static bool _localLabHost(String host) {
    switch (host.toLowerCase()) {
      case 'localhost':
      case '127.0.0.1':
      case '::1':
      case '10.0.2.2':
        return true;
      default:
        return false;
    }
  }

  static List<String> _parsePins(String raw) {
    if (raw.trim().isEmpty) {
      return const [];
    }
    final pins = raw
        .split(',')
        .map((item) => item.trim().toLowerCase().replaceAll(':', ''))
        .where((item) => item.isNotEmpty)
        .toList(growable: false);
    for (final pin in pins) {
      if (!RegExp(r'^[0-9a-f]{64}$').hasMatch(pin)) {
        throw const FormatException(
          'CERT_PIN_SHA256 values must be SHA-256 hex digests of the leaf certificate.',
        );
      }
    }
    return pins;
  }
}
