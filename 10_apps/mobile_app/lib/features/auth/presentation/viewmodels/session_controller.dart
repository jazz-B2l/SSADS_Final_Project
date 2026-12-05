import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../../core/errors/api_exception.dart';
import '../../../../core/network/dio_provider.dart';
import '../../../../core/router/redirect.dart';
import '../../../../core/security/token_storage.dart';
import '../../../banking/data/banking_repository_impl.dart';
import '../../data/auth_repository_impl.dart';
import '../../domain/models/auth_tokens.dart';
import '../../domain/models/customer_profile.dart';

sealed class SessionState {
  const SessionState();
}

class SessionLoading extends SessionState {
  const SessionLoading();
}

class SessionSignedOut extends SessionState {
  const SessionSignedOut();
}

class SessionSignedIn extends SessionState {
  const SessionSignedIn(this.profile);

  final CustomerProfile profile;
}

class SessionProfileUnavailable extends SessionState {
  const SessionProfileUnavailable(this.message);

  final String message;
}

extension SessionStateAccess on SessionState {
  SessionAccess get access {
    return switch (this) {
      SessionLoading() => SessionAccess.loading,
      SessionSignedOut() => SessionAccess.signedOut,
      SessionSignedIn() || SessionProfileUnavailable() => SessionAccess.signedIn,
    };
  }
}

class SessionController extends Notifier<SessionState> {
  int _generation = 0;
  late final Future<void> ready;

  @override
  SessionState build() {
    final subscription = ref.watch(sessionSignalsProvider).stream.listen((_) {
      unawaited(forceSignOut());
    });
    ref.onDispose(subscription.cancel);
    ready = restore();
    return const SessionLoading();
  }

  Future<void> restore() async {
    final generation = ++_generation;
    final stored = await ref.read(tokenStorageProvider).read();
    if (!_current(generation)) {
      return;
    }
    if (stored == null) {
      state = const SessionSignedOut();
      return;
    }
    await _loadProfile(generation);
  }

  Future<void> signIn(AuthTokens tokens) async {
    if (tokens.actorType != 'customer') {
      throw const ApiException(
        kind: ApiFailureKind.forbidden,
        message: 'This application is for bank customers.',
      );
    }
    final generation = ++_generation;
    await ref.read(tokenStorageProvider).write(
      StoredSession(
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
      ),
    );
    await _loadProfile(generation);
  }

  Future<void> reloadProfile() => _loadProfile(++_generation);

  Future<void> signOut() => forceSignOut();

  Future<void> forceSignOut() async {
    _generation++;
    await ref.read(tokenStorageProvider).clear();
    await ref.read(pendingTransferStoreProvider).clear();
    if (!ref.mounted) {
      return;
    }
    state = const SessionSignedOut();
  }

  Future<void> _loadProfile(int generation) async {
    try {
      final profile = await ref.read(authRepositoryProvider).profile();
      if (!_current(generation)) {
        return;
      }
      state = SessionSignedIn(profile);
    } on ApiException catch (error) {
      if (!_current(generation)) {
        return;
      }
      if (error.kind == ApiFailureKind.unauthorized) {
        await ref.read(tokenStorageProvider).clear();
        if (_current(generation)) {
          state = const SessionSignedOut();
        }
        return;
      }
      state = SessionProfileUnavailable(error.message);
    }
  }

  bool _current(int generation) => ref.mounted && generation == _generation;
}

final sessionProvider = NotifierProvider<SessionController, SessionState>(
  SessionController.new,
);
