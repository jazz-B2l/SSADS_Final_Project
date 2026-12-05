import 'package:dio/dio.dart';

import '../errors/error_mapper.dart';

/// Shared HTTP gateway. Feature code does not construct its own [Dio].
class ApiClient {
  ApiClient(this._dio);

  final Dio _dio;

  Future<Object?> get(
    String path, {
    Map<String, dynamic>? query,
  }) {
    return _send(
      () => _dio.get<Object>(path, queryParameters: query),
    );
  }

  Future<Object?> post(
    String path,
    Map<String, dynamic> body, {
    bool skipAuth = false,
  }) {
    return _send(
      () => _dio.post<Object>(
        path,
        data: body,
        options: Options(extra: {'skipAuth': skipAuth}),
      ),
    );
  }

  Future<Object?> _send(Future<Response<Object>> Function() call) async {
    try {
      final response = await call();
      return response.data;
    } on DioException catch (error) {
      throw ErrorMapper.fromDio(error);
    }
  }
}
