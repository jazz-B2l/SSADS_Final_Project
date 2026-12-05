import 'package:uuid/uuid.dart';

/// Creates the idempotency key required by `bank.transfer_funds`.
abstract interface class IdempotencyKeyFactory {
  String create();
}

class UuidIdempotencyKeyFactory implements IdempotencyKeyFactory {
  const UuidIdempotencyKeyFactory();

  static const _uuid = Uuid();

  @override
  String create() => _uuid.v4();
}
