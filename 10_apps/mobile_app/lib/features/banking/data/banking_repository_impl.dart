import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import '../../../core/constants/storage_keys.dart';
import '../../../core/network/api_client.dart';
import '../../../core/network/api_endpoints.dart';
import '../../../core/network/dio_provider.dart';
import '../../../core/network/json_parse.dart';
import '../../../core/utils/money.dart';
import '../../accounts/domain/models/bank_account.dart';
import '../../transactions/domain/models/bank_transaction.dart';
import '../../transfers/domain/models/transfer_result.dart';

abstract interface class BankingRepository {
  Future<List<BankAccount>> fetchAccounts();

  Future<BankAccount> fetchAccount(int accountId);

  Future<List<BankTransaction>> fetchTransactions({
    int? accountId,
    String? txType,
    required int limit,
    required int offset,
  });

  Future<TransferResult> transfer({
    required String sourceAccountNumber,
    required String destinationAccountNumber,
    required String amount,
    required String idempotencyKey,
  });
}

class BankingRepositoryImpl implements BankingRepository {
  BankingRepositoryImpl(this._client);

  final ApiClient _client;

  @override
  Future<List<BankAccount>> fetchAccounts() async {
    final data = await _client.get(ApiEndpoints.accounts);
    return _accounts(data);
  }

  @override
  Future<BankAccount> fetchAccount(int accountId) async {
    final data = await _client.get(ApiEndpoints.account(accountId));
    try {
      return BankAccount.fromJson(asJsonMap(data));
    } on FormatException {
      throw unexpectedResponse();
    }
  }

  @override
  Future<List<BankTransaction>> fetchTransactions({
    int? accountId,
    String? txType,
    required int limit,
    required int offset,
  }) async {
    final data = await _client.get(
      ApiEndpoints.transactions,
      query: {
        'limit': limit,
        'offset': offset,
        if (accountId != null) 'account_id': accountId,
        if (txType != null) 'tx_type': txType,
      },
    );
    if (data is! List) {
      throw unexpectedResponse();
    }
    try {
      return [
        for (final item in data) BankTransaction.fromJson(asJsonMap(item)),
      ];
    } on FormatException {
      throw unexpectedResponse();
    }
  }

  @override
  Future<TransferResult> transfer({
    required String sourceAccountNumber,
    required String destinationAccountNumber,
    required String amount,
    required String idempotencyKey,
  }) async {
    final data = await _client.post(ApiEndpoints.transfers, {
      'source_account_number': sourceAccountNumber,
      'destination_account_number': destinationAccountNumber,
      'amount': amount,
      'idempotency_key': idempotencyKey,
    });
    try {
      return TransferResult.fromJson(asJsonMap(data));
    } on FormatException {
      throw unexpectedResponse();
    }
  }

  List<BankAccount> _accounts(Object? data) {
    if (data is! List) {
      throw unexpectedResponse();
    }
    try {
      return [for (final item in data) BankAccount.fromJson(asJsonMap(item))];
    } on FormatException {
      throw unexpectedResponse();
    }
  }
}

final bankingRepositoryProvider = Provider<BankingRepository>((ref) {
  return BankingRepositoryImpl(ref.watch(apiClientProvider));
});

class PendingTransfer {
  const PendingTransfer({
    required this.idempotencyKey,
    required this.sourceAccountId,
    required this.sourceAccountNumber,
    required this.destinationAccountNumber,
    required this.amount,
    required this.sourceCurrency,
    required this.uncertain,
  });

  final String idempotencyKey;
  final int? sourceAccountId;
  final String sourceAccountNumber;
  final String destinationAccountNumber;
  final String amount;
  final String? sourceCurrency;
  final bool uncertain;

  Map<String, Object?> toJson() => {
    'idempotency_key': idempotencyKey,
    'source_account_id': sourceAccountId,
    'source_account_number': sourceAccountNumber,
    'destination_account_number': destinationAccountNumber,
    'amount': amount,
    'source_currency': sourceCurrency,
    'uncertain': uncertain,
  };

  factory PendingTransfer.fromJson(Map<String, dynamic> json) {
    final sourceId = json['source_account_id'];
    return PendingTransfer(
      idempotencyKey: readString(json, 'idempotency_key'),
      sourceAccountId: sourceId is int ? sourceId : int.tryParse('$sourceId'),
      sourceAccountNumber: readString(json, 'source_account_number'),
      destinationAccountNumber: readString(json, 'destination_account_number'),
      amount: readAmount(json, 'amount'),
      sourceCurrency: json['source_currency'] as String?,
      uncertain: json['uncertain'] == true,
    );
  }
}

abstract interface class PendingTransferStore {
  Future<PendingTransfer?> read();

  Future<void> write(PendingTransfer transfer);

  Future<void> clear();
}

class SecurePendingTransferStore implements PendingTransferStore {
  SecurePendingTransferStore([FlutterSecureStorage? storage])
    : _storage = storage ?? const FlutterSecureStorage();

  final FlutterSecureStorage _storage;

  @override
  Future<PendingTransfer?> read() async {
    final raw = await _storage.read(key: StorageKeys.pendingTransfer);
    if (raw == null || raw.isEmpty) {
      return null;
    }
    try {
      return PendingTransfer.fromJson(asJsonMap(jsonDecode(raw)));
    } on FormatException {
      await clear();
      return null;
    }
  }

  @override
  Future<void> write(PendingTransfer transfer) {
    return _storage.write(
      key: StorageKeys.pendingTransfer,
      value: jsonEncode(transfer.toJson()),
    );
  }

  @override
  Future<void> clear() => _storage.delete(key: StorageKeys.pendingTransfer);
}

final pendingTransferStoreProvider = Provider<PendingTransferStore>((ref) {
  return SecurePendingTransferStore();
});
