import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import '../constants/storage_keys.dart';
import 'token_storage.dart';

class SecureTokenStorage implements TokenStorage {
  SecureTokenStorage([FlutterSecureStorage? storage])
    : _storage = storage ?? const FlutterSecureStorage();

  final FlutterSecureStorage _storage;

  @override
  Future<StoredSession?> read() async {
    final access = await _storage.read(key: StorageKeys.accessToken);
    if (access == null || access.isEmpty) {
      return null;
    }
    final refresh = await _storage.read(key: StorageKeys.refreshToken);
    return StoredSession(
      accessToken: access,
      refreshToken: refresh == null || refresh.isEmpty ? null : refresh,
    );
  }

  @override
  Future<void> write(StoredSession session) async {
    await _storage.write(
      key: StorageKeys.accessToken,
      value: session.accessToken,
    );
    final refresh = session.refreshToken;
    if (refresh == null || refresh.isEmpty) {
      await _storage.delete(key: StorageKeys.refreshToken);
    } else {
      await _storage.write(key: StorageKeys.refreshToken, value: refresh);
    }
  }

  @override
  Future<void> clear() async {
    await _storage.delete(key: StorageKeys.accessToken);
    await _storage.delete(key: StorageKeys.refreshToken);
  }
}
