import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../../core/constants/storage_keys.dart';
import '../../../../core/errors/api_exception.dart';
import '../../../../core/preferences/preference_store.dart';
import '../../../auth/presentation/viewmodels/session_controller.dart';
import '../../../banking/data/banking_repository_impl.dart';
import '../../domain/models/bank_transaction.dart';

class TransactionFilter {
  const TransactionFilter({this.accountId, this.txType});

  final int? accountId;
  final String? txType;

  TransactionFilter copyWith({
    int? accountId,
    String? txType,
    bool clearAccount = false,
    bool clearType = false,
  }) {
    return TransactionFilter(
      accountId: clearAccount ? null : accountId ?? this.accountId,
      txType: clearType ? null : txType ?? this.txType,
    );
  }
}

const transactionTypes = [
  'deposit',
  'withdrawal',
  'transfer_in',
  'transfer_out',
];

class TransactionFilterController extends Notifier<TransactionFilter> {
  @override
  TransactionFilter build() {
    final stored = ref.read(preferenceStoreProvider).getString(
      StorageKeys.transactionType,
    );
    if (stored != null && transactionTypes.contains(stored)) {
      return TransactionFilter(txType: stored);
    }
    return const TransactionFilter();
  }

  Future<void> setType(String? type) async {
    state = state.copyWith(txType: type, clearType: type == null);
    final preferences = ref.read(preferenceStoreProvider);
    if (type == null) {
      await preferences.remove(StorageKeys.transactionType);
    } else {
      await preferences.setString(StorageKeys.transactionType, type);
    }
  }

  void setAccount(int? accountId) {
    state = state.copyWith(accountId: accountId, clearAccount: accountId == null);
  }
}

final transactionFilterProvider =
    NotifierProvider<TransactionFilterController, TransactionFilter>(
      TransactionFilterController.new,
    );

class TransactionHistoryState {
  const TransactionHistoryState({
    required this.items,
    required this.hasMore,
    this.loadingMore = false,
    this.loadMoreError,
  });

  final List<BankTransaction> items;
  final bool hasMore;
  final bool loadingMore;
  final String? loadMoreError;

  TransactionHistoryState copyWith({
    List<BankTransaction>? items,
    bool? hasMore,
    bool? loadingMore,
    String? loadMoreError,
    bool clearLoadMoreError = false,
  }) {
    return TransactionHistoryState(
      items: items ?? this.items,
      hasMore: hasMore ?? this.hasMore,
      loadingMore: loadingMore ?? this.loadingMore,
      loadMoreError: clearLoadMoreError
          ? null
          : loadMoreError ?? this.loadMoreError,
    );
  }
}

class TransactionHistoryController extends AsyncNotifier<TransactionHistoryState> {
  static const pageSize = 20;

  @override
  Future<TransactionHistoryState> build() async {
    final session = ref.watch(sessionProvider);
    if (session is SessionSignedOut || session is SessionLoading) {
      return const TransactionHistoryState(items: [], hasMore: false);
    }
    final filter = ref.watch(transactionFilterProvider);
    final items = await ref.read(bankingRepositoryProvider).fetchTransactions(
      accountId: filter.accountId,
      txType: filter.txType,
      limit: pageSize,
      offset: 0,
    );
    return TransactionHistoryState(
      items: items,
      hasMore: items.length == pageSize,
    );
  }

  Future<void> loadMore() async {
    final current = state.asData?.value;
    if (current == null || !current.hasMore || current.loadingMore) {
      return;
    }
    state = AsyncData(current.copyWith(loadingMore: true, clearLoadMoreError: true));
    final filter = ref.read(transactionFilterProvider);
    try {
      final next = await ref.read(bankingRepositoryProvider).fetchTransactions(
        accountId: filter.accountId,
        txType: filter.txType,
        limit: pageSize,
        offset: current.items.length,
      );
      if (!ref.mounted) {
        return;
      }
      state = AsyncData(
        current.copyWith(
          items: [...current.items, ...next],
          hasMore: next.length == pageSize,
          loadingMore: false,
        ),
      );
    } catch (error) {
      if (!ref.mounted) {
        return;
      }
      state = AsyncData(
        current.copyWith(
          loadingMore: false,
          loadMoreError: customerMessage(error),
        ),
      );
    }
  }
}

final transactionHistoryProvider =
    AsyncNotifierProvider<TransactionHistoryController, TransactionHistoryState>(
      TransactionHistoryController.new,
    );

class SelectedTransactionController extends Notifier<BankTransaction?> {
  @override
  BankTransaction? build() => null;

  void select(BankTransaction transaction) => state = transaction;
}

final selectedTransactionProvider =
    NotifierProvider<SelectedTransactionController, BankTransaction?>(
      SelectedTransactionController.new,
    );
