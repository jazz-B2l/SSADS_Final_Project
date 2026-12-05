import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../../core/errors/api_exception.dart';
import '../../../../core/utils/format.dart';
import '../../../../core/utils/money.dart';
import '../../../../core/widgets/empty_view.dart';
import '../../../../core/widgets/error_view.dart';
import '../../../auth/presentation/viewmodels/session_controller.dart';
import '../../domain/models/bank_transaction.dart';
import '../viewmodels/transaction_history_controller.dart';
import '../widgets/transaction_tile.dart';

class TransactionsScreen extends ConsumerWidget {
  const TransactionsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final session = ref.watch(sessionProvider);
    if (session is SessionLoading) {
      return const Center(child: CircularProgressIndicator(key: Key('transactions_loading')));
    }
    final history = ref.watch(transactionHistoryProvider);
    final filter = ref.watch(transactionFilterProvider);
    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
          child: DropdownButtonFormField<String?>(
            key: const Key('transaction_filter'),
            value: filter.txType,
            decoration: const InputDecoration(labelText: 'Type'),
            items: const [
              DropdownMenuItem(value: null, child: Text('All types')),
              DropdownMenuItem(value: 'deposit', child: Text('Deposit')),
              DropdownMenuItem(value: 'withdrawal', child: Text('Withdrawal')),
              DropdownMenuItem(value: 'transfer_in', child: Text('Transfer in')),
              DropdownMenuItem(value: 'transfer_out', child: Text('Transfer out')),
            ],
            onChanged: (value) {
              ref.read(transactionFilterProvider.notifier).setType(value);
            },
          ),
        ),
        Expanded(
          child: history.when(
            loading: () => const Center(
              child: CircularProgressIndicator(key: Key('transactions_loading')),
            ),
            error: (error, _) => ErrorView(
              message: customerMessage(error),
              onRetry: () => ref.invalidate(transactionHistoryProvider),
            ),
            data: (data) {
              if (data.items.isEmpty) {
                return const EmptyView(message: 'No transactions match this view.');
              }
              return RefreshIndicator(
                onRefresh: () async {
                  ref.invalidate(transactionHistoryProvider);
                  await ref.read(transactionHistoryProvider.future);
                },
                child: ListView.builder(
                  key: const Key('transaction_list'),
                  physics: const AlwaysScrollableScrollPhysics(),
                  itemCount: data.items.length + 1,
                  itemBuilder: (context, index) {
                    if (index == data.items.length) {
                      return _Footer(data: data);
                    }
                    final transaction = data.items[index];
                    return TransactionTile(
                      transaction: transaction,
                      onTap: () {
                        ref.read(selectedTransactionProvider.notifier).select(transaction);
                        context.push('/transactions/${transaction.transactionId}');
                      },
                    );
                  },
                ),
              );
            },
          ),
        ),
      ],
    );
  }
}

class _Footer extends ConsumerWidget {
  const _Footer({required this.data});

  final TransactionHistoryState data;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    if (data.loadMoreError != null) {
      return Padding(
        padding: const EdgeInsets.all(16),
        child: Text(data.loadMoreError!, textAlign: TextAlign.center),
      );
    }
    if (!data.hasMore) {
      return const SizedBox(height: 24);
    }
    return Padding(
      padding: const EdgeInsets.all(16),
      child: OutlinedButton(
        onPressed: data.loadingMore
            ? null
            : () => ref.read(transactionHistoryProvider.notifier).loadMore(),
        child: Text(data.loadingMore ? 'Loading...' : 'Load more'),
      ),
    );
  }
}

class TransactionDetailScreen extends ConsumerWidget {
  const TransactionDetailScreen({super.key, required this.transactionId});

  final int transactionId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final selected = ref.watch(selectedTransactionProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('Transaction')),
      body: selected == null || selected.transactionId != transactionId
          ? const EmptyView(
              message: 'Open this transaction from the list. The bank does not expose a separate transaction lookup.',
            )
          : _Detail(transaction: selected),
    );
  }
}

class _Detail extends StatelessWidget {
  const _Detail({required this.transaction});

  final BankTransaction transaction;

  @override
  Widget build(BuildContext context) {
    final incoming = isIncomingTransaction(transaction.txType);
    return ListView(
      padding: const EdgeInsets.all(20),
      children: [
        Text(
          transactionTypeLabel(transaction.txType),
          style: Theme.of(context).textTheme.headlineSmall?.copyWith(
            color: incoming ? Colors.green.shade800 : Theme.of(context).colorScheme.error,
          ),
        ),
        const SizedBox(height: 12),
        Text(formatAmount(transaction.amount), style: Theme.of(context).textTheme.headlineMedium),
        const SizedBox(height: 20),
        _Line('Status', titleLabel(transaction.status)),
        _Line('Date', formatWhen(transaction.createdAt)),
        _Line('Account', 'Account ${transaction.accountId}'),
        Text('Balance after ${formatAmount(transaction.balanceAfter)}'),
        if (transaction.counterpartAccountId != null)
          _Line('Counterparty account', 'Account ${transaction.counterpartAccountId}'),
      ],
    );
  }
}

class _Line extends StatelessWidget {
  const _Line(this.label, this.value);

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(label, style: Theme.of(context).textTheme.labelLarge),
          const SizedBox(height: 4),
          Text(value),
        ],
      ),
    );
  }
}
