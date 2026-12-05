import 'package:dio/dio.dart';
import 'package:dio/io.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../config/app_config.dart';
import '../security/certificate_pinning.dart';
import '../security/secure_token_storage.dart';
import '../security/session_signals.dart';
import '../security/token_storage.dart';
import 'api_client.dart';
import 'interceptors/auth_interceptor.dart';
import 'interceptors/redacting_log_interceptor.dart';

final appConfigProvider = Provider<AppConfig>((ref) {
  throw StateError('AppConfig must be provided at startup.');
});

final tokenStorageProvider = Provider<TokenStorage>((ref) {
  return SecureTokenStorage();
});

final sessionSignalsProvider = Provider<SessionSignals>((ref) {
  final signals = SessionSignals();
  ref.onDispose(signals.close);
  return signals;
});

final dioProvider = Provider<Dio>((ref) {
  final config = ref.watch(appConfigProvider);
  final storage = ref.watch(tokenStorageProvider);
  final signals = ref.watch(sessionSignalsProvider);
  final dio = buildDio(config);
  final refreshDio = buildDio(config);
  dio.interceptors.add(
    AuthInterceptor(
      dio: dio,
      refreshDio: refreshDio,
      storage: storage,
      signals: signals,
    ),
  );
  if (kDebugMode) {
    dio.interceptors.add(RedactingLogInterceptor());
  }
  ref.onDispose(dio.close);
  ref.onDispose(refreshDio.close);
  return dio;
});

final apiClientProvider = Provider<ApiClient>((ref) {
  return ApiClient(ref.watch(dioProvider));
});

Dio buildDio(AppConfig config) {
  final dio = Dio(
    BaseOptions(
      baseUrl: config.apiBaseUrl,
      connectTimeout: const Duration(seconds: 15),
      receiveTimeout: const Duration(seconds: 20),
      sendTimeout: const Duration(seconds: 15),
      headers: const {
        'Accept': 'application/json',
        'Content-Type': 'application/json',
      },
      responseType: ResponseType.json,
    ),
  );
  dio.httpClientAdapter = IOHttpClientAdapter(
    validateCertificate: config.pinningActive
        ? (certificate, host, port) =>
              CertificatePinning.approve(certificate, config.certificatePins)
        : null,
  );
  return dio;
}
