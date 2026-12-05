import 'package:flutter/foundation.dart';
import 'package:dio/dio.dart';

/// Logs the method, path, and status only. Bodies and headers are omitted
/// so passwords and tokens cannot reach the console.
class RedactingLogInterceptor extends Interceptor {
  @override
  void onRequest(RequestOptions options, RequestInterceptorHandler handler) {
    if (kDebugMode) {
      debugPrint('HTTP ${options.method} ${options.uri.path}');
    }
    handler.next(options);
  }

  @override
  void onResponse(Response<dynamic> response, ResponseInterceptorHandler handler) {
    if (kDebugMode) {
      debugPrint('HTTP ${response.statusCode} ${response.requestOptions.uri.path}');
    }
    handler.next(response);
  }

  @override
  void onError(DioException err, ErrorInterceptorHandler handler) {
    if (kDebugMode) {
      final status = err.response?.statusCode;
      debugPrint('HTTP ${status ?? err.type.name} ${err.requestOptions.uri.path}');
    }
    handler.next(err);
  }
}
