import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../../core/utils/account_mask.dart';
import '../../../../core/utils/format.dart';
import '../../../../core/utils/money.dart';
import '../../../../core/widgets/empty_view.dart';
import '../../../../core/widgets/error_view.dart';
import '../../../auth/presentation/viewmodels/session_controller.dart';
import '../../domain/models/bank_account.dart';
import '../viewmodels/accounts_controller.dart';

class AccountsScreen extends ConsumerWidget {
  const AccountsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final session = ref.watch(sessionProvider);
    if (session is SessionLoading) {
      return const Center(child: CircularProgressIndicator(key: Key('accounts_loading')));
    }
    final accounts = ref.watch(accountsProvider);
    return accounts.when(
      loading: () => const Center(child: CircularProgressIndicator(key: Key('accounts_loading'))),
      error: (error, _) => ErrorView(
        message: messageOf(error),
        onRetry: () => ref.invalidate(accountsProvider),
      ),
      data: (items) {
        if (items.isEmpty) {
          return const EmptyView(message: 'No accounts were returned for this customer.');
        }
        return RefreshIndicator(
          onRefresh: () => ref.read(accountsProvider.notifier).refresh(),
          child: ListView.separated(
            key: const Key('account_list'),
            physics: const AlwaysScrollableScrollPhysics(),
            padding: const EdgeInsets.all(16),
            itemCount: items.length,
            separatorBuilder: (_, _) => const SizedBox(height: 12),
            itemBuilder: (context, index) {
              final account = items[index];
              return Card(
                child: ListTile(
                  key: Key('account_${account.accountId}'),
                  title: Text(titleLabel(account.accountType)),
                  subtitle: Text(maskAccountNumber(account.accountNumber)),
                  trailing: Text(formatMoney(account.balance, account.currency)),
                  onTap: () => context.push('/accounts/${account.accountId}'),
                ),
              );
            },
          ),
        );
      },
    );
  }
}

class AccountDetailScreen extends ConsumerWidget {
  const AccountDetailScreen({super.key, required this.accountId});

  final int accountId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final account = ref.watch(accountDetailProvider(accountId));
    return Scaffold(
      appBar: AppBar(title: const Text('Account')),
      body: account.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (error, _) => ErrorView(
          message: messageOf(error),
          onRetry: () => ref.invalidate(accountDetailProvider(accountId)),
        ),
        data: (item) => _AccountDetail(account: item),
      ),
    );
  }
}

class _AccountDetail extends StatelessWidget {
  const _AccountDetail({required this.account});

  final BankAccount account;

  @override
  Widget build(BuildContext context) {
    return ListView(
      padding: const EdgeInsets.all(20),
      children: [
        _Row(label: 'Account number', value: maskAccountNumber(account.accountNumber)),
        _Row(label: 'Account type', value: titleLabel(account.accountType)),
        _Row(label: 'Balance', value: formatMoney(account.balance, account.currency)),
        _Row(label: 'Currency', value: account.currency),
        _Row(label: 'Status', value: titleLabel(account.status)),
        _Row(label: 'Opened', value: formatWhen(account.openedAt)),
        const SizedBox(height: 24),
        FilledButton(
          onPressed: () => context.push('/transfer?accountId=${account.accountId}'),
          child: const Text('Transfer from this account'),
        ),
      ],
    );
  }
}

class _Row extends StatelessWidget {
  const _Row({required this.label, required this.value});

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(label, style: Theme.of(context).textTheme.labelLarge),
          const SizedBox(height: 4),
          Text(value, style: Theme.of(context).textTheme.titleMedium),
        ],
      ),
    );
  }
}
