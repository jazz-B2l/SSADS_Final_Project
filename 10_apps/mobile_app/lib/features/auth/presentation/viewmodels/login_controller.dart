import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../../core/errors/api_exception.dart';
import '../../data/auth_repository_impl.dart';
import 'session_controller.dart';

class LoginState {
  const LoginState({
    this.submitting = false,
    this.errorMessage,
  });

  final bool submitting;
  final String? errorMessage;

  LoginState copyWith({
    bool? submitting,
    String? errorMessage,
    bool clearError = false,
  }) {
    return LoginState(
      submitting: submitting ?? this.submitting,
      errorMessage: clearError ? null : errorMessage ?? this.errorMessage,
    );
  }
}

class LoginController extends Notifier<LoginState> {
  @override
  LoginState build() => const LoginState();

  Future<bool> submit({
    required String email,
    required String password,
    String? totpCode,
  }) async {
    final validation = validateLogin(
      email: email,
      password: password,
      totpCode: totpCode,
    );
    if (validation != null) {
      state = LoginState(errorMessage: validation);
      return false;
    }
    state = const LoginState(submitting: true);
    try {
      final tokens = await ref.read(authRepositoryProvider).login(
        email: email,
        password: password,
        totpCode: totpCode,
      );
      await ref.read(sessionProvider.notifier).signIn(tokens);
      if (ref.mounted) {
        state = const LoginState();
      }
      return true;
    } on ApiException catch (error) {
      if (ref.mounted) {
        state = LoginState(errorMessage: error.message);
      }
      return false;
    }
  }
}

String? validateLogin({
  required String email,
  required String password,
  String? totpCode,
}) {
  final trimmedEmail = email.trim();
  if (!RegExp(r'^[^@\s]+@[^@\s]+\.[^@\s]+$').hasMatch(trimmedEmail)) {
    return 'Enter a valid email address.';
  }
  if (password.isEmpty || password.length > 128) {
    return 'Enter your password.';
  }
  final code = totpCode?.trim() ?? '';
  if (code.isNotEmpty && !RegExp(r'^[0-9]{6}$').hasMatch(code)) {
    return 'The verification code must be 6 digits.';
  }
  return null;
}

final loginControllerProvider = NotifierProvider<LoginController, LoginState>(
  LoginController.new,
);
