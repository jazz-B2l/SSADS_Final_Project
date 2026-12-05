import '../../../../core/network/json_parse.dart';
import '../../../../core/utils/money.dart';

class BankAccount implements MoneyAccount {
  const BankAccount({
    required this.accountId,
    required this.accountNumber,
    required this.accountType,
    required this.currency,
    required this.balance,
    required this.status,
    required this.openedAt,
  });

  final int accountId;
  final String accountNumber;
  final String accountType;
  @override
  final String currency;
  @override
  final String balance;
  @override
  final String status;
  final DateTime openedAt;

  factory BankAccount.fromJson(Map<String, dynamic> json) {
    return BankAccount(
      accountId: readInt(json, 'account_id'),
      accountNumber: readString(json, 'account_number'),
      accountType: readString(json, 'account_type'),
      currency: readString(json, 'currency').toUpperCase(),
      balance: readAmount(json, 'balance'),
      status: readString(json, 'status'),
      openedAt: readDate(json, 'opened_at'),
    );
  }
}
