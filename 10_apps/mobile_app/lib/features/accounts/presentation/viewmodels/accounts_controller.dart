import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../../core/errors/api_exception.dart';
import '../../../auth/presentation/viewmodels/session_controller.dart';
import '../../../banking/data/banking_repository_impl.dart';
import '../../domain/models/bank_account.dart';

class AccountsController extends AsyncNotifier<List<BankAccount>> {
  @override
  Future<List<BankAccount>> build() {
    final session = ref.watch(sessionProvider);
    if (session is SessionSignedOut || session is SessionLoading) {
      return Future.value(const []);
    }
    return ref.read(bankingRepositoryProvider).fetchAccounts();
  }

  Future<void> refresh() async {
    ref.invalidateSelf();
    await future;
  }
}

final accountsProvider =
    AsyncNotifierProvider<AccountsController, List<BankAccount>>(
      AccountsController.new,
    );

final accountDetailProvider = FutureProvider.family<BankAccount, int>((
  ref,
  accountId,
) {
  return ref.watch(bankingRepositoryProvider).fetchAccount(accountId);
});

String messageOf(Object error) => customerMessage(error);
