import 'package:dio/dio.dart';

import '../../../features/auth/domain/models/auth_tokens.dart';
import '../api_endpoints.dart';
import '../json_parse.dart';
import '../../security/session_signals.dart';
import '../../security/token_storage.dart';

/// Adds the bearer token and retries one request after a refresh.
///
/// A failed refresh clears the stored tokens and ends the session. The
/// original request is not sent again after that.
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
    if (!unauthorized || skip) {
      handler.next(err);
      return;
    }
    if (err.requestOptions.extra['retried'] == true) {
      await _expire();
      handler.next(err);
      return;
    }
    final session = await storage.read();
    final refresh = session?.refreshToken;
    if (refresh == null || refresh.length < 20) {
      await _expire();
      handler.next(err);
      return;
    }
    try {
      final response = await refreshDio.post<Object>(
        ApiEndpoints.refresh,
        data: {'refresh_token': refresh},
      );
      final tokens = AuthTokens.fromJson(asJsonMap(response.data));
      if (tokens.actorType != 'customer' || tokens.accessToken.isEmpty) {
        throw const FormatException('Unexpected refresh response.');
      }
      await storage.write(
        StoredSession(
          accessToken: tokens.accessToken,
          refreshToken: tokens.refreshToken ?? refresh,
        ),
      );
      final request = err.requestOptions;
      request.extra['retried'] = true;
      request.headers['Authorization'] = 'Bearer ${tokens.accessToken}';
      final replay = await dio.fetch<Object>(request);
      handler.resolve(replay);
    } catch (_) {
      await _expire();
      handler.next(err);
    }
  }

  Future<void> _expire() async {
    await storage.clear();
    signals.notifyExpired();
  }
}
