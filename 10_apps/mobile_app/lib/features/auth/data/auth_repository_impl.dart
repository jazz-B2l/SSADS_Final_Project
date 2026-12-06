import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/errors/api_exception.dart';
import '../../../core/network/api_client.dart';
import '../../../core/network/api_endpoints.dart';
import '../../../core/network/dio_provider.dart';
import '../../../core/network/json_parse.dart';
import '../../../core/utils/money.dart';
import '../domain/auth_repository.dart';
import '../domain/models/auth_tokens.dart';
import '../domain/models/customer_profile.dart';

class AuthRepositoryImpl implements AuthRepository {
  AuthRepositoryImpl(this._client);

  final ApiClient _client;

  @override
  Future<AuthTokens> login({
    required String email,
    required String password,
    String? totpCode,
  }) async {
    final body = <String, dynamic>{
      'email': email.trim(),
      'password': password,
    };
    final code = totpCode?.trim();
    if (code != null && code.isNotEmpty) {
      body['totp_code'] = code;
    }
    final data = await _client.post(ApiEndpoints.login, body, skipAuth: true);
    final AuthTokens tokens;
    try {
      tokens = AuthTokens.fromJson(asJsonMap(data));
    } on FormatException {
      throw unexpectedResponse();
    }
    if (tokens.actorType != 'customer') {
      throw const ApiException(
        kind: ApiFailureKind.forbidden,
        message: 'This application is for bank customers.',
      );
    }
    return tokens;
  }

  @override
  Future<void> register({
    required String fullName,
    required String email,
    required String password,
  }) async {
    await _client.post(
      ApiEndpoints.register,
      {
        'full_name': fullName.trim(),
        'email': email.trim(),
        'password': password,
        'role': 'customer',
      },
      skipAuth: true,
    );
  }

  @override
  Future<CustomerProfile> profile() async {
    try {
      final data = await _client.get(ApiEndpoints.profile);
      return CustomerProfile.fromJson(asJsonMap(data));
    } on FormatException {
      throw unexpectedResponse();
    }
  }
}

final authRepositoryProvider = Provider<AuthRepository>((ref) {
  return AuthRepositoryImpl(ref.watch(apiClientProvider));
});
