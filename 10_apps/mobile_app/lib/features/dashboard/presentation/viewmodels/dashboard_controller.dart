import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../../core/errors/api_exception.dart';
import '../../../../core/utils/money.dart';
import '../../../auth/domain/models/customer_profile.dart';
import '../../../auth/presentation/viewmodels/session_controller.dart';
import '../../../banking/data/banking_repository_impl.dart';
import '../../../transactions/domain/models/bank_transaction.dart';
import '../../../accounts/domain/models/bank_account.dart';

class DashboardData {
  const DashboardData({
    required this.profile,
    required this.accounts,
    required this.recent,
    required this.availableTotals,
  });

  final CustomerProfile profile;
  final List<BankAccount> accounts;
  final List<BankTransaction> recent;
  final Map<String, String> availableTotals;
}

class DashboardController extends AsyncNotifier<DashboardData> {
  @override
  Future<DashboardData> build() async {
    final session = ref.watch(sessionProvider);
    if (session is! SessionSignedIn) {
      throw const ApiException(
        kind: ApiFailureKind.unexpected,
        message: 'Your profile could not be loaded.',
      );
    }
    final banking = ref.read(bankingRepositoryProvider);
    final accounts = await banking.fetchAccounts();
    final recent = await banking.fetchTransactions(limit: 5, offset: 0);
    return DashboardData(
      profile: session.profile,
      accounts: accounts,
      recent: recent,
      availableTotals: MoneyMath.availableTotals(accounts),
    );
  }
}

final dashboardProvider = AsyncNotifierProvider<DashboardController, DashboardData>(
  DashboardController.new,
);
