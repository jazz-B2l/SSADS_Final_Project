/// Shows the last four digits of an account number.
String maskAccountNumber(String accountNumber) {
  final digits = accountNumber.trim();
  final suffix = digits.length <= 4 ? digits : digits.substring(digits.length - 4);
  return '************$suffix';
}
