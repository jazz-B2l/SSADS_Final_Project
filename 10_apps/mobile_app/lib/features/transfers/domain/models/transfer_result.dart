import '../../../../core/network/json_parse.dart';

class TransferResult {
  const TransferResult({
    required this.transferOutId,
    required this.transferInId,
    required this.sourceAccountNumber,
    required this.destinationAccountNumber,
    required this.amount,
    required this.currency,
    required this.sourceBalance,
    required this.replayed,
  });

  final int transferOutId;
  final int transferInId;
  final String sourceAccountNumber;
  final String destinationAccountNumber;
  final String amount;
  final String currency;
  final String sourceBalance;
  final bool replayed;

  factory TransferResult.fromJson(Map<String, dynamic> json) {
    return TransferResult(
      transferOutId: readInt(json, 'transfer_out_id'),
      transferInId: readInt(json, 'transfer_in_id'),
      sourceAccountNumber: readString(json, 'source_account_number'),
      destinationAccountNumber: readString(json, 'destination_account_number'),
      amount: readAmount(json, 'amount'),
      currency: readString(json, 'currency').toUpperCase(),
      sourceBalance: readAmount(json, 'source_balance'),
      replayed: readBool(json, 'replayed'),
    );
  }
}
