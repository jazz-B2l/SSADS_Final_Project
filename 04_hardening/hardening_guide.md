# SSADS Phase 4: PostgreSQL 16 & Windows OS Hardening Guide

This guide provides the exact configuration directives for hardening **PostgreSQL 16** on **Windows** (`C:\Program Files\PostgreSQL\16\data\`) and securing the underlying Windows host for the `ssads_secure` database.

---

## 1. TLS / SSL Certificate Preparation (Lab Setup on Windows)

Before enabling `ssl = on` in `postgresql.conf`, generate a server certificate and private key inside the PostgreSQL data directory (`C:\Program Files\PostgreSQL\16\data\`) using OpenSSL (run PowerShell as Administrator):

```powershell
cd "C:\Program Files\PostgreSQL\16\data"

# Generate 2048-bit RSA key and self-signed X.509 certificate (valid 365 days)
openssl req -new -x509 -days 365 -nodes -text `
  -out server.crt `
  -keyout server.key `
  -subj "/CN=localhost"

# Restrict server.key so ONLY Administrators, SYSTEM, and the PostgreSQL service account can read it
icacls server.key /inheritance:r
icacls server.key /grant:r "NT SERVICE\postgresql-x64-16:R" "Administrators:F" "SYSTEM:F"
```

---

## 2. `postgresql.conf` Hardening Directives

Open `C:\Program Files\PostgreSQL\16\data\postgresql.conf` and add or modify the following lines:

### A. Enforce TLS / SSL (Data in Transit)

```ini
#------------------------------------------------------------------------------
# CONNECTIONS AND AUTHENTICATION - TLS/SSL
#------------------------------------------------------------------------------
listen_addresses = 'localhost'        # Bind only to loopback (or specific internal app IP)
ssl = on
ssl_cert_file = 'C:/Program Files/PostgreSQL/16/data/server.crt'
ssl_key_file = 'C:/Program Files/PostgreSQL/16/data/server.key'
ssl_min_protocol_version = 'TLSv1.2'
ssl_prefer_server_ciphers = on
password_encryption = scram-sha-256
```

### B. Enable `pgAudit` (Object & Role-Level Auditing)

```ini
#------------------------------------------------------------------------------
# CUSTOMIZED OPTIONS - PGAUDIT
#------------------------------------------------------------------------------
shared_preload_libraries = 'pgaudit'
pgaudit.log = 'write, ddl, role, misc'
pgaudit.log_catalog = off
pgaudit.log_parameter = on
pgaudit.log_relation = on
```

> **Note:** After modifying `shared_preload_libraries` and restarting the PostgreSQL 16 service, enable the extension inside `ssads_secure`:
> ```sql
> CREATE EXTENSION IF NOT EXISTS pgaudit;
> ```
> *(If using an EnterpriseDB Windows build where `pgaudit.dll` is not pre-bundled in `C:\Program Files\PostgreSQL\16\lib\`, compile/install `pgaudit.dll` into `\lib\` and `pgaudit.control` into `\share\extension\` before setting `shared_preload_libraries = 'pgaudit'`, or PostgreSQL will refuse to start until the DLL is present. Native PostgreSQL logging below remains active independently.)*

### C. Native PostgreSQL Logging (Connections & Full Statement Trail)

```ini
#------------------------------------------------------------------------------
# REPORTING AND LOGGING
#------------------------------------------------------------------------------
logging_collector = on
log_directory = 'log'
log_filename = 'postgresql-%Y-%m-%d.log'
log_connections = on
log_disconnections = on
log_statement = 'all'
log_line_prefix = '%m [%p] %q%u@%d/%a '
log_timezone = 'UTC'
```

---

## 3. `pg_hba.conf` Hardening Directives

Open `C:\Program Files\PostgreSQL\16\data\pg_hba.conf`. Remove permissive `trust` or `md5` rules and replace the connection rules with the following exact configuration to **reject all non-SSL connections** and **enforce `hostssl` with `scram-sha-256`**:

```text
# TYPE  DATABASE        USER            ADDRESS                 METHOD

# 1. Explicitly REJECT all cleartext (non-SSL) TCP/IP connections (IPv4 & IPv6)
hostnossl all           all             0.0.0.0/0               reject
hostnossl all           all             ::/0                    reject

# 2. Enforce TLS (hostssl) and SCRAM-SHA-256 on loopback for SSADS API & Admin
hostssl ssads_secure    postgres        127.0.0.1/32            scram-sha-256
hostssl ssads_secure    postgres        ::1/128                 scram-sha-256
hostssl ssads_secure    api_login       127.0.0.1/32            scram-sha-256
hostssl ssads_secure    api_login       ::1/128                 scram-sha-256
hostssl all             all             127.0.0.1/32            scram-sha-256
hostssl all             all             ::1/128                 scram-sha-256

# 3. Default-deny all external/remote hosts
host    all             all             0.0.0.0/0               reject
host    all             all             ::/0                    reject
```

### Apply & Verify Configuration

Restart the PostgreSQL 16 service in an Administrator PowerShell:

```powershell
Restart-Service postgresql-x64-16
```

Verify TLS enforcement (`psql` should succeed with `sslmode=require` and fail if `sslmode=disable`):

```powershell
# Should be REJECTED by pg_hba.conf (hostnossl ... reject)
psql "host=127.0.0.1 port=5432 dbname=ssads_secure user=postgres sslmode=disable"

# Should SUCCEED over TLS and print SSL cipher details
psql "host=127.0.0.1 port=5432 dbname=ssads_secure user=postgres sslmode=require" -c "SELECT version(), ssl_is_used();"
```

---

## 4. Windows OS Hardening Measures

- **Full-Disk Encryption with BitLocker (Data at Rest):** Enable **BitLocker Drive Encryption** (AES-256 with TPM protector) on the volume storing `C:\Program Files\PostgreSQL\16\data\` and backup archives (`backup_bank.dump`). This ensures database data files, Write-Ahead Logs (WAL), temporary sort files, and backups cannot be read offline if physical disks are lost, stolen, or improperly decommissioned.
- **Windows Defender Firewall Rules for Port `5432` (Network Isolation):** Configure an explicit **Windows Defender Firewall** inbound policy blocking TCP port `5432` on Public and Domain profiles (`New-NetFirewallRule -DisplayName "PostgreSQL Restrict 5432" -Direction Inbound -Protocol TCP -LocalPort 5432 -Action Block`), allowing connections strictly from `127.0.0.1` (or dedicated internal application server IPs) so the database engine is never exposed to untrusted LAN/WAN clients.
- **Restrict NTFS Permissions on PostgreSQL `bin/` and `data/` Folders (Least Privilege):** Remove inherited read/write permissions for standard `Users` and `Authenticated Users` on `C:\Program Files\PostgreSQL\16\bin` and `C:\Program Files\PostgreSQL\16\data` using `icacls`, granting access exclusively to `SYSTEM`, `Administrators`, and the dedicated low-privilege PostgreSQL Windows service account (`NT SERVICE\postgresql-x64-16`). This prevents unprivileged local accounts from reading raw table files, stealing TLS private keys (`server.key`), or replacing PostgreSQL executables (DLL/binary hijacking).
