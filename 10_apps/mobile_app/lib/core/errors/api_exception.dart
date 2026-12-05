enum ApiFailureKind {
  network,
  timeout,
  badRequest,
  unauthorized,
  forbidden,
  notFound,
  conflict,
  validation,
  rateLimited,
  server,
  unexpected,
  certificate,
}

/// Customer-safe API failure. [message] never includes a stack trace or SQL.
class ApiException implements Exception {
  const ApiException({
    required this.kind,
    required this.message,
    this.statusCode,
    this.uncertain = false,
  });

  final ApiFailureKind kind;
  final String message;
  final int? statusCode;

  /// True when the client cannot know whether a write reached the server.
  final bool uncertain;

  @override
  String toString() => message;
}

String customerMessage(Object error) {
  if (error is ApiException) {
    return error.message;
  }
  return 'The bank returned an unexpected response.';
}
