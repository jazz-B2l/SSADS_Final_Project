import '../../../core/utils/money.dart';

abstract final class TransferValidator {
  static final accountNumber = RegExp(r'^[0-9]{20}$');

  static Map<String, String> validate({
    required String? sourceAccountNumber,
    required String destinationAccountNumber,
    required String amount,
  }) {
    final errors = <String, String>{};
    final source = sourceAccountNumber?.trim() ?? '';
    final destination = destinationAccountNumber.trim();
    if (source.isEmpty) {
      errors['source'] = 'Select an account to transfer from.';
    } else if (!accountNumber.hasMatch(source)) {
      errors['source'] = 'The selected account number is not valid.';
    }
    if (!accountNumber.hasMatch(destination)) {
      errors['destination'] = 'Enter the 20-digit destination account number.';
    } else if (source.isNotEmpty && source == destination) {
      errors['destination'] = 'The source and destination accounts must be different.';
    }
    final minor = MoneyMath.minorUnits(amount.trim());
    if (minor == null) {
      errors['amount'] = 'Enter an amount with at most two decimal places.';
    } else if (minor <= 0) {
      errors['amount'] = 'Amount must be greater than zero.';
    } else if (minor > 100000000000) {
      errors['amount'] = 'Amount exceeds the maximum allowed.';
    }
    return errors;
  }
}
