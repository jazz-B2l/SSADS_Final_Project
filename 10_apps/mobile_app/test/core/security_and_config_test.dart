import 'dart:convert';

import 'package:crypto/crypto.dart';
import 'package:dio/dio.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mocktail/mocktail.dart';
import 'package:ssads_mobile/core/config/app_config.dart';
import 'package:ssads_mobile/core/constants/storage_keys.dart';
import 'package:ssads_mobile/core/errors/api_exception.dart';
import 'package:ssads_mobile/core/errors/error_mapper.dart';
import 'package:ssads_mobile/core/router/redirect.dart';
import 'package:ssads_mobile/core/security/certificate_pinning.dart';
import 'package:ssads_mobile/core/security/secure_token_storage.dart';
import 'package:ssads_mobile/core/security/token_storage.dart';
import 'package:ssads_mobile/core/utils/account_mask.dart';
import 'package:ssads_mobile/core/utils/money.dart';
import 'package:ssads_mobile/features/accounts/domain/models/bank_account.dart';

class _MockFlutterSecureStorage extends Mock implements FlutterSecureStorage {}

void main() {
  group('AppConfig.parse', () {
    test('accepts HTTPS URL and normalizes trailing slashes and SHA-256 pins', () {
      final pin = 'AA:BB:' * 16;
      final cleanPin = pin.replaceAll(':', '').toLowerCase();
      final config = AppConfig.parse(
        baseUrl: 'https://api.ssads.local///',
        pinList: cleanPin.toUpperCase(),
        allowCleartextLoopback: false,
      );
      expect(config.apiBaseUrl, 'https://api.ssads.local');
      expect(config.pinningActive, isTrue);
      expect(config.certificatePins, [cleanPin]);
    });

    test('rejects cleartext HTTP for non-loopback hosts', () {
      expect(
        () => AppConfig.parse(
          baseUrl: 'http://api.ssads.local',
          pinList: '',
          allowCleartextLoopback: true,
        ),
        throwsFormatException,
      );
    });

    test('allows cleartext HTTP only when explicitly enabled for loopback', () {
      final config = AppConfig.parse(
        baseUrl: 'http://127.0.0.1:8000',
        pinList: '',
        allowCleartextLoopback: true,
      );
      expect(config.apiBaseUrl, 'http://127.0.0.1:8000');
      expect(config.pinningActive, isFalse);
    });

    test('rejects invalid SHA-256 pin format', () {
      expect(
        () => AppConfig.parse(
          baseUrl: 'https://api.ssads.local',
          pinList: 'not-a-pin',
          allowCleartextLoopback: false,
        ),
        throwsFormatException,
      );
    });
  });

  group('CertificatePinning', () {
    test('matches DER SHA-256 digest and rejects mismatches', () {
      final der = utf8.encode('synthetic-der-certificate');
      final digest = sha256.convert(der).toString();
      expect(CertificatePinning.pinMatchesDer(der, [digest]), isTrue);
      expect(CertificatePinning.pinMatchesDer(der, ['0' * 64]), isFalse);
      expect(CertificatePinning.approve(null, [digest]), isFalse);
      expect(CertificatePinning.approve(null, const []), isTrue);
    });
  });

  group('SecureTokenStorage', () {
    late _MockFlutterSecureStorage storage;
    late SecureTokenStorage tokenStorage;

    setUp(() {
      storage = _MockFlutterSecureStorage();
      tokenStorage = SecureTokenStorage(storage);
    });

    test('writes, reads, and clears access and refresh tokens', () async {
      when(
        () => storage.write(key: any(named: 'key'), value: any(named: 'value')),
      ).thenAnswer((_) async {});
      when(() => storage.read(key: StorageKeys.accessToken)).thenAnswer((_) async => 'access-123');
      when(() => storage.read(key: StorageKeys.refreshToken)).thenAnswer((_) async => 'refresh-456');
      when(() => storage.delete(key: any(named: 'key'))).thenAnswer((_) async {});

      await tokenStorage.write(
        const StoredSession(accessToken: 'access-123', refreshToken: 'refresh-456'),
      );
      verify(() => storage.write(key: StorageKeys.accessToken, value: 'access-123')).called(1);
      verify(() => storage.write(key: StorageKeys.refreshToken, value: 'refresh-456')).called(1);

      final readBack = await tokenStorage.read();
      expect(readBack?.accessToken, 'access-123');
      expect(readBack?.refreshToken, 'refresh-456');

      await tokenStorage.clear();
      verify(() => storage.delete(key: StorageKeys.accessToken)).called(1);
      verify(() => storage.delete(key: StorageKeys.refreshToken)).called(1);
    });
  });

  group('ErrorMapper', () {
    test('marks timeouts and connection errors as uncertain', () {
      final req = RequestOptions(path: '/api/v1/customer/transfers');
      final timeout = ErrorMapper.fromDio(
        DioException(requestOptions: req, type: DioExceptionType.receiveTimeout),
      );
      final network = ErrorMapper.fromDio(
        DioException(requestOptions: req, type: DioExceptionType.connectionError),
      );
      expect(timeout.kind, ApiFailureKind.timeout);
      expect(timeout.uncertain, isTrue);
      expect(network.kind, ApiFailureKind.network);
      expect(network.uncertain, isTrue);
    });

    test('redacts unsafe backend error details containing SQL or secrets', () {
      final req = RequestOptions(path: '/api/v1/auth/customer/login');
      final err = DioException(
        requestOptions: req,
        type: DioExceptionType.badResponse,
        response: Response(
          requestOptions: req,
          statusCode: 400,
          data: {'detail': 'SELECT * FROM customers failed in postgres'},
        ),
      );
      final mapped = ErrorMapper.fromDio(err);
      expect(mapped.kind, ApiFailureKind.badRequest);
      expect(mapped.message, 'The request could not be accepted.');
    });
  });

  group('MoneyMath & AccountMask', () {
    test('sums active accounts per currency using minor units', () {
      final now = DateTime.utc(2025, 1, 1);
      final accounts = [
        BankAccount(
          accountId: 1,
          accountNumber: '12345678901234567890',
          accountType: 'checking',
          currency: 'DZD',
          balance: '1000.50',
          status: 'active',
          openedAt: now,
        ),
        BankAccount(
          accountId: 2,
          accountNumber: '12345678901234567891',
          accountType: 'savings',
          currency: 'DZD',
          balance: '250.75',
          status: 'active',
          openedAt: now,
        ),
        BankAccount(
          accountId: 3,
          accountNumber: '12345678901234567892',
          accountType: 'checking',
          currency: 'DZD',
          balance: '999.00',
          status: 'frozen',
          openedAt: now,
        ),
        BankAccount(
          accountId: 4,
          accountNumber: '12345678901234567893',
          accountType: 'checking',
          currency: 'EUR',
          balance: '42.10',
          status: 'active',
          openedAt: now,
        ),
      ];
      expect(MoneyMath.availableTotals(accounts), {'DZD': '1251.25', 'EUR': '42.10'});
      expect(maskAccountNumber('12345678901234567890'), '************7890');
    });
  });

  group('resolveRedirect', () {
    test('enforces auth-aware routing across states', () {
      expect(resolveRedirect(access: SessionAccess.loading, location: '/home'), '/boot');
      expect(resolveRedirect(access: SessionAccess.loading, location: '/boot'), isNull);
      expect(resolveRedirect(access: SessionAccess.signedOut, location: '/home'), '/login');
      expect(resolveRedirect(access: SessionAccess.signedOut, location: '/login'), isNull);
      expect(resolveRedirect(access: SessionAccess.signedOut, location: '/signup'), isNull);
      expect(resolveRedirect(access: SessionAccess.signedIn, location: '/login'), '/home');
      expect(resolveRedirect(access: SessionAccess.signedIn, location: '/signup'), '/home');
      expect(resolveRedirect(access: SessionAccess.signedIn, location: '/boot'), '/home');
      expect(resolveRedirect(access: SessionAccess.signedIn, location: '/accounts'), isNull);
    });
  });
}
