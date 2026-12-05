import 'package:flutter/material.dart';

import '../../../../core/theme/app_theme.dart';
import '../../../../core/utils/format.dart';
import '../../../../core/utils/money.dart';
import '../../domain/models/bank_transaction.dart';

class TransactionTile extends StatelessWidget {
  const TransactionTile({
    super.key,
    required this.transaction,
    this.onTap,
  });

  final BankTransaction transaction;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final incoming = isIncomingTransaction(transaction.txType);
    final color = incoming ? AppTheme.green : AppTheme.danger;
    final sign = incoming ? '+' : '-';
    return ListTile(
      key: Key('transaction_${transaction.transactionId}'),
      onTap: onTap,
      contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
      title: Text(transactionTypeLabel(transaction.txType)),
      subtitle: Text(
        '${formatWhen(transaction.createdAt)} · ${titleLabel(transaction.status)}',
      ),
      trailing: Text(
        '$sign${formatAmount(transaction.amount)}',
        style: TextStyle(color: color, fontWeight: FontWeight.w700),
      ),
    );
  }
}
