/// Paths used by the customer application.
///
/// Confirmed by the backend rate limiter:
/// - [login]
/// - [refresh]
///
/// The customer resource paths match the existing banking service, but the
/// FastAPI router that exposes them is not in this repository yet. Change only
/// this file if the mounted paths differ.
abstract final class ApiEndpoints {
  static const login = '/api/v1/auth/customer/login';
  static const refresh = '/api/v1/auth/refresh';
  static const profile = '/api/v1/customer/profile';
  static const accounts = '/api/v1/customer/accounts';
  static const transactions = '/api/v1/customer/transactions';
  static const transfers = '/api/v1/customer/transfers';

  static String account(int accountId) =>
      '/api/v1/customer/accounts/$accountId';
}
