/// Paths relative to the Flask API base URL (`http://10.0.2.2:5002/api` or
/// `http://127.0.0.1:5002/api`).
abstract final class ApiEndpoints {
  static const login = '/login';
  static const logout = '/logout';
  static const profile = '/customer/profile';
  static const accounts = '/accounts';
  static const transactions = '/transactions';
  static const transfers = '/transfer';

  static String account(int accountId) => '/accounts/$accountId/transactions';
}
