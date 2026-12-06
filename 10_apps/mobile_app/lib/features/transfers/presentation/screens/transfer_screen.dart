import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../../core/theme/app_theme.dart';
import '../../../../core/utils/account_mask.dart';
import '../../../../core/utils/money.dart';
import '../../../../core/widgets/error_view.dart';
import '../../../../core/widgets/primary_button.dart';
import '../../../accounts/domain/models/bank_account.dart';
import '../../../accounts/presentation/viewmodels/accounts_controller.dart';
import '../viewmodels/transfer_controller.dart';

class TransferScreen extends ConsumerWidget {
  const TransferScreen({super.key, this.initialAccountId});

  final int? initialAccountId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final accounts = ref.watch(accountsProvider);
    final transfer = ref.watch(transferControllerProvider);
    ref.listen(accountsProvider, (previous, next) {
      final id = initialAccountId;
      final items = next.asData?.value;
      if (id == null || items == null || transfer.draft.sourceAccountId != null) {
        return;
      }
      for (final account in items) {
        if (account.accountId == id) {
          ref.read(transferControllerProvider.notifier).selectSource(
            accountId: account.accountId,
            accountNumber: account.accountNumber,
            currency: account.currency,
          );
          break;
        }
      }
    });
    ref.listen<TransferState>(transferControllerProvider, (previous, next) {
      if (previous?.phase == next.phase) {
        return;
      }
      final messenger = ScaffoldMessenger.maybeOf(context);
      if (messenger == null) {
        return;
      }
      if (next.phase == TransferPhase.success && next.result != null) {
        final result = next.result!;
        messenger
          ..hideCurrentSnackBar()
          ..showSnackBar(
            SnackBar(
              content: Text(
                result.replayed
                    ? 'Transfer already completed (${formatMoney(result.amount, result.currency)}).'
                    : 'Transfer completed: ${formatMoney(result.amount, result.currency)} sent.',
              ),
              backgroundColor: AppTheme.green,
            ),
          );
      } else if ((next.phase == TransferPhase.rejected ||
              next.phase == TransferPhase.uncertain) &&
          next.message != null) {
        messenger
          ..hideCurrentSnackBar()
          ..showSnackBar(
            SnackBar(
              content: Text(next.message!),
              backgroundColor: AppTheme.danger,
            ),
          );
      }
    });
    return Scaffold(
      appBar: AppBar(title: const Text('Transfer')),
      body: accounts.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (error, _) => ErrorView(
          message: messageOf(error),
          onRetry: () => ref.invalidate(accountsProvider),
        ),
        data: (items) => switch (transfer.phase) {
          TransferPhase.success => _Success(state: transfer),
          TransferPhase.review || TransferPhase.submitting || TransferPhase.uncertain =>
            _Review(state: transfer),
          TransferPhase.editing || TransferPhase.rejected => _Form(
            accounts: items,
            state: transfer,
          ),
        },
      ),
    );
  }
}

class _Form extends ConsumerWidget {
  const _Form({required this.accounts, required this.state});

  final List<BankAccount> accounts;
  final TransferState state;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final notifier = ref.read(transferControllerProvider.notifier);
    return ListView(
      padding: const EdgeInsets.all(20),
      children: [
        DropdownButtonFormField<int>(
          key: const Key('transfer_source'),
          value: state.draft.sourceAccountId,
          decoration: InputDecoration(
            labelText: 'Source account',
            errorText: state.errors['source'],
          ),
          items: [
            for (final account in accounts)
              DropdownMenuItem(
                value: account.accountId,
                child: Text(
                  '${titleLabel(account.accountType)} · ${maskAccountNumber(account.accountNumber)}',
                ),
              ),
          ],
          onChanged: (value) {
            if (value == null) {
              return;
            }
            final account = accounts.firstWhere((item) => item.accountId == value);
            notifier.selectSource(
              accountId: account.accountId,
              accountNumber: account.accountNumber,
              currency: account.currency,
            );
          },
        ),
        const SizedBox(height: 16),
        TextFormField(
          key: const Key('transfer_destination'),
          initialValue: state.draft.destinationAccountNumber,
          decoration: InputDecoration(
            labelText: 'Destination account number',
            errorText: state.errors['destination'],
          ),
          keyboardType: TextInputType.number,
          onChanged: notifier.setDestination,
        ),
        const SizedBox(height: 16),
        TextFormField(
          key: const Key('transfer_amount'),
          initialValue: state.draft.amount,
          decoration: InputDecoration(
            labelText: 'Amount',
            errorText: state.errors['amount'],
            helperText: state.draft.sourceCurrency == null
                ? 'The transfer uses the source account currency.'
                : 'Currency: ${state.draft.sourceCurrency}',
          ),
          keyboardType: const TextInputType.numberWithOptions(decimal: true),
          onChanged: notifier.setAmount,
        ),
        if (state.message != null) ...[
          const SizedBox(height: 12),
          Text(state.message!, key: const Key('transfer_error')),
        ],
        const SizedBox(height: 8),
        const Text(
          'A description is not sent. The current bank contract does not accept one.',
        ),
        const SizedBox(height: 20),
        PrimaryButton(
          key: const Key('transfer_review'),
          label: 'Review transfer',
          onPressed: () => notifier.review(),
        ),
      ],
    );
  }
}

class _Review extends ConsumerWidget {
  const _Review({required this.state});

  final TransferState state;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final draft = state.draft;
    final currency = draft.sourceCurrency ?? '';
    final submitting = state.phase == TransferPhase.submitting;
    return ListView(
      padding: const EdgeInsets.all(20),
      children: [
        Text('Review', style: Theme.of(context).textTheme.headlineSmall),
        const SizedBox(height: 16),
        Text('From ${maskAccountNumber(draft.sourceAccountNumber ?? '')}'),
        Text('To ${maskAccountNumber(draft.destinationAccountNumber)}'),
        Text(formatMoney(draft.amount, currency)),
        const SizedBox(height: 12),
        const Text(
          'The bank rejects this transfer if the destination account uses a different currency.',
        ),
        if (state.message != null) ...[
          const SizedBox(height: 12),
          Text(state.message!, key: const Key('transfer_error')),
        ],
        const SizedBox(height: 20),
        PrimaryButton(
          key: const Key('transfer_confirm'),
          label: state.phase == TransferPhase.uncertain ? 'Retry same transfer' : 'Confirm transfer',
          loading: submitting,
          onPressed: () => ref.read(transferControllerProvider.notifier).submit(),
        ),
        const SizedBox(height: 12),
        OutlinedButton(
          onPressed: submitting
              ? null
              : () => ref.read(transferControllerProvider.notifier).backToEdit(),
          child: const Text('Back'),
        ),
        if (state.phase == TransferPhase.uncertain)
          TextButton(
            onPressed: () => ref.read(transferControllerProvider.notifier).startOver(),
            child: const Text('Start a different transfer'),
          ),
      ],
    );
  }
}

class _Success extends ConsumerWidget {
  const _Success({required this.state});

  final TransferState state;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final result = state.result;
    if (result == null) {
      return const SizedBox.shrink();
    }
    return ListView(
      key: const Key('transfer_success'),
      padding: const EdgeInsets.all(20),
      children: [
        Text(
          result.replayed
              ? 'This transfer was already completed. No second transfer was created.'
              : 'Transfer completed',
          style: Theme.of(context).textTheme.headlineSmall,
        ),
        const SizedBox(height: 16),
        Text('Amount ${formatMoney(result.amount, result.currency)}'),
        Text('Source balance ${formatMoney(result.sourceBalance, result.currency)}'),
        Text('Reference ${result.transferOutId}'),
        const SizedBox(height: 20),
        PrimaryButton(
          label: 'Done',
          onPressed: () async {
            await ref.read(transferControllerProvider.notifier).startOver();
            if (context.mounted) {
              context.go('/home');
            }
          },
        ),
      ],
    );
  }
}
