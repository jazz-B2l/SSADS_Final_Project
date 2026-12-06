# SSADS Mobile Application – Implementation Status

**Project Location:** `10_apps/mobile_app/` (`pubspec.yaml` package name: `ssads_mobile`)  
**Last Updated:** 2026-12-06 (Integrated with FastAPI Backend `:8000` & Sign-Up Flow)

---

## 1. Current Architecture

The application follows **MVVM + Riverpod + Dio + GoRouter + `flutter_secure_storage`**:

- **View (`lib/features/*/presentation/screens/`, `widgets/`)**: Flutter UI screens and reusable widgets (`AppShell`, `EmptyView`, `ErrorView`, `PrimaryButton`).
- **ViewModel (`lib/features/*/presentation/viewmodels/`)**: Riverpod `Notifier` and `AsyncNotifier` controllers (`SessionController`, `LoginController`, `DashboardController`, `AccountsController`, `TransactionHistoryController`, `TransactionFilterController`, `TransferController`).
- **Repository (`lib/features/*/data/`, `domain/`)**: `AuthRepositoryImpl` and `BankingRepositoryImpl` coordinating API calls, JSON parsing, and domain model mapping.
- **Data Source / Network (`lib/core/network/`)**: Shared `ApiClient` backed by `Dio` (`dioProvider`), centralized `ApiEndpoints`, `AuthInterceptor` (bearer injection + queued token refresh), `RedactingLogInterceptor` (method/path/status only in debug mode), and `ErrorMapper`.
- **Security (`lib/core/security/`, `lib/core/config/`)**: `SecureTokenStorage` (`flutter_secure_storage`), `SecurePendingTransferStore`, `CertificatePinning` (leaf DER SHA-256), `AppConfig` (HTTPS-only with explicit `ALLOW_CLEARTEXT_LOOPBACK` opt-in for local lab hosts).
- **Navigation (`lib/core/router/`)**: `GoRouter` with `/boot`, `/login`, `/signup`, `/transfer`, and `StatefulShellRoute.indexedStack` for `/home`, `/accounts` (`:id`), `/transactions` (`:id`), and `/profile`, guarded by `resolveRedirect`.
- **Localization Readiness**: `MaterialApp.router` configured with `en`, `fr`, `ar` locales and `Global*Localizations.delegate`.

---

## 2. Completed Work & Bugs Fixed

- **Fixed all pre-existing relative import errors (113 analyzer issues resolved to 0)**:
  - Corrected relative import paths in `auth_repository.dart`, `session_controller.dart`, `accounts_controller.dart`, `dashboard_controller.dart`, `transaction_history_controller.dart`, `transfer_controller.dart`, and `transactions_screen.dart`.
  - Removed unused imports in `banking_repository_impl.dart` and `transactions_screen.dart`.
- **Fixed `TransferController._restore()` disposal race**:
  - Guarded `if (!ref.mounted) return;` before accessing `ref.read(pendingTransferStoreProvider)` in `_restore()`.
- **Post-transfer state refresh**:
  - `TransferController.submit()` now invalidates `accountsProvider`, `dashboardProvider`, and `transactionHistoryProvider` on transfer completion.
- **Pull-to-refresh**:
  - Added `RefreshIndicator` to `AccountsScreen` and `TransactionsScreen`.
- **Automated Test Suite**:
  - Replaced template `test/widget_test.dart` and added `test/core/security_and_config_test.dart`, `test/features/auth_test.dart`, and `test/features/banking_and_transfers_test.dart` (22 tests covering config/HTTPS, certificate pinning, secure storage, error redaction, money math, account masking, GoRouter redirect, login/session controllers, transfer validation, idempotency key reuse, pagination, and screen states).
- **Documentation**:
  - Updated `mobile_app/README.md` with architecture, `--dart-define` configuration, certificate pinning setup/rotation, and test instructions.

---

## 3. Verification Status

- **FastAPI Endpoint Alignment**: `AuthRepositoryImpl`, `BankingRepositoryImpl`, `ApiEndpoints`, `AuthInterceptor`, and `ErrorMapper` are wired to the mounted FastAPI `/api/v1/*` routes (`POST /api/v1/auth/register`, `POST /api/v1/auth/customer/login`, `POST /api/v1/auth/refresh`, `POST /api/v1/auth/logout`, `GET /api/v1/customer/profile`, `GET /api/v1/customer/accounts`, `GET /api/v1/customer/transactions`, `POST /api/v1/customer/transfers`), with `test/features/mobile_integration_test.dart` covering the mobile integration flow.
- **Pending Local Flutter SDK Run**: Flutter/Dart SDK is not installed on the current Windows host, so `flutter analyze` and `flutter test` on the updated sign-up + FastAPI integration changes remain to be executed in an environment with Flutter SDK installed.

---

## 4. Remaining / Deployment Verification Requirements

- **Live Flutter Test & Analyzer Re-Run**: Run `flutter analyze` and `flutter test` after `flutter pub get` on a machine with Flutter SDK installed.
- **Live Certificate Pinning Verification**: `CertificatePinning` is unit-tested against synthetic DER bytes; end-to-end pinning against the deployed FastAPI TLS certificate must be verified once the server certificate and `CERT_PIN_SHA256` are provisioned.
- **Localization Strings**: `MaterialApp.router` supports `en`, `fr`, and `ar` locales via Flutter's built-in delegates, while custom ARB translation files (`app_en.arb`, `app_fr.arb`, `app_ar.arb`) have not been added yet.
