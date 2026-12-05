import '../../../../core/network/json_parse.dart';

class BankTransaction {
  const BankTransaction({
    required this.transactionId,
    required this.accountId,
    required this.counterpartAccountId,
    required this.txType,
    required this.amount,
    required this.balanceAfter,
    required this.status,
    required this.createdAt,
  });

  final int transactionId;
  final int accountId;
  final int? counterpartAccountId;
  final String txType;
  final String amount;
  final String balanceAfter;
  final String status;
  final DateTime createdAt;

  factory BankTransaction.fromJson(Map<String, dynamic> json) {
    final counterpart = json['counterpart_account_id'];
    return BankTransaction(
      transactionId: readInt(json, 'transaction_id'),
      accountId: readInt(json, 'account_id'),
      counterpartAccountId: counterpart == null ? null : readInt(json, 'counterpart_account_id'),
      txType: readString(json, 'tx_type'),
      amount: readAmount(json, 'amount'),
      balanceAfter: readAmount(json, 'balance_after'),
      status: readString(json, 'status'),
      createdAt: readDate(json, 'created_at'),
    );
  }
}
