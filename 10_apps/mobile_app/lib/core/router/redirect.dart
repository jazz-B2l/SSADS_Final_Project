enum SessionAccess { loading, signedOut, signedIn }

/// Decides where GoRouter should send the user.
///
/// Loading stays on the boot route so a slow token read cannot bounce between
/// login and home.
String? resolveRedirect({
  required SessionAccess access,
  required String location,
}) {
  final atBoot = location == '/boot';
  final atLogin = location == '/login';
  final atSignUp = location == '/signup';
  switch (access) {
    case SessionAccess.loading:
      return atBoot ? null : '/boot';
    case SessionAccess.signedOut:
      return (atLogin || atSignUp) ? null : '/login';
    case SessionAccess.signedIn:
      if (atBoot || atLogin || atSignUp) {
        return '/home';
      }
      return null;
  }
}
