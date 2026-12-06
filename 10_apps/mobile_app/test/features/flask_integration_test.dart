import 'dart:async';

import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mocktail/mocktail.dart';
import 'package:ssads_mobile/core/config/app_config.dart';
import 'package:ssads_mobile/core/errors/api_exception.dart';
import 'package:ssads_mobile/core/network/api_client.dart';
import 'package:ssads_mobile/core/network/api_endpoints.dart';
import 'package:ssads_mobile/core/network/interceptors/auth_interceptor.dart';
import 'package:ssads_mobile/core/security/session_signals.dart';
import 'package:ssads_mobile/core/security/token_storage.dart';
import 'package:ssads_mobile/features/auth/data/auth_repository_impl.dart';
import 'package:ssads_mobile/features/banking/data/banking_repository_impl.dart';

class _MockApiClient extends Mock implements ApiClient {}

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
  group('Flask Port 5002 alignment', () {
    test('default AppConfig points to Android emulator Flask /api URL', () {
      final config = AppConfig.fromEnvironment();
      expect(config.apiBaseUrl, 'http://10.0.2.2:5002/api');
      expect(config.allowCleartextLoopback, isTrue);
    });

    test('AuthRepositoryImpl.login posts to /login and saves JWT in secure storage', () async {
      final client = _MockApiClient();
      final storage = _MemoryTokenStorage();
      final signals = SessionSignals();
      addTearDown(signals.close);

      when(
        () => client.post(
          ApiEndpoints.login,
          any(),
          skipAuth: true,
        ),
      ).thenAnswer(
        (_) async => {
          'token': 'JWT_TOKEN_HERE',
          'message': 'Success',
        },
      );

      final repo = AuthRepositoryImpl(client, storage, signals);
      final tokens = await repo.login(
        email: 'john.doe@example.com',
        password: 'Password123!',
      );

      expect(tokens.accessToken, 'JWT_TOKEN_HERE');
      expect(storage.stored?.accessToken, 'JWT_TOKEN_HERE');
    });

    test('BankingRepositoryImpl maps getAccounts to /accounts and transfer to /transfer', () async {
      final client = _MockApiClient();
      final storage = _MemoryTokenStorage();
      final pending = _MemoryPendingStore();
      final signals = SessionSignals();
      addTearDown(signals.close);

      when(() => client.get(ApiEndpoints.accounts)).thenAnswer(
        (_) async => {
          'accounts': [
            {
              'account_id': 1,
              'account_number': '10000000000000000001',
              'account_type': 'checking',
              'currency': 'DZD',
              'balance': '5000.00',
              'status': 'active',
              'opened_at': '2026-12-06T00:00:00Z',
            },
          ],
        },
      );
      when(() => client.post(ApiEndpoints.transfers, any())).thenAnswer(
        (_) async => {
          'status': 'completed',
          'from_account': 1,
          'to_account': 3,
          'amount': '100.00',
        },
      );

      final repo = BankingRepositoryImpl(client, storage, pending, signals);
      final accounts = await repo.getAccounts();
      expect(accounts, hasLength(1));
      expect(accounts.first.balance, '5000.00');

      final res = await repo.transfer(
        sourceAccountNumber: '10000000000000000001',
        destinationAccountNumber: '20000000000000000001',
        amount: '100.00',
        idempotencyKey: '11111111-1111-4111-8111-111111111111',
      );
      expect(res.amount, '100.00');
      expect(res.sourceAccountNumber, '10000000000000000001');
    });

    test('AuthInterceptor attaches Bearer JWT and logs out + clears storage on 401', () async {
      final dio = Dio(BaseOptions(baseUrl: 'http://127.0.0.1:5002/api'));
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

      final reqOptions = RequestOptions(path: '/accounts');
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

    test('BankingRepositoryImpl clears storage on 401 ApiException', () async {
      final client = _MockApiClient();
      final storage = _MemoryTokenStorage()
        ..stored = const StoredSession(accessToken: 'stale');
      final pending = _MemoryPendingStore();
      final signals = SessionSignals();
      addTearDown(signals.close);

      when(() => client.get(ApiEndpoints.accounts)).thenThrow(
        const ApiException(kind: ApiFailureKind.unauthorized, message: 'Expired'),
      );

      final repo = BankingRepositoryImpl(client, storage, pending, signals);
      await expectLater(repo.getAccounts(), throwsA(isA<ApiException>()));
      expect(storage.stored, isNull);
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
