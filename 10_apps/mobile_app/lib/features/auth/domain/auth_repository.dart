import 'models/auth_tokens.dart';
import 'models/customer_profile.dart';

abstract interface class AuthRepository {
  Future<AuthTokens> login({
    required String email,
    required String password,
    String? totpCode,
  });

  Future<void> register({
    required String fullName,
    required String email,
    required String password,
  });

  Future<CustomerProfile> profile();
}
