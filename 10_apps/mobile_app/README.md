# SSADS Mobile Banking Application

Customer mobile banking application for the **SSADS – Secured Systems Administration: Databases Security** project.

This Flutter application communicates exclusively with the FastAPI backend over REST APIs and never connects directly to PostgreSQL.

---

## Architecture

The codebase follows **MVVM + Riverpod + Dio + GoRouter + `flutter_secure_storage`**:

- **View (`lib/features/*/presentation/screens/`, `widgets/`)**: Flutter UI screens and reusable components (`AppShell`, `EmptyView`, `ErrorView`, `PrimaryButton`).
- **ViewModel (`lib/features/*/presentation/viewmodels/`)**: Riverpod `Notifier` and `AsyncNotifier` controllers (`SessionController`, `LoginController`, `DashboardController`, `AccountsController`, `TransactionHistoryController`, `TransactionFilterController`, `TransferController`).
- **Repository (`lib/features/*/data/`, `domain/`)**: `AuthRepositoryImpl` and `BankingRepositoryImpl` coordinating API requests and domain model mapping.
- **Data Source / Network (`lib/core/network/`)**: Shared `ApiClient` backed by `Dio` (`dioProvider`), centralized `ApiEndpoints`, `AuthInterceptor` (bearer token attachment + queued refresh), `RedactingLogInterceptor` (logs method, path, and status only in debug mode), and `ErrorMapper`.

---

## Routes

Configured in `lib/core/router/app_router.dart` with authentication-aware redirects (`lib/core/router/redirect.dart`):

- `/boot` – Initial session restoration
- `/login` – Customer login (email, password with visibility toggle, optional 6-digit TOTP)
- `/home` – Customer dashboard (welcome, multi-currency totals, quick transfer, accounts, recent transactions)
- `/accounts` & `/accounts/:id` – Masked account list & account details
- `/transactions` & `/transactions/:id` – Paginated transaction history with type filter & detail view
- `/transfer` – Money transfer flow (source selection, 20-digit destination, amount, review, idempotent submission, retry on uncertain network outcome)
- `/profile` – Customer profile & logout confirmation

---

## Configuration (`--dart-define`)

Runtime configuration is parsed by `AppConfig.fromEnvironment()` (`lib/core/config/app_config.dart`):

| Variable | Description | Default |
|---|---|---|
| `API_BASE_URL` | Absolute HTTPS backend URL | `https://127.0.0.1:8000` |
| `CERT_PIN_SHA256` | Comma-separated SHA-256 hex digests of leaf certificate DER | `""` (empty) |
| `ALLOW_CLEARTEXT_LOOPBACK` | Allow `http://` only for loopback lab hosts (`localhost`, `127.0.0.1`, `::1`, `10.0.2.2`) | `false` |

Example (local lab over HTTPS with certificate pinning):

```bash
flutter run \
  --dart-define=API_BASE_URL=https://api.ssads.local:8443 \
  --dart-define=CERT_PIN_SHA256=<64-char-sha256-hex>
```

Example (local loopback HTTP lab only):

```bash
flutter run \
  --dart-define=API_BASE_URL=http://10.0.2.2:8000 \
  --dart-define=ALLOW_CLEARTEXT_LOOPBACK=true
```

---

## Security & Certificate Pinning

- **Token Storage**: JWT access and refresh tokens are stored in `flutter_secure_storage` (`SecureTokenStorage`), never in `SharedPreferences`.
- **Safe Logging**: `RedactingLogInterceptor` logs only HTTP method, path, and status code in debug builds; headers, request bodies, passwords, and tokens are never logged.
- **TLS & Certificate Pinning**: `CertificatePinning` (`lib/core/security/certificate_pinning.dart`) validates the leaf certificate's SHA-256 DER digest on top of platform TLS trust validation—it never bypasses invalid certificates.
  - **Generating a pin** from a PEM certificate:
    ```bash
    openssl x509 -in server.crt -outform DER | sha256sum
    ```
  - **Pin rotation**: Supply both the current and next leaf certificate SHA-256 digests as a comma-separated list in `CERT_PIN_SHA256` before rotating the server certificate, then remove the old pin once clients have updated.
  - **Current status**: Certificate pinning logic is implemented and unit-tested against synthetic DER bytes (`test/core/security_and_config_test.dart`). End-to-end pinning against the live FastAPI server remains to be tested once the backend TLS certificate and mounted routers are deployed.
- **Transfer Idempotency**: `TransferController` generates one UUID v4 idempotency key per logical transfer, persists it in `flutter_secure_storage` (`SecurePendingTransferStore`), and reuses the exact same key when retrying after timeouts or connection errors.

---

## Backend Endpoints

Centralized in `lib/core/network/api_endpoints.dart`:

- `POST /api/v1/auth/customer/login`
- `POST /api/v1/auth/refresh`
- `GET /api/v1/customer/profile`
- `GET /api/v1/customer/accounts`
- `GET /api/v1/customer/accounts/{accountId}`
- `GET /api/v1/customer/transactions`
- `POST /api/v1/customer/transfers`

> **Note:** The backend schemas and services exist in `backend/app/schemas/` and `backend/app/services/banking_service.py`, while the FastAPI router files mounting these paths are not yet present in `backend/app/api/`.

---

## Development & Testing

```bash
flutter pub get
flutter analyze
flutter test
```
