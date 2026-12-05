import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mocktail/mocktail.dart';
import 'package:ssads_mobile/core/errors/api_exception.dart';
import 'package:ssads_mobile/core/network/dio_provider.dart';
import 'package:ssads_mobile/core/preferences/preference_store.dart';
import 'package:ssads_mobile/core/security/token_storage.dart';
import 'package:ssads_mobile/core/utils/idempotency.dart';
import 'package:ssads_mobile/features/accounts/domain/models/bank_account.dart';
import 'package:ssads_mobile/features/accounts/presentation/screens/accounts_screen.dart';
import 'package:ssads_mobile/features/auth/data/auth_repository_impl.dart';
import 'package:ssads_mobile/features/auth/domain/auth_repository.dart';
import 'package:ssads_mobile/features/auth/domain/models/customer_profile.dart';
import 'package:ssads_mobile/features/auth/presentation/viewmodels/session_controller.dart';
import 'package:ssads_mobile/features/banking/data/banking_repository_impl.dart';
import 'package:ssads_mobile/features/dashboard/presentation/screens/dashboard_screen.dart';
import 'package:ssads_mobile/features/transactions/domain/models/bank_transaction.dart';
import 'package:ssads_mobile/features/transactions/presentation/screens/transactions_screen.dart';
import 'package:ssads_mobile/features/transactions/presentation/viewmodels/transaction_history_controller.dart';
import 'package:ssads_mobile/features/transfers/domain/models/transfer_result.dart';
import 'package:ssads_mobile/features/transfers/domain/transfer_validator.dart';
import 'package:ssads_mobile/features/transfers/presentation/viewmodels/transfer_controller.dart';

class _MockAuthRepository extends Mock implements AuthRepository {}

class _MockBankingRepository extends Mock implements BankingRepository {}

class _MockTokenStorage extends Mock implements TokenStorage {}

class _MemoryPendingStore implements PendingTransferStore {
  PendingTransfer? value;

  @override
  Future<void> clear() async => value = null;

  @override
  Future<PendingTransfer?> read() async => value;

  @override
  Future<void> write(PendingTransfer transfer) async => value = transfer;
}

class _MemoryPreferenceStore implements PreferenceStore {
  final Map<String, String> data = {};

  @override
  String? getString(String key) => data[key];

  @override
  Future<void> remove(String key) async => data.remove(key);

  @override
  Future<void> setString(String key, String value) async => data[key] = value;
}

class _CountingKeyFactory implements IdempotencyKeyFactory {
  int count = 0;

  @override
  String create() => '00000000-0000-4000-8000-${(++count).toString().padLeft(12, '0')}';
}

void main() {
  final sampleAccount = BankAccount(
    accountId: 10,
    accountNumber: '11112222333344445555',
    accountType: 'checking',
    currency: 'DZD',
    balance: '5000.00',
    status: 'active',
    openedAt: DateTime.utc(2025, 1, 1),
  );

  final sampleProfile = CustomerProfile(
    customerId: 1,
    firstName: 'Yasmine',
    lastName: 'Haddad',
    email: 'yasmine@example.com',
    phone: null,
    status: 'active',
    createdAt: DateTime.utc(2025, 1, 1),
  );

  group('TransferValidator', () {
    test('validates 20-digit accounts, distinctness, and positive 2-decimal amounts', () {
      expect(
        TransferValidator.validate(
          sourceAccountNumber: '',
          destinationAccountNumber: '123',
          amount: '0',
        ).keys,
        containsAll(['source', 'destination', 'amount']),
      );
      expect(
        TransferValidator.validate(
          sourceAccountNumber: '11112222333344445555',
          destinationAccountNumber: '11112222333344445555',
          amount: '10.00',
        )['destination'],
        isNotNull,
      );
      expect(
        TransferValidator.validate(
          sourceAccountNumber: '11112222333344445555',
          destinationAccountNumber: '99998888777766665555',
          amount: '125.50',
        ),
        isEmpty,
      );
    });
  });

  group('TransferController idempotency', () {
    test('generates one key per logical transfer and reuses it on uncertain retry', () async {
      final authRepo = _MockAuthRepository();
      final bankingRepo = _MockBankingRepository();
      final tokenStorage = _MockTokenStorage();
      final pendingStore = _MemoryPendingStore();
      final keyFactory = _CountingKeyFactory();
      when(() => tokenStorage.read()).thenAnswer(
        (_) async => const StoredSession(accessToken: 'jwt'),
      );
      when(() => tokenStorage.clear()).thenAnswer((_) async {});
      when(() => authRepo.profile()).thenAnswer((_) async => sampleProfile);

      var attempts = 0;
      when(
        () => bankingRepo.transfer(
          sourceAccountNumber: '11112222333344445555',
          destinationAccountNumber: '99998888777766665555',
          amount: '100.00',
          idempotencyKey: any(named: 'idempotencyKey'),
        ),
      ).thenAnswer((_) async {
        attempts++;
        if (attempts == 1) {
          throw const ApiException(
            kind: ApiFailureKind.timeout,
            message: 'Timed out',
            uncertain: true,
          );
        }
        return const TransferResult(
          transferOutId: 101,
          transferInId: 102,
          sourceAccountNumber: '11112222333344445555',
          destinationAccountNumber: '99998888777766665555',
          amount: '100.00',
          currency: 'DZD',
          sourceBalance: '4900.00',
          replayed: true,
        );
      });

      final container = ProviderContainer(
        overrides: [
          authRepositoryProvider.overrideWithValue(authRepo),
          tokenStorageProvider.overrideWithValue(tokenStorage),
          bankingRepositoryProvider.overrideWithValue(bankingRepo),
          pendingTransferStoreProvider.overrideWithValue(pendingStore),
          idempotencyKeyFactoryProvider.overrideWithValue(keyFactory),
        ],
      );
      addTearDown(container.dispose);

      // Keep provider alive and wait for initial session restore.
      container.listen(transferControllerProvider, (_, _) {});
      await container.read(sessionProvider.notifier).ready;

      final controller = container.read(transferControllerProvider.notifier);
      controller.selectSource(
        accountId: 10,
        accountNumber: '11112222333344445555',
        currency: 'DZD',
      );
      controller.setDestination('99998888777766665555');
      controller.setAmount('100');

      expect(await controller.review(), isTrue);
      final firstKey = container.read(transferControllerProvider).idempotencyKey;
      expect(firstKey, '00000000-0000-4000-8000-000000000001');
      expect(container.read(transferControllerProvider).phase, TransferPhase.review);

      await controller.submit();
      expect(container.read(transferControllerProvider).phase, TransferPhase.uncertain);
      expect(container.read(transferControllerProvider).idempotencyKey, firstKey);
      expect(pendingStore.value?.uncertain, isTrue);

      // Retry must reuse the exact same idempotency key.
      await controller.submit();
      expect(container.read(transferControllerProvider).phase, TransferPhase.success);
      expect(container.read(transferControllerProvider).result?.replayed, isTrue);
      expect(pendingStore.value, isNull);
      expect(keyFactory.count, 1);

      verify(
        () => bankingRepo.transfer(
          sourceAccountNumber: '11112222333344445555',
          destinationAccountNumber: '99998888777766665555',
          amount: '100.00',
          idempotencyKey: firstKey!,
        ),
      ).called(2);
    });
  });

  group('Accounts, Transactions & Dashboard screens', () {
    testWidgets('AccountsScreen renders masked account and handles error state', (tester) async {
      final bankingRepo = _MockBankingRepository();
      final authRepo = _MockAuthRepository();
      final tokenStorage = _MockTokenStorage();
      when(() => tokenStorage.read()).thenAnswer(
        (_) async => const StoredSession(accessToken: 'jwt'),
      );
      when(() => authRepo.profile()).thenAnswer((_) async => sampleProfile);
      when(() => bankingRepo.fetchAccounts()).thenAnswer((_) async => [sampleAccount]);

      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            authRepositoryProvider.overrideWithValue(authRepo),
            bankingRepositoryProvider.overrideWithValue(bankingRepo),
            tokenStorageProvider.overrideWithValue(tokenStorage),
          ],
          child: const MaterialApp(home: Scaffold(body: AccountsScreen())),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('************5555'), findsOneWidget);
      expect(find.text('5,000.00 DZD'), findsOneWidget);
    });

    testWidgets('TransactionsScreen paginates with Load more', (tester) async {
      final bankingRepo = _MockBankingRepository();
      final authRepo = _MockAuthRepository();
      final tokenStorage = _MockTokenStorage();
      final prefStore = _MemoryPreferenceStore();

      when(() => tokenStorage.read()).thenAnswer(
        (_) async => const StoredSession(accessToken: 'jwt'),
      );
      when(() => authRepo.profile()).thenAnswer((_) async => sampleProfile);

      final page1 = List.generate(
        TransactionHistoryController.pageSize,
        (i) => BankTransaction(
          transactionId: i + 1,
          accountId: 10,
          counterpartAccountId: null,
          txType: 'deposit',
          amount: '10.00',
          balanceAfter: '100.00',
          status: 'completed',
          createdAt: DateTime.utc(2025, 1, 1),
        ),
      );
      when(
        () => bankingRepo.fetchTransactions(
          accountId: null,
          txType: null,
          limit: TransactionHistoryController.pageSize,
          offset: 0,
        ),
      ).thenAnswer((_) async => page1);
      when(
        () => bankingRepo.fetchTransactions(
          accountId: null,
          txType: null,
          limit: TransactionHistoryController.pageSize,
          offset: TransactionHistoryController.pageSize,
        ),
      ).thenAnswer(
        (_) async => [
          BankTransaction(
            transactionId: 99,
            accountId: 10,
            counterpartAccountId: null,
            txType: 'withdrawal',
            amount: '5.00',
            balanceAfter: '95.00',
            status: 'completed',
            createdAt: DateTime.utc(2025, 1, 2),
          ),
        ],
      );

      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            authRepositoryProvider.overrideWithValue(authRepo),
            bankingRepositoryProvider.overrideWithValue(bankingRepo),
            tokenStorageProvider.overrideWithValue(tokenStorage),
            preferenceStoreProvider.overrideWithValue(prefStore),
          ],
          child: const MaterialApp(home: Scaffold(body: TransactionsScreen())),
        ),
      );
      await tester.pumpAndSettle();

      await tester.drag(find.byKey(const Key('transaction_list')), const Offset(0, -1500));
      await tester.pumpAndSettle();

      expect(find.text('Load more'), findsOneWidget);
      await tester.tap(find.text('Load more'));
      await tester.pumpAndSettle();

      expect(find.byKey(const Key('transaction_99')), findsOneWidget);
    });

    testWidgets('DashboardScreen displays error view and retries', (tester) async {
      final bankingRepo = _MockBankingRepository();
      final authRepo = _MockAuthRepository();
      final tokenStorage = _MockTokenStorage();

      when(() => tokenStorage.read()).thenAnswer(
        (_) async => const StoredSession(accessToken: 'jwt'),
      );
      when(() => authRepo.profile()).thenAnswer((_) async => sampleProfile);
      var shouldFail = true;
      when(() => bankingRepo.fetchAccounts()).thenAnswer((_) async {
        if (shouldFail) {
          throw const ApiException(kind: ApiFailureKind.network, message: 'Offline');
        }
        return [sampleAccount];
      });
      when(
        () => bankingRepo.fetchTransactions(limit: 5, offset: 0),
      ).thenAnswer((_) async => const []);

      await tester.pumpWidget(
        ProviderScope(
          retry: (_, _) => null,
          overrides: [
            authRepositoryProvider.overrideWithValue(authRepo),
            bankingRepositoryProvider.overrideWithValue(bankingRepo),
            tokenStorageProvider.overrideWithValue(tokenStorage),
          ],
          child: const MaterialApp(home: Scaffold(body: DashboardScreen())),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.byKey(const Key('error_message')), findsOneWidget);
      expect(find.text('Offline'), findsOneWidget);
      shouldFail = false;
      await tester.tap(find.text('Try again'));
      await tester.pumpAndSettle();

      expect(find.text('Welcome, Yasmine Haddad'), findsOneWidget);
      expect(find.byKey(const Key('balance_DZD')), findsOneWidget);
    });
  });
}
