"""Synthetic SSADS lab identities. Not production accounts."""

from uuid import UUID

CUSTOMER_PASSWORD = "LabCustomer#2026"
EMPLOYEE_PASSWORD = "LabEmployee#2026"
DEMO_TRANSFER_KEY = UUID("11111111-1111-4111-8111-111111111111")
DEMO_TRANSFER_AMOUNT = "1500.00"

CUSTOMERS = [
    {
        "first_name": "Amira",
        "last_name": "Benali",
        "email": "amira.benali@example.com",
        "phone": "+213555000001",
        "national_id": "100000000000000001",
        "address": "1 Rue des Oliviers, Alger",
        "dob": "1992-04-12",
        "totp": None,
        "accounts": [
            ("00000000000000000001", "checking", "50000.00"),
            ("00000000000000000002", "savings", "10000.00"),
        ],
    },
    {
        "first_name": "Yanis",
        "last_name": "Haddad",
        "email": "yanis.haddad@example.com",
        "phone": "+213555000002",
        "national_id": "100000000000000002",
        "address": "8 Cite des Pins, Oran",
        "dob": "1988-11-03",
        "totp": None,
        "accounts": [
            ("00000000000000000003", "checking", "25000.00"),
        ],
    },
    {
        "first_name": "Leila",
        "last_name": "Messaoudi",
        "email": "leila.messaoudi@example.com",
        "phone": "+213555000003",
        "national_id": "100000000000000003",
        "address": "12 Lotissement Est, Constantine",
        "dob": "1996-07-21",
        "totp": "LABLEILAMFAAAAAAA",
        "accounts": [
            ("00000000000000000004", "checking", "1000.00"),
        ],
    },
]

EMPLOYEES = [
    {
        "full_name": "Sarah Khelifi",
        "email": "sarah.khelifi@example.com",
        "job_role": "customer_service",
        "department": "Retail",
        "totp": "LABSARAHCSAAAAAAA",
    },
    {
        "full_name": "Karim Bensalem",
        "email": "karim.bensalem@example.com",
        "job_role": "teller",
        "department": "Branch",
        "totp": "LABKARIMTELLERAA",
    },
    {
        "full_name": "Nora Cherif",
        "email": "nora.cherif@example.com",
        "job_role": "manager",
        "department": "Branch",
        "totp": "LABNORAMGRAAAAAAA",
    },
    {
        "full_name": "Adam Ouali",
        "email": "adam.ouali@example.com",
        "job_role": "auditor",
        "department": "Security",
        "totp": "LABADAMAUDITORAA",
    },
]
