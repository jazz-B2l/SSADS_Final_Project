import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:ssads_mobile/app.dart';
import 'package:ssads_mobile/core/config/app_config.dart';
import 'package:ssads_mobile/core/network/dio_provider.dart';
import 'package:ssads_mobile/core/preferences/preference_store.dart';
import 'package:ssads_mobile/core/security/token_storage.dart';
import 'package:ssads_mobile/features/accounts/domain/models/bank_account.dart';
import 'package:ssads_mobile/features/auth/data/auth_repository_impl.dart';
import 'package:ssads_mobile/features/auth/domain/auth_repository.dart';
import 'package:ssads_mobile/features/auth/domain/models/auth_tokens.dart';
import 'package:ssads_mobile/features/auth/domain/models/customer_profile.dart';
import 'package:ssads_mobile/features/banking/data/banking_repository_impl.dart';
import 'package:ssads_mobile/features/transactions/domain/models/bank_transaction.dart';
import 'package:ssads_mobile/features/transfers/domain/models/transfer_result.dart';

class _InMemoryTokenStorage implements TokenStorage {
  StoredSession? _session;

  @override
  Future<void> clear() async => _session = null;

  @override
  Future<StoredSession?> read() async => _session;

  @override
  Future<void> write(StoredSession session) async => _session = session;
}

class _InMemoryPreferenceStore implements PreferenceStore {
  final _map = <String, String>{};

  @override
  String? getString(String key) => _map[key];

  @override
  Future<void> remove(String key) async => _map.remove(key);

  @override
  Future<void> setString(String key, String value) async => _map[key] = value;
}

class _InMemoryPendingTransferStore implements PendingTransferStore {
  PendingTransfer? _pending;

  @override
  Future<void> clear() async => _pending = null;

  @override
  Future<PendingTransfer?> read() async => _pending;

  @override
  Future<void> write(PendingTransfer transfer) async => _pending = transfer;
}

class _FakeAuthRepo implements AuthRepository {
  @override
  Future<AuthTokens> login({
    required String email,
    required String password,
    String? totpCode,
  }) async {
    return const AuthTokens(
      accessToken: 'token',
      tokenType: 'bearer',
      expiresIn: 900,
      actorType: 'customer',
      actorId: 1,
    );
  }

  @override
  Future<void> register({
    required String fullName,
    required String email,
    required String password,
  }) async {}

  @override
  Future<CustomerProfile> profile() async {
    return CustomerProfile(
      customerId: 1,
      firstName: 'Amina',
      lastName: 'Benali',
      email: 'amina@example.com',
      phone: null,
      status: 'active',
      createdAt: DateTime.utc(2025, 1, 1),
    );
  }
}

class _FakeBankingRepo implements BankingRepository {
  @override
  Future<BankAccount> fetchAccount(int accountId) async => throw UnimplementedError();

  @override
  Future<List<BankAccount>> fetchAccounts() async => const [];

  @override
  Future<List<BankTransaction>> fetchTransactions({
    int? accountId,
    String? txType,
    required int limit,
    required int offset,
  }) async => const [];

  @override
  Future<TransferResult> transfer({
    required String sourceAccountNumber,
    required String destinationAccountNumber,
    required String amount,
    required String idempotencyKey,
  }) async => throw UnimplementedError();
}

void main() {
  testWidgets('SsadsApp redirects signed-out user to login screen', (tester) async {
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          appConfigProvider.overrideWithValue(
            const AppConfig(
              apiBaseUrl: 'https://bank.example.com',
              certificatePins: [],
              allowCleartextLoopback: false,
            ),
          ),
          tokenStorageProvider.overrideWithValue(_InMemoryTokenStorage()),
          preferenceStoreProvider.overrideWithValue(_InMemoryPreferenceStore()),
          pendingTransferStoreProvider.overrideWithValue(_InMemoryPendingTransferStore()),
          authRepositoryProvider.overrideWithValue(_FakeAuthRepo()),
          bankingRepositoryProvider.overrideWithValue(_FakeBankingRepo()),
        ],
        child: const SsadsApp(),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('SSADS Bank'), findsOneWidget);
    expect(find.text('Sign in to your accounts'), findsOneWidget);
  });

  testWidgets('SsadsApp redirects signed-in user to dashboard', (tester) async {
    final tokens = _InMemoryTokenStorage();
    await tokens.write(const StoredSession(accessToken: 'valid-jwt'));

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          appConfigProvider.overrideWithValue(
            const AppConfig(
              apiBaseUrl: 'https://bank.example.com',
              certificatePins: [],
              allowCleartextLoopback: false,
            ),
          ),
          tokenStorageProvider.overrideWithValue(tokens),
          preferenceStoreProvider.overrideWithValue(_InMemoryPreferenceStore()),
          pendingTransferStoreProvider.overrideWithValue(_InMemoryPendingTransferStore()),
          authRepositoryProvider.overrideWithValue(_FakeAuthRepo()),
          bankingRepositoryProvider.overrideWithValue(_FakeBankingRepo()),
        ],
        child: const SsadsApp(),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('Welcome, Amina Benali'), findsOneWidget);
  });
}
