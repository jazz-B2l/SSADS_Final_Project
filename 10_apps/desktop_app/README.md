# Bank Staff Desktop Platform (Lab Environment)

Desktop banking operations, security monitoring, and cryptographic ledger audit UI built for a university cybersecurity project (**secure database for a financial institution**).

> **LAB ENVIRONMENT — SYNTHETIC DATA ONLY**
> This application currently runs in UI-only mode on a deterministic synthetic dataset via a swappable `BankApi` mock layer (`src/renderer/api/mock`). No real customer data, real credentials, or external network services exist.

---

## Tech Stack

- **Desktop & Build**: Electron 34, Vite 6, React 19, TypeScript 5
- **Styling & Fonts**: Tailwind CSS v4 (logical CSS properties for RTL readiness), `@fontsource/inter` bundled locally (zero CDN calls)
- **Data, Charts & Validation**: TanStack Table v8, Recharts, Zod, Lucide React
- **Testing**: Vitest

---

## Setup & Scripts

```bash
# Install dependencies
npm install

# Launch Vite dev server + hardened Electron desktop window
npm run dev

# Run unit tests (RBAC matrix, masking helpers, idempotency & tamper detection)
npm run test

# Type-check and build Electron main, preload, and renderer bundles
npm run build
```

---

## Seeded Demo Accounts (Lab Use Only)

All 12 synthetic employees are seeded deterministically. Use the credentials below to test each role end-to-end:

| Role | Email | Password | 6-Digit MFA Code |
| --- | --- | --- | --- |
| `customer_service` | `cs@synthbank.local` | `LabBank!2026` | `123456` |
| `teller` | `teller@synthbank.local` | `LabBank!2026` | `123456` |
| `manager` | `manager@synthbank.local` | `LabBank!2026` | `123456` |
| `auditor` | `auditor@synthbank.local` | `LabBank!2026` | `123456` |

> Note: Entering 5 consecutive invalid passwords or MFA codes triggers a 60-second lockout countdown with generic non-enumerating error messages.

---

## Folder Map

```text
src/
├── main/
│   ├── index.ts                # Hardened BrowserWindow, strict CSP, navigation/window blocking, DevTools guard
│   └── ipc.ts                  # Typed IPC handlers
├── preload/
│   ├── index.ts                # Minimal contextBridge exposing typed window.bankDesktop API only
│   └── types.ts                # Global bridge declaration
└── renderer/
    ├── api/
    │   ├── types.ts            # Database-aligned entities & BankApi contract
    │   ├── client.ts           # Single API provider boundary (swap mockApi -> realApi here)
    │   └── mock/
    │       ├── seed.ts         # Deterministic synthetic data (40 customers, 60 accounts, 400 tx, etc.)
    │       └── mockApi.ts      # In-memory BankApi implementation + Lab Demo tamper controls
    ├── auth/
    │   └── AuthContext.tsx     # Memory-only token, 2-step login+MFA, lockout, 10m idle auto-lock
    ├── components/             # Reusable UI primitives (DataTable, FilterBar, MaskedValue, JsonDiff, etc.)
    ├── hooks/                  # useIdleLock, useTheme (memory-only)
    ├── i18n/en.ts              # Centralized English string catalog
    ├── pages/                  # All 11 application screens + 403 Forbidden page
    ├── permissions/matrix.ts   # Single source of truth RBAC permission & route matrix
    ├── styles/index.css        # Design tokens, logical CSS utilities, light/dark themes
    ├── tests/                  # Vitest unit test suites
    └── utils/                  # Masking, CSV injection sanitization, DZD formatting, UUID v4 helpers
```

---

## Permission Matrix

| Screen / Capability | `customer_service` | `teller` | `manager` | `auditor` |
| --- | :---: | :---: | :---: | :---: |
| **Overview Dashboard** | Customer & Account KPIs | + Tx KPIs & Chart | + Security KPIs & Alerts | Security & Integrity KPIs (No PII) |
| **Customers Directory & Profile** | Masked Profile & Masked Accounts | Masked Profile & Masked Accounts | Masked Profile & Masked Accounts | **403 Forbidden** |
| **Account Balances & Tx Amounts** | Hidden (`Restricted`, Status only) | Visible (`DZD`) | Visible (`DZD`) | **403 Forbidden** |
| **Create Deposit / Withdrawal** | **403 Forbidden** | Yes | Yes | **403 Forbidden** |
| **Reveal National ID / Address** | No | No | Yes (Requires Reason, Logged, 15s Auto-Hide) | No |
| **Freeze / Unfreeze Account** | No | No | Yes (Logged) | No |
| **Export Transactions CSV** | No | No | Yes (Logged, Formula-Sanitized) | No |
| **Monitoring (Logins, Audits, Alerts)** | **403 Forbidden** | **403 Forbidden** | Read-Only | Full + Alert Acknowledge/Resolve |
| **Incident Playbook** | **403 Forbidden** | **403 Forbidden** | Read-Only | Interactive Checklist |
| **Ledger Integrity & Tamper Demo** | **403 Forbidden** | **403 Forbidden** | **403 Forbidden** | Full Verification Access |
| **Settings** | Yes | Yes | Yes | Yes |

*(The DBA operates directly inside PostgreSQL and intentionally has no workstation screen in this application.)*

---

## Security Controls Implemented

1. **Electron Isolation**: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webviewTag: false`, `devTools: !app.isPackaged`, strict CSP headers, blocked `will-navigate` / `will-redirect` / `setWindowOpenHandler`, and minimal `contextBridge`.
2. **Zero Storage Persistence**: Session tokens, theme preferences, checklist state, and revealed PII live strictly in React/closure memory (`localStorage` and `sessionStorage` remain completely empty).
3. **Default Masking & 15s Auto-Hide Reveal**: National IDs (`******1234`), dates of birth, residential addresses, emails, phones, and account numbers are masked by default. Manager reveals require a justification, emit an audit log entry, display an access-logged notice, auto-hide after 15 seconds, and wipe the value from state.
4. **10-Minute Inactivity Auto-Lock**: Top-bar session timer counts down inactivity and unmounts protected views behind a password re-authentication dialog at timeout.
5. **Double-Submit Protection & Idempotency**: Every write button locks while in-flight, and every transaction form generates a UUID v4 `idempotency_key` deduplicated on the API boundary.

---

## How to Connect the Real API

1. Create `src/renderer/api/http/realApi.ts` implementing the `BankApi` interface defined in [types.ts](src/renderer/api/types.ts), mapping each method to your authenticated backend HTTPS endpoints (`POST /auth/login`, `POST /auth/mfa`, `GET /customers`, etc.) with the in-memory `Authorization: Bearer <sessionToken>` header.
2. Open [client.ts](src/renderer/api/client.ts) and swap the exported instance:
   ```ts
   import { createRealBankApi } from './http/realApi';

   export const bankApi: BankApi = createRealBankApi(import.meta.env.VITE_API_BASE_URL);
   export const labDemoControls = null;
   ```
3. Delete `src/renderer/api/mock/` completely. Because `labDemoControls` is `null` in production builds, the **"Simulate tampering"** Lab Demo banner on the Ledger Integrity screen disappears automatically without modifying any UI component.
4. Update the Electron `connect-src` CSP directive in `src/main/index.ts` and `vite.config.mts` to explicitly allow only your backend API origin.
