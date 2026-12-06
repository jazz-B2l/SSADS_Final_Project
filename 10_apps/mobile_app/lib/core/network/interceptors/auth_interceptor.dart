import 'package:dio/dio.dart';

import '../../security/session_signals.dart';
import '../../security/token_storage.dart';

/// Attaches the stored Bearer JWT to outgoing requests and clears secure
/// storage + logs the user out immediately on HTTP 401 Unauthorized.
class AuthInterceptor extends QueuedInterceptor {
  AuthInterceptor({
    required this.dio,
    required this.refreshDio,
    required this.storage,
    required this.signals,
  });

  final Dio dio;
  final Dio refreshDio;
  final TokenStorage storage;
  final SessionSignals signals;

  @override
  void onRequest(
    RequestOptions options,
    RequestInterceptorHandler handler,
  ) async {
    if (options.extra['skipAuth'] == true) {
      handler.next(options);
      return;
    }
    final session = await storage.read();
    if (session != null && session.accessToken.isNotEmpty) {
      options.headers['Authorization'] = 'Bearer ${session.accessToken}';
    }
    handler.next(options);
  }

  @override
  void onError(DioException err, ErrorInterceptorHandler handler) async {
    final unauthorized = err.response?.statusCode == 401;
    final skip = err.requestOptions.extra['skipAuth'] == true;
    if (unauthorized && !skip) {
      await _expire();
    }
    handler.next(err);
  }

  Future<void> _expire() async {
    await storage.clear();
    signals.notifyExpired();
  }
}
