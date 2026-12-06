import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../../core/utils/account_mask.dart';
import '../../../../core/utils/money.dart';
import '../../../../core/widgets/empty_view.dart';
import '../../../../core/widgets/error_view.dart';
import '../../../../core/widgets/primary_button.dart';
import '../../../accounts/domain/models/bank_account.dart';
import '../../../accounts/presentation/viewmodels/accounts_controller.dart';
import '../../../auth/presentation/viewmodels/session_controller.dart';
import '../../../transactions/presentation/widgets/transaction_tile.dart';
import '../viewmodels/dashboard_controller.dart';

class DashboardScreen extends ConsumerWidget {
  const DashboardScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final session = ref.watch(sessionProvider);
    if (session is SessionLoading) {
      return const _Loading(key: Key('dashboard_loading'));
    }
    if (session is SessionProfileUnavailable) {
      return ErrorView(
        message: session.message,
        onRetry: () => ref.read(sessionProvider.notifier).reloadProfile(),
      );
    }
    if (session is! SessionSignedIn) {
      return const _Loading(key: Key('dashboard_loading'));
    }
    final dashboard = ref.watch(dashboardProvider);
    return dashboard.when(
      loading: () => const _Loading(key: Key('dashboard_loading')),
      error: (error, _) => ErrorView(
        message: messageOf(error),
        onRetry: () => ref.invalidate(dashboardProvider),
      ),
      data: (data) => _DashboardBody(
        data: data,
        onRefresh: () async {
          ref.invalidate(dashboardProvider);
          await ref.read(dashboardProvider.future);
        },
      ),
    );
  }
}

class _Loading extends StatelessWidget {
  const _Loading({super.key});

  @override
  Widget build(BuildContext context) {
    return const Center(child: CircularProgressIndicator());
  }
}

class _DashboardBody extends StatelessWidget {
  const _DashboardBody({required this.data, required this.onRefresh});

  final DashboardData data;
  final Future<void> Function() onRefresh;

  @override
  Widget build(BuildContext context) {
    final totals = data.availableTotals.entries.toList();
    return RefreshIndicator(
      onRefresh: onRefresh,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(20, 16, 20, 24),
        children: [
          Text(
            'Welcome, ${data.profile.fullName}',
            key: const Key('dashboard_welcome'),
            style: Theme.of(context).textTheme.headlineSmall,
          ),
          const SizedBox(height: 16),
          if (totals.isEmpty)
            const EmptyView(message: 'No active account balance is available.')
          else
            ...totals.map(
              (entry) => Card(
                child: ListTile(
                  title: const Text('Available balance'),
                  subtitle: Text(entry.key),
                  trailing: Text(
                    formatMoney(entry.value, entry.key),
                    key: Key('balance_${entry.key}'),
                    style: Theme.of(context).textTheme.titleMedium,
                  ),
                ),
              ),
            ),
          const SizedBox(height: 12),
          PrimaryButton(
            key: const Key('dashboard_transfer'),
            label: 'Transfer money',
            onPressed: () => context.push('/transfer'),
          ),
          const SizedBox(height: 20),
          Text('Accounts', style: Theme.of(context).textTheme.titleMedium),
          const SizedBox(height: 8),
          if (data.accounts.isEmpty)
            const EmptyView(message: 'No accounts were returned for this customer.')
          else
            ...data.accounts.map((account) => _AccountSummary(account: account)),
          const SizedBox(height: 12),
          Row(
            children: [
              Text('Recent transactions', style: Theme.of(context).textTheme.titleMedium),
              const Spacer(),
              TextButton(
                onPressed: () => context.go('/transactions'),
                child: const Text('See all'),
              ),
            ],
          ),
          if (data.recent.isEmpty)
            const EmptyView(message: 'No transactions yet.')
          else
            ...data.recent.map((transaction) => TransactionTile(transaction: transaction)),
        ],
      ),
    );
  }
}

class _AccountSummary extends StatelessWidget {
  const _AccountSummary({required this.account});

  final BankAccount account;

  @override
  Widget build(BuildContext context) {
    return Card(
      child: ListTile(
        title: Text(titleLabel(account.accountType)),
        subtitle: Text(
          '${maskAccountNumber(account.accountNumber)} · ${titleLabel(account.status)}',
        ),
        trailing: Text(formatMoney(account.balance, account.currency)),
        onTap: () => context.push('/accounts/${account.accountId}'),
      ),
    );
  }
}
