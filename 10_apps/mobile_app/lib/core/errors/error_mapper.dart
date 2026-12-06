import 'package:dio/dio.dart';

import 'api_exception.dart';

/// Maps transport and HTTP failures to a short customer-facing message.
abstract final class ErrorMapper {
  static ApiException fromDio(DioException error) {
    switch (error.type) {
      case DioExceptionType.connectionTimeout:
      case DioExceptionType.sendTimeout:
      case DioExceptionType.receiveTimeout:
        return const ApiException(
          kind: ApiFailureKind.timeout,
          message:
              'The bank did not respond in time. If you were sending a transfer, retry the same request. Do not start a new one.',
          uncertain: true,
        );
      case DioExceptionType.connectionError:
        return const ApiException(
          kind: ApiFailureKind.network,
          message:
              'No connection to the bank. If you were sending a transfer, retry the same request after you are back online.',
          uncertain: true,
        );
      case DioExceptionType.badCertificate:
        return const ApiException(
          kind: ApiFailureKind.certificate,
          message:
              'The secure connection to the bank could not be verified.',
        );
      case DioExceptionType.badResponse:
        return _fromStatus(error);
      case DioExceptionType.cancel:
        return const ApiException(
          kind: ApiFailureKind.unexpected,
          message: 'The request was cancelled.',
        );
      case DioExceptionType.unknown:
      case DioExceptionType.transformTimeout:
        return const ApiException(
          kind: ApiFailureKind.unexpected,
          message: 'The bank returned an unexpected response.',
          uncertain: true,
        );
    }
  }

  static ApiException _fromStatus(DioException error) {
    final status = error.response?.statusCode;
    final data = error.response?.data;
    switch (status) {
      case 400:
        return ApiException(
          kind: ApiFailureKind.badRequest,
          statusCode: status,
          message: _detail(data, 'The request could not be accepted.'),
        );
      case 401:
        return ApiException(
          kind: ApiFailureKind.unauthorized,
          statusCode: status,
          message: _detail(
            data,
            'Invalid email, password, or verification code.',
          ),
        );
      case 403:
        return ApiException(
          kind: ApiFailureKind.forbidden,
          statusCode: status,
          message: _detail(data, 'You do not have access to this action.'),
        );
      case 404:
        return ApiException(
          kind: ApiFailureKind.notFound,
          statusCode: status,
          message: _detail(data, 'The requested information was not found.'),
        );
      case 409:
        return ApiException(
          kind: ApiFailureKind.conflict,
          statusCode: status,
          message: _detail(data, 'The request conflicts with an existing operation.'),
        );
      case 422:
        return ApiException(
          kind: ApiFailureKind.validation,
          statusCode: status,
          message: _detail(data, 'Some of the information is not valid.'),
        );
      case 429:
        return ApiException(
          kind: ApiFailureKind.rateLimited,
          statusCode: status,
          message: 'Too many attempts. Wait a moment and try again.',
        );
      default:
        if (status != null && status >= 500) {
          return ApiException(
            kind: ApiFailureKind.server,
            statusCode: status,
            message: 'The bank could not complete this request. Try again later.',
          );
        }
        return ApiException(
          kind: ApiFailureKind.unexpected,
          statusCode: status,
          message: 'The bank returned an unexpected response.',
        );
    }
  }

  static String _detail(Object? data, String fallback) {
    if (data is Map) {
      final raw = data['error'] ?? data['detail'] ?? data['message'];
      if (raw is String && _isSafe(raw)) {
        return raw.trim();
      }
    }
    return fallback;
  }

  static bool _isSafe(String value) {
    final trimmed = value.trim();
    if (trimmed.isEmpty || trimmed.length > 180) {
      return false;
    }
    final lower = trimmed.toLowerCase();
    const blocked = [
      'select ',
      'insert ',
      'update ',
      'delete ',
      'sql',
      'stack',
      'traceback',
      'exception',
      'postgres',
      'syntax',
      'password',
      'token',
    ];
    for (final word in blocked) {
      if (lower.contains(word)) {
        return false;
      }
    }
    return true;
  }
}
