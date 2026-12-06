import 'dart:async';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:mocktail/mocktail.dart';
import 'package:ssads_mobile/core/config/app_config.dart';
import 'package:ssads_mobile/core/errors/api_exception.dart';
import 'package:ssads_mobile/core/network/api_client.dart';
import 'package:ssads_mobile/core/network/api_endpoints.dart';
import 'package:ssads_mobile/core/network/dio_provider.dart';
import 'package:ssads_mobile/core/network/interceptors/auth_interceptor.dart';
import 'package:ssads_mobile/core/security/session_signals.dart';
import 'package:ssads_mobile/core/security/token_storage.dart';
import 'package:ssads_mobile/features/accounts/domain/models/bank_account.dart';
import 'package:ssads_mobile/features/auth/data/auth_repository_impl.dart';
import 'package:ssads_mobile/features/auth/domain/auth_repository.dart';
import 'package:ssads_mobile/features/auth/domain/models/customer_profile.dart';
import 'package:ssads_mobile/features/auth/presentation/screens/login_screen.dart';
import 'package:ssads_mobile/features/auth/presentation/screens/sign_up_screen.dart';
import 'package:ssads_mobile/features/banking/data/banking_repository_impl.dart';
import 'package:ssads_mobile/features/dashboard/presentation/screens/dashboard_screen.dart';
import 'package:ssads_mobile/features/transfers/domain/models/transfer_result.dart';
import 'package:ssads_mobile/features/transfers/presentation/screens/transfer_screen.dart';

class _MockApiClient extends Mock implements ApiClient {}

class _MockAuthRepository extends Mock implements AuthRepository {}

class _MockBankingRepository extends Mock implements BankingRepository {}

class _MemoryTokenStorage implements TokenStorage {
  StoredSession? stored;
  int clearCalls = 0;

  @override
  Future<void> clear() async {
    clearCalls++;
    stored = null;
  }

  @override
  Future<StoredSession?> read() async => stored;

  @override
  Future<void> write(StoredSession session) async => stored = session;
}

class _MemoryPendingStore implements PendingTransferStore {
  PendingTransfer? value;

  @override
  Future<void> clear() async => value = null;

  @override
  Future<PendingTransfer?> read() async => value;

  @override
  Future<void> write(PendingTransfer transfer) async => value = transfer;
}

void main() {
  group('FastAPI /api/v1 alignment', () {
    test('default AppConfig enforces HTTPS on Port 8000', () {
      final config = AppConfig.fromEnvironment();
      expect(config.apiBaseUrl, 'https://127.0.0.1:8000');
      expect(config.allowCleartextLoopback, isFalse);

      final emulator = AppConfig.parse(
        baseUrl: 'http://10.0.2.2:8000',
        pinList: '',
        allowCleartextLoopback: true,
      );
      expect(emulator.apiBaseUrl, 'http://10.0.2.2:8000');
    });

    test('AuthRepositoryImpl.login posts to /api/v1/auth/customer/login and parses tokens', () async {
      final client = _MockApiClient();

      when(
        () => client.post(
          ApiEndpoints.login,
          any(),
          skipAuth: true,
        ),
      ).thenAnswer(
        (_) async => {
          'access_token': 'JWT_ACCESS_HERE',
          'refresh_token': 'JWT_REFRESH_HERE_LONG_TOKEN',
          'token_type': 'bearer',
          'expires_in': 900,
          'actor_type': 'customer',
          'actor_id': 1,
          'job_role': null,
        },
      );

      final repo = AuthRepositoryImpl(client);
      final tokens = await repo.login(
        email: 'amira.benali@example.com',
        password: 'LabCustomer#2026',
      );

      expect(tokens.accessToken, 'JWT_ACCESS_HERE');
      expect(tokens.refreshToken, 'JWT_REFRESH_HERE_LONG_TOKEN');
      expect(tokens.actorType, 'customer');
      expect(tokens.actorId, 1);
    });

    test('AuthRepositoryImpl.register posts customer payload to /api/v1/auth/register without auth', () async {
      final client = _MockApiClient();

      when(
        () => client.post(
          ApiEndpoints.register,
          {
            'full_name': 'Nadia Mansour',
            'email': 'nadia@example.com',
            'password': 'Password123!',
            'role': 'customer',
          },
          skipAuth: true,
        ),
      ).thenAnswer(
        (_) async => {
          'message': 'Customer account registered successfully',
          'actor_type': 'customer',
          'actor_id': 12,
          'email': 'nadia@example.com',
          'role': 'customer',
          'account_number': '40000000000000000012',
        },
      );

      final repo = AuthRepositoryImpl(client);
      await repo.register(
        fullName: '  Nadia Mansour ',
        email: ' nadia@example.com ',
        password: 'Password123!',
      );

      verify(
        () => client.post(
          ApiEndpoints.register,
          {
            'full_name': 'Nadia Mansour',
            'email': 'nadia@example.com',
            'password': 'Password123!',
            'role': 'customer',
          },
          skipAuth: true,
        ),
      ).called(1);
    });

    test('BankingRepositoryImpl maps fetchAccounts and transfer to /api/v1/customer/*', () async {
      final client = _MockApiClient();

      when(() => client.get(ApiEndpoints.accounts)).thenAnswer(
        (_) async => [
          {
            'account_id': 1,
            'account_number': '00000000000000000001',
            'account_type': 'checking',
            'currency': 'DZD',
            'balance': '5000.00',
            'status': 'active',
            'opened_at': '2026-12-06T00:00:00Z',
          },
        ],
      );
      when(() => client.post(ApiEndpoints.transfers, any())).thenAnswer(
        (_) async => {
          'transfer_out_id': 201,
          'transfer_in_id': 202,
          'source_account_number': '00000000000000000001',
          'destination_account_number': '00000000000000000003',
          'amount': '100.00',
          'currency': 'DZD',
          'source_balance': '4900.00',
          'replayed': false,
        },
      );

      final repo = BankingRepositoryImpl(client);
      final accounts = await repo.fetchAccounts();
      expect(accounts, hasLength(1));
      expect(accounts.first.balance, '5000.00');

      final res = await repo.transfer(
        sourceAccountNumber: '00000000000000000001',
        destinationAccountNumber: '00000000000000000003',
        amount: '100.00',
        idempotencyKey: '11111111-1111-4111-8111-111111111111',
      );
      expect(res.amount, '100.00');
      expect(res.sourceAccountNumber, '00000000000000000001');
      expect(res.replayed, isFalse);
    });

    test('AuthInterceptor attaches Bearer JWT and clears storage + expires session on failed 401 without refresh', () async {
      final dio = Dio(BaseOptions(baseUrl: 'http://127.0.0.1:8000'));
      final storage = _MemoryTokenStorage()
        ..stored = const StoredSession(accessToken: 'jwt-secret-token');
      final signals = SessionSignals();
      addTearDown(signals.close);

      final expiredEvents = <void>[];
      final sub = signals.stream.listen(expiredEvents.add);
      addTearDown(sub.cancel);

      final interceptor = AuthInterceptor(
        dio: dio,
        refreshDio: dio,
        storage: storage,
        signals: signals,
      );

      final reqOptions = RequestOptions(path: '/api/v1/customer/accounts');
      final reqCompleter = Completer<void>();
      interceptor.onRequest(
        reqOptions,
        _TestRequestHandler(onNext: (_) => reqCompleter.complete()),
      );
      await reqCompleter.future;
      expect(reqOptions.headers['Authorization'], 'Bearer jwt-secret-token');

      final errCompleter = Completer<void>();
      final err = DioException(
        requestOptions: reqOptions,
        type: DioExceptionType.badResponse,
        response: Response(requestOptions: reqOptions, statusCode: 401),
      );
      interceptor.onError(
        err,
        _TestErrorHandler(onNext: (_) => errCompleter.complete()),
      );
      await errCompleter.future;

      expect(storage.stored, isNull);
      expect(storage.clearCalls, 1);
      await Future<void>.delayed(Duration.zero);
      expect(expiredEvents, hasLength(1));
    });
  });

  group('Mobile Customer Sign-Up, Dashboard, and Transfer flows', () {
    final sampleProfile = CustomerProfile(
      customerId: 1,
      firstName: 'Nadia',
      lastName: 'Mansour',
      email: 'nadia@example.com',
      phone: null,
      status: 'active',
      createdAt: DateTime.utc(2026, 12, 6),
    );
    final sampleAccount = BankAccount(
      accountId: 1,
      accountNumber: '10000000000000005555',
      accountType: 'checking',
      currency: 'DZD',
      balance: '5000.00',
      status: 'active',
      openedAt: DateTime.utc(2026, 12, 6),
    );

    testWidgets('LoginScreen navigates to SignUpScreen and returns to Login on registration', (tester) async {
      final authRepo = _MockAuthRepository();
      final storage = _MemoryTokenStorage();
      when(
        () => authRepo.register(
          fullName: 'Nadia Mansour',
          email: 'nadia@example.com',
          password: 'Password123!',
        ),
      ).thenAnswer((_) async {});

      final router = GoRouter(
        initialLocation: '/login',
        routes: [
          GoRoute(path: '/login', builder: (context, state) => const LoginScreen()),
          GoRoute(path: '/signup', builder: (context, state) => const SignUpScreen()),
        ],
      );
      addTearDown(router.dispose);

      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            authRepositoryProvider.overrideWithValue(authRepo),
            tokenStorageProvider.overrideWithValue(storage),
          ],
          child: MaterialApp.router(routerConfig: router),
        ),
      );
      await tester.pumpAndSettle();

      await tester.tap(find.byKey(const Key('login_create_account')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('signup_full_name')), findsOneWidget);

      await tester.enterText(find.byKey(const Key('signup_full_name')), 'Nadia Mansour');
      await tester.enterText(find.byKey(const Key('signup_email')), 'nadia@example.com');
      await tester.enterText(find.byKey(const Key('signup_password')), 'Password123!');
      await tester.tap(find.byKey(const Key('signup_submit')));
      await tester.pumpAndSettle();

      verify(
        () => authRepo.register(
          fullName: 'Nadia Mansour',
          email: 'nadia@example.com',
          password: 'Password123!',
        ),
      ).called(1);
      expect(find.text('Account created! Sign in with your new credentials.'), findsOneWidget);
      expect(find.byKey(const Key('login_submit')), findsOneWidget);
    });

    testWidgets('DashboardScreen displays masked account number and balance', (tester) async {
      final authRepo = _MockAuthRepository();
      final bankingRepo = _MockBankingRepository();
      final storage = _MemoryTokenStorage()
        ..stored = const StoredSession(accessToken: 'jwt');
      when(() => authRepo.profile()).thenAnswer((_) async => sampleProfile);
      when(() => bankingRepo.fetchAccounts()).thenAnswer((_) async => [sampleAccount]);
      when(() => bankingRepo.fetchTransactions(limit: 5, offset: 0))
          .thenAnswer((_) async => const []);

      await tester.pumpWidget(
        ProviderScope(
          retry: (_, _) => null,
          overrides: [
            authRepositoryProvider.overrideWithValue(authRepo),
            bankingRepositoryProvider.overrideWithValue(bankingRepo),
            tokenStorageProvider.overrideWithValue(storage),
          ],
          child: const MaterialApp(home: Scaffold(body: DashboardScreen())),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.textContaining('************5555'), findsOneWidget);
      expect(find.text('5,000.00 DZD'), findsOneWidget);
    });

    testWidgets('TransferScreen shows SnackBar feedback on error and success', (tester) async {
      final authRepo = _MockAuthRepository();
      final bankingRepo = _MockBankingRepository();
      final storage = _MemoryTokenStorage()
        ..stored = const StoredSession(accessToken: 'jwt');
      final pending = _MemoryPendingStore();

      when(() => authRepo.profile()).thenAnswer((_) async => sampleProfile);
      when(() => bankingRepo.fetchAccounts()).thenAnswer((_) async => [sampleAccount]);
      when(() => bankingRepo.fetchTransactions(limit: 5, offset: 0))
          .thenAnswer((_) async => const []);

      var attempts = 0;
      when(
        () => bankingRepo.transfer(
          sourceAccountNumber: '10000000000000005555',
          destinationAccountNumber: '20000000000000009999',
          amount: '100.00',
          idempotencyKey: any(named: 'idempotencyKey'),
        ),
      ).thenAnswer((_) async {
        attempts++;
        if (attempts == 1) {
          throw const ApiException(
            kind: ApiFailureKind.conflict,
            message: 'Insufficient balance.',
          );
        }
        return const TransferResult(
          transferOutId: 10,
          transferInId: 11,
          sourceAccountNumber: '10000000000000005555',
          destinationAccountNumber: '20000000000000009999',
          amount: '100.00',
          currency: 'DZD',
          sourceBalance: '4900.00',
          replayed: false,
        );
      });

      await tester.pumpWidget(
        ProviderScope(
          retry: (_, _) => null,
          overrides: [
            authRepositoryProvider.overrideWithValue(authRepo),
            bankingRepositoryProvider.overrideWithValue(bankingRepo),
            tokenStorageProvider.overrideWithValue(storage),
            pendingTransferStoreProvider.overrideWithValue(pending),
          ],
          child: const MaterialApp(
            home: TransferScreen(initialAccountId: 1),
          ),
        ),
      );
      await tester.pumpAndSettle();

      await tester.enterText(
        find.byKey(const Key('transfer_destination')),
        '20000000000000009999',
      );
      await tester.enterText(find.byKey(const Key('transfer_amount')), '100');
      await tester.tap(find.byKey(const Key('transfer_review')));
      await tester.pumpAndSettle();

      await tester.tap(find.byKey(const Key('transfer_confirm')));
      await tester.pumpAndSettle();

      expect(find.byType(SnackBar), findsOneWidget);
      expect(find.text('Insufficient balance.'), findsWidgets);

      await tester.tap(find.byKey(const Key('transfer_review')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('transfer_confirm')));
      await tester.pumpAndSettle();

      expect(find.text('Transfer completed: 100.00 DZD sent.'), findsOneWidget);
      expect(find.byKey(const Key('transfer_success')), findsOneWidget);
    });
  });
}

class _TestRequestHandler extends RequestInterceptorHandler {
  _TestRequestHandler({required this.onNext});
  final void Function(RequestOptions) onNext;

  @override
  void next(RequestOptions requestOptions) => onNext(requestOptions);
}

class _TestErrorHandler extends ErrorInterceptorHandler {
  _TestErrorHandler({required this.onNext});
  final void Function(DioException) onNext;

  @override
  void next(DioException err) => onNext(err);
}
