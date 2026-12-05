import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../../core/errors/api_exception.dart';
import '../../../../core/utils/idempotency.dart';
import '../../../../core/utils/money.dart';
import '../../../accounts/presentation/viewmodels/accounts_controller.dart';
import '../../../auth/presentation/viewmodels/session_controller.dart';
import '../../../banking/data/banking_repository_impl.dart';
import '../../../dashboard/presentation/viewmodels/dashboard_controller.dart';
import '../../../transactions/presentation/viewmodels/transaction_history_controller.dart';
import '../../domain/models/transfer_result.dart';
import '../../domain/transfer_validator.dart';

enum TransferPhase { editing, review, submitting, uncertain, success, rejected }

class TransferDraft {
  const TransferDraft({
    this.sourceAccountId,
    this.sourceAccountNumber,
    this.sourceCurrency,
    this.destinationAccountNumber = '',
    this.amount = '',
  });

  final int? sourceAccountId;
  final String? sourceAccountNumber;
  final String? sourceCurrency;
  final String destinationAccountNumber;
  final String amount;

  TransferDraft copyWith({
    int? sourceAccountId,
    String? sourceAccountNumber,
    String? sourceCurrency,
    String? destinationAccountNumber,
    String? amount,
    bool clearSource = false,
  }) {
    return TransferDraft(
      sourceAccountId: clearSource ? null : sourceAccountId ?? this.sourceAccountId,
      sourceAccountNumber: clearSource
          ? null
          : sourceAccountNumber ?? this.sourceAccountNumber,
      sourceCurrency: clearSource ? null : sourceCurrency ?? this.sourceCurrency,
      destinationAccountNumber:
          destinationAccountNumber ?? this.destinationAccountNumber,
      amount: amount ?? this.amount,
    );
  }
}

class TransferState {
  const TransferState({
    this.draft = const TransferDraft(),
    this.errors = const {},
    this.idempotencyKey,
    this.phase = TransferPhase.editing,
    this.result,
    this.message,
  });

  final TransferDraft draft;
  final Map<String, String> errors;
  final String? idempotencyKey;
  final TransferPhase phase;
  final TransferResult? result;
  final String? message;

  TransferState copyWith({
    TransferDraft? draft,
    Map<String, String>? errors,
    String? idempotencyKey,
    bool clearKey = false,
    TransferPhase? phase,
    TransferResult? result,
    bool clearResult = false,
    String? message,
    bool clearMessage = false,
  }) {
    return TransferState(
      draft: draft ?? this.draft,
      errors: errors ?? this.errors,
      idempotencyKey: clearKey ? null : idempotencyKey ?? this.idempotencyKey,
      phase: phase ?? this.phase,
      result: clearResult ? null : result ?? this.result,
      message: clearMessage ? null : message ?? this.message,
    );
  }
}

class TransferController extends Notifier<TransferState> {
  bool _userEdited = false;

  @override
  TransferState build() {
    ref.listen(sessionProvider, (previous, next) {
      if (next is SessionSignedOut) {
        _userEdited = false;
        state = const TransferState();
      }
    });
    Future<void>(_restore);
    return const TransferState();
  }

  void selectSource({
    required int accountId,
    required String accountNumber,
    required String currency,
  }) {
    _userEdited = true;
    _edit(
      state.draft.copyWith(
        sourceAccountId: accountId,
        sourceAccountNumber: accountNumber,
        sourceCurrency: currency,
      ),
    );
  }

  void setDestination(String value) {
    _userEdited = true;
    _edit(state.draft.copyWith(destinationAccountNumber: value));
  }

  void setAmount(String value) {
    _userEdited = true;
    _edit(state.draft.copyWith(amount: value));
  }

  Future<bool> review() async {
    final errors = TransferValidator.validate(
      sourceAccountNumber: state.draft.sourceAccountNumber,
      destinationAccountNumber: state.draft.destinationAccountNumber,
      amount: state.draft.amount,
    );
    if (errors.isNotEmpty) {
      state = state.copyWith(errors: errors, phase: TransferPhase.editing);
      return false;
    }
    final key = state.idempotencyKey ?? ref.read(idempotencyKeyFactoryProvider).create();
    state = state.copyWith(
      errors: const {},
      idempotencyKey: key,
      phase: TransferPhase.review,
      clearMessage: true,
      clearResult: true,
    );
    await _persist(uncertain: false);
    return true;
  }

  void backToEdit() {
    if (state.phase == TransferPhase.submitting) {
      return;
    }
    state = state.copyWith(phase: TransferPhase.editing, clearMessage: true);
  }

  Future<void> submit() async {
    final key = state.idempotencyKey;
    final source = state.draft.sourceAccountNumber;
    if (key == null || source == null || state.phase == TransferPhase.submitting) {
      return;
    }
    if (state.phase != TransferPhase.review && state.phase != TransferPhase.uncertain) {
      return;
    }
    state = state.copyWith(phase: TransferPhase.submitting, clearMessage: true);
    try {
      final result = await ref.read(bankingRepositoryProvider).transfer(
        sourceAccountNumber: source,
        destinationAccountNumber: state.draft.destinationAccountNumber.trim(),
        amount: _normalizedAmount(state.draft.amount),
        idempotencyKey: key,
      );
      await ref.read(pendingTransferStoreProvider).clear();
      if (!ref.mounted) {
        return;
      }
      ref.invalidate(accountsProvider);
      ref.invalidate(dashboardProvider);
      ref.invalidate(transactionHistoryProvider);
      state = state.copyWith(
        phase: TransferPhase.success,
        result: result,
        clearMessage: true,
      );
    } on ApiException catch (error) {
      if (!ref.mounted) {
        return;
      }
      if (error.uncertain) {
        state = state.copyWith(phase: TransferPhase.uncertain, message: error.message);
        await _persist(uncertain: true);
        return;
      }
      state = state.copyWith(phase: TransferPhase.rejected, message: error.message);
    }
  }

  Future<void> startOver() async {
    _userEdited = true;
    await ref.read(pendingTransferStoreProvider).clear();
    if (!ref.mounted) {
      return;
    }
    state = const TransferState();
  }

  void _edit(TransferDraft draft) {
    final samePayload = draft.sourceAccountNumber == state.draft.sourceAccountNumber &&
        draft.destinationAccountNumber.trim() == state.draft.destinationAccountNumber.trim() &&
        draft.amount.trim() == state.draft.amount.trim();
    state = state.copyWith(
      draft: draft,
      errors: const {},
      phase: TransferPhase.editing,
      clearKey: !samePayload,
      clearResult: true,
      clearMessage: true,
    );
  }

  Future<void> _restore() async {
    if (!ref.mounted) {
      return;
    }
    final pending = await ref.read(pendingTransferStoreProvider).read();
    if (!ref.mounted || _userEdited || pending == null) {
      return;
    }
    state = TransferState(
      draft: TransferDraft(
        sourceAccountId: pending.sourceAccountId,
        sourceAccountNumber: pending.sourceAccountNumber,
        sourceCurrency: pending.sourceCurrency,
        destinationAccountNumber: pending.destinationAccountNumber,
        amount: pending.amount,
      ),
      idempotencyKey: pending.idempotencyKey,
      phase: pending.uncertain ? TransferPhase.uncertain : TransferPhase.review,
      message: pending.uncertain
          ? 'This transfer was not confirmed. Retry sends the same request.'
          : null,
    );
  }

  Future<void> _persist({required bool uncertain}) async {
    final key = state.idempotencyKey;
    final source = state.draft.sourceAccountNumber;
    if (key == null || source == null) {
      return;
    }
    await ref.read(pendingTransferStoreProvider).write(
      PendingTransfer(
        idempotencyKey: key,
        sourceAccountId: state.draft.sourceAccountId,
        sourceAccountNumber: source,
        destinationAccountNumber: state.draft.destinationAccountNumber.trim(),
        amount: _normalizedAmount(state.draft.amount),
        sourceCurrency: state.draft.sourceCurrency,
        uncertain: uncertain,
      ),
    );
  }

  String _normalizedAmount(String amount) {
    final minor = MoneyMath.minorUnits(amount);
    if (minor == null) {
      return amount.trim();
    }
    return MoneyMath.formatMinor(minor);
  }
}

final idempotencyKeyFactoryProvider = Provider<IdempotencyKeyFactory>((ref) {
  return const UuidIdempotencyKeyFactory();
});

final transferControllerProvider =
    NotifierProvider<TransferController, TransferState>(TransferController.new);
