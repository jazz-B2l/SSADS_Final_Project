import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../../core/errors/api_exception.dart';
import '../../data/auth_repository_impl.dart';

String? validateSignUpFullName(String? value) {
  final text = value?.trim() ?? '';
  if (text.isEmpty) {
    return 'Full name is required.';
  }
  if (text.length > 120) {
    return 'Full name must be 120 characters or fewer.';
  }
  return null;
}

String? validateSignUpEmail(String? value) {
  final text = value?.trim() ?? '';
  if (text.isEmpty) {
    return 'Email is required.';
  }
  if (text.length > 120 || !text.contains('@') || !text.contains('.')) {
    return 'Enter a valid email address.';
  }
  return null;
}

String? validateSignUpPassword(String? value) {
  final text = value ?? '';
  if (text.length < 8) {
    return 'Password must be at least 8 characters.';
  }
  if (text.length > 256) {
    return 'Password must be 256 characters or fewer.';
  }
  return null;
}

class SignUpState {
  const SignUpState({
    this.submitting = false,
    this.errorMessage,
  });

  final bool submitting;
  final String? errorMessage;

  SignUpState copyWith({
    bool? submitting,
    String? errorMessage,
    bool clearError = false,
  }) {
    return SignUpState(
      submitting: submitting ?? this.submitting,
      errorMessage: clearError ? null : (errorMessage ?? this.errorMessage),
    );
  }
}

class SignUpController extends Notifier<SignUpState> {
  @override
  SignUpState build() => const SignUpState();

  Future<bool> submit({
    required String fullName,
    required String email,
    required String password,
  }) async {
    if (state.submitting) {
      return false;
    }
    state = const SignUpState(submitting: true);
    try {
      await ref.read(authRepositoryProvider).register(
        fullName: fullName.trim(),
        email: email.trim(),
        password: password,
      );
      state = const SignUpState();
      return true;
    } catch (error) {
      state = SignUpState(errorMessage: customerMessage(error));
      return false;
    }
  }

  void clearError() {
    if (state.errorMessage != null) {
      state = state.copyWith(clearError: true);
    }
  }
}

final signUpControllerProvider =
    NotifierProvider<SignUpController, SignUpState>(
      SignUpController.new,
    );
