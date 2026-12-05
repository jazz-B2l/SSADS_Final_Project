import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mocktail/mocktail.dart';
import 'package:ssads_mobile/core/errors/api_exception.dart';
import 'package:ssads_mobile/core/network/dio_provider.dart';
import 'package:ssads_mobile/core/security/token_storage.dart';
import 'package:ssads_mobile/features/auth/data/auth_repository_impl.dart';
import 'package:ssads_mobile/features/auth/domain/auth_repository.dart';
import 'package:ssads_mobile/features/auth/domain/models/auth_tokens.dart';
import 'package:ssads_mobile/features/auth/domain/models/customer_profile.dart';
import 'package:ssads_mobile/features/auth/presentation/screens/login_screen.dart';
import 'package:ssads_mobile/features/auth/presentation/viewmodels/login_controller.dart';
import 'package:ssads_mobile/features/auth/presentation/viewmodels/session_controller.dart';
import 'package:ssads_mobile/features/banking/data/banking_repository_impl.dart';

class _MockAuthRepository extends Mock implements AuthRepository {}

class _MockTokenStorage extends Mock implements TokenStorage {}

class _MockPendingTransferStore extends Mock implements PendingTransferStore {}

void main() {
  setUpAll(() {
    registerFallbackValue(const StoredSession(accessToken: 'fallback'));
  });

  group('validateLogin', () {
    test('validates email, password, and optional 6-digit TOTP', () {
      expect(validateLogin(email: 'bad', password: 'secret'), isNotNull);
      expect(validateLogin(email: 'a@b.com', password: ''), isNotNull);
      expect(validateLogin(email: 'a@b.com', password: 'secret', totpCode: '123'), isNotNull);
      expect(validateLogin(email: 'a@b.com', password: 'secret', totpCode: '123456'), isNull);
      expect(validateLogin(email: 'a@b.com', password: 'secret'), isNull);
    });
  });

  group('SessionController', () {
    late _MockAuthRepository authRepo;
    late _MockTokenStorage tokenStorage;
    late _MockPendingTransferStore pendingStore;

    setUp(() {
      authRepo = _MockAuthRepository();
      tokenStorage = _MockTokenStorage();
      pendingStore = _MockPendingTransferStore();
      when(() => tokenStorage.clear()).thenAnswer((_) async {});
      when(() => pendingStore.clear()).thenAnswer((_) async {});
    });

    test('restores signed-out when no token is stored', () async {
      when(() => tokenStorage.read()).thenAnswer((_) async => null);
      final container = ProviderContainer(
        overrides: [
          authRepositoryProvider.overrideWithValue(authRepo),
          tokenStorageProvider.overrideWithValue(tokenStorage),
          pendingTransferStoreProvider.overrideWithValue(pendingStore),
        ],
      );
      addTearDown(container.dispose);

      container.read(sessionProvider);
      await container.read(sessionProvider.notifier).ready;
      expect(container.read(sessionProvider), isA<SessionSignedOut>());
    });

    test('clears tokens and signs out on 401 unauthorized profile load', () async {
      when(() => tokenStorage.read()).thenAnswer(
        (_) async => const StoredSession(accessToken: 'expired'),
      );
      when(() => authRepo.profile()).thenThrow(
        const ApiException(kind: ApiFailureKind.unauthorized, message: 'Expired'),
      );
      final container = ProviderContainer(
        overrides: [
          authRepositoryProvider.overrideWithValue(authRepo),
          tokenStorageProvider.overrideWithValue(tokenStorage),
          pendingTransferStoreProvider.overrideWithValue(pendingStore),
        ],
      );
      addTearDown(container.dispose);

      container.read(sessionProvider);
      await container.read(sessionProvider.notifier).ready;
      expect(container.read(sessionProvider), isA<SessionSignedOut>());
      verify(() => tokenStorage.clear()).called(1);
    });

    test('signIn stores tokens and loads profile, signOut clears both', () async {
      when(() => tokenStorage.read()).thenAnswer((_) async => null);
      when(() => tokenStorage.write(any())).thenAnswer((_) async {});
      when(() => authRepo.profile()).thenAnswer(
        (_) async => CustomerProfile(
          customerId: 7,
          firstName: 'Karim',
          lastName: 'Ziani',
          email: 'karim@example.com',
          phone: null,
          status: 'active',
          createdAt: DateTime.utc(2025, 1, 1),
        ),
      );
      final container = ProviderContainer(
        overrides: [
          authRepositoryProvider.overrideWithValue(authRepo),
          tokenStorageProvider.overrideWithValue(tokenStorage),
          pendingTransferStoreProvider.overrideWithValue(pendingStore),
        ],
      );
      addTearDown(container.dispose);

      container.read(sessionProvider);
      await container.read(sessionProvider.notifier).ready;

      await container.read(sessionProvider.notifier).signIn(
        const AuthTokens(
          accessToken: 'jwt-abc',
          refreshToken: 'ref-xyz',
          tokenType: 'bearer',
          expiresIn: 900,
          actorType: 'customer',
          actorId: 7,
        ),
      );
      expect(container.read(sessionProvider), isA<SessionSignedIn>());

      await container.read(sessionProvider.notifier).signOut();
      expect(container.read(sessionProvider), isA<SessionSignedOut>());
      verify(() => tokenStorage.clear()).called(1);
      verify(() => pendingStore.clear()).called(1);
    });
  });

  group('LoginScreen', () {
    testWidgets('toggles password visibility and shows backend error', (tester) async {
      final authRepo = _MockAuthRepository();
      final tokenStorage = _MockTokenStorage();
      when(() => tokenStorage.read()).thenAnswer((_) async => null);
      when(
        () => authRepo.login(
          email: 'user@example.com',
          password: 'wrong',
          totpCode: '',
        ),
      ).thenThrow(
        const ApiException(kind: ApiFailureKind.unauthorized, message: 'Invalid credentials.'),
      );

      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            authRepositoryProvider.overrideWithValue(authRepo),
            tokenStorageProvider.overrideWithValue(tokenStorage),
          ],
          child: const MaterialApp(home: LoginScreen()),
        ),
      );

      expect(find.byIcon(Icons.visibility), findsOneWidget);
      await tester.tap(find.byIcon(Icons.visibility));
      await tester.pump();
      expect(find.byIcon(Icons.visibility_off), findsOneWidget);

      await tester.enterText(find.byKey(const Key('login_email')), 'user@example.com');
      await tester.enterText(find.byKey(const Key('login_password')), 'wrong');
      await tester.tap(find.byKey(const Key('login_submit')));
      await tester.pumpAndSettle();

      expect(find.byKey(const Key('login_error')), findsOneWidget);
      expect(find.text('Invalid credentials.'), findsOneWidget);
    });
  });
}
