/// FastAPI routes served by `10_apps/backend_api/app/main.py`.
abstract final class ApiEndpoints {
  static const login = '/api/v1/auth/customer/login';
  static const register = '/api/v1/auth/register';
  static const logout = '/api/v1/auth/logout';
  static const refresh = '/api/v1/auth/refresh';
  static const profile = '/api/v1/customer/profile';
  static const accounts = '/api/v1/customer/accounts';
  static const transactions = '/api/v1/customer/transactions';
  static const transfers = '/api/v1/customer/transfers';

  static String account(int accountId) =>
      '/api/v1/customer/accounts/$accountId';
}
