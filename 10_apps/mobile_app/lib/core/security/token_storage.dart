/// Access and refresh tokens. Implementations must use secure storage.
class StoredSession {
  const StoredSession({
    required this.accessToken,
    this.refreshToken,
  });

  final String accessToken;
  final String? refreshToken;
}

abstract interface class TokenStorage {
  Future<StoredSession?> read();

  Future<void> write(StoredSession session);

  Future<void> clear();
}
