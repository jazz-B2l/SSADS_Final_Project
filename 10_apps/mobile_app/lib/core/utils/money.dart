import '../errors/api_exception.dart';

/// Decimal amounts kept as minor units so currencies are never added as doubles.
abstract final class MoneyMath {
  static int? minorUnits(String amount) {
    final trimmed = amount.trim();
    final match = RegExp(r'^(-?)(\d+)(?:\.(\d{1,2}))?$').firstMatch(trimmed);
    if (match == null) {
      return null;
    }
    final negative = match.group(1) == '-';
    final whole = int.tryParse(match.group(2)!);
    if (whole == null) {
      return null;
    }
    final fraction = (match.group(3) ?? '').padRight(2, '0');
    final minor = whole * 100 + int.parse(fraction);
    return negative ? -minor : minor;
  }

  static String formatMinor(int minor) {
    final sign = minor < 0 ? '-' : '';
    final value = minor.abs();
    final whole = value ~/ 100;
    final fraction = (value % 100).toString().padLeft(2, '0');
    return '$sign$whole.$fraction';
  }

  /// Sums only active accounts, with one total per currency code.
  static Map<String, String> availableTotals(List<MoneyAccount> accounts) {
    final totals = <String, int>{};
    for (final account in accounts) {
      if (account.status.toLowerCase() != 'active') {
        continue;
      }
      final minor = minorUnits(account.balance);
      if (minor == null) {
        continue;
      }
      final currency = account.currency.trim().toUpperCase();
      if (currency.isEmpty) {
        continue;
      }
      totals.update(currency, (value) => value + minor, ifAbsent: () => minor);
    }
    return {
      for (final entry in totals.entries) entry.key: formatMinor(entry.value),
    };
  }
}

abstract interface class MoneyAccount {
  String get balance;
  String get currency;
  String get status;
}

String formatAmount(String amount) {
  final minor = MoneyMath.minorUnits(amount);
  final normalized = minor == null ? amount : MoneyMath.formatMinor(minor);
  return _groupThousands(normalized);
}

String formatMoney(String amount, String currency) {
  return '${formatAmount(amount)} ${currency.trim().toUpperCase()}';
}

String _groupThousands(String amount) {
  final negative = amount.startsWith('-');
  final plain = negative ? amount.substring(1) : amount;
  final parts = plain.split('.');
  final whole = parts.first;
  final buffer = StringBuffer();
  for (var index = 0; index < whole.length; index++) {
    final remaining = whole.length - index;
    if (index > 0 && remaining % 3 == 0) {
      buffer.write(',');
    }
    buffer.write(whole[index]);
  }
  if (parts.length > 1) {
    buffer.write('.${parts[1]}');
  }
  return negative ? '-$buffer' : buffer.toString();
}

/// Customer-facing labels. Unknown codes stay generic.
String transactionTypeLabel(String type) {
  switch (type) {
    case 'deposit':
      return 'Deposit';
    case 'withdrawal':
      return 'Withdrawal';
    case 'transfer_in':
      return 'Transfer in';
    case 'transfer_out':
      return 'Transfer out';
    default:
      return 'Transaction';
  }
}

bool isIncomingTransaction(String type) {
  return type == 'deposit' || type == 'transfer_in';
}

String titleLabel(String value) {
  if (value.trim().isEmpty) {
    return value;
  }
  return value
      .split('_')
      .where((part) => part.isNotEmpty)
      .map((part) => '${part[0].toUpperCase()}${part.substring(1)}')
      .join(' ');
}

ApiException unexpectedResponse() {
  return const ApiException(
    kind: ApiFailureKind.unexpected,
    message: 'The bank returned an unexpected response.',
  );
}
