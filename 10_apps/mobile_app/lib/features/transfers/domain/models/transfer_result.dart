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

  factory TransferResult.fromJson(
    Map<String, dynamic> json, {
    String? fallbackSourceAccount,
    String? fallbackDestinationAccount,
  }) {
    final outIdRaw = json['transfer_out_id'];
    final inIdRaw = json['transfer_in_id'];
    final sourceRaw = json['source_account_number'] ?? json['from_account'];
    final destRaw = json['destination_account_number'] ?? json['to_account'];
    final sourceBalRaw = json['source_balance'];
    final currencyRaw = json['currency'];

    return TransferResult(
      transferOutId: outIdRaw is int ? outIdRaw : int.tryParse('$outIdRaw') ?? 0,
      transferInId: inIdRaw is int ? inIdRaw : int.tryParse('$inIdRaw') ?? 0,
      sourceAccountNumber: sourceRaw != null && '$sourceRaw'.trim().isNotEmpty
          ? '$sourceRaw'.trim()
          : (fallbackSourceAccount ?? ''),
      destinationAccountNumber: destRaw != null && '$destRaw'.trim().isNotEmpty
          ? '$destRaw'.trim()
          : (fallbackDestinationAccount ?? ''),
      amount: readAmount(json, 'amount'),
      currency: currencyRaw is String && currencyRaw.trim().isNotEmpty
          ? currencyRaw.trim().toUpperCase()
          : 'DZD',
      sourceBalance: sourceBalRaw != null && '$sourceBalRaw'.trim().isNotEmpty
          ? readAmount(json, 'source_balance')
          : '0.00',
      replayed: json['replayed'] == true,
    );
  }
}
