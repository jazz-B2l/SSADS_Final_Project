import '../../../../core/network/json_parse.dart';

class AuthTokens {
  const AuthTokens({
    required this.accessToken,
    required this.tokenType,
    required this.expiresIn,
    required this.actorType,
    required this.actorId,
    this.refreshToken,
  });

  final String accessToken;
  final String? refreshToken;
  final String tokenType;
  final int expiresIn;
  final String actorType;
  final int actorId;

  factory AuthTokens.fromJson(Map<String, dynamic> json) {
    final tokenValue = json['token'] ?? json['access_token'];
    if (tokenValue is! String || tokenValue.trim().isEmpty) {
      throw const FormatException('Missing token.');
    }
    final rawActorType = json['actor_type'] ?? json['role'];
    final actorType = rawActorType is String && rawActorType.trim().isNotEmpty
        ? rawActorType.trim()
        : 'customer';
    final rawExpires = json['expires_in'];
    final expiresIn = rawExpires is int
        ? rawExpires
        : (rawExpires is num ? rawExpires.toInt() : 3600);
    final rawActorId = json['actor_id'];
    final actorId = rawActorId is int
        ? rawActorId
        : (rawActorId is num ? rawActorId.toInt() : 0);

    return AuthTokens(
      accessToken: tokenValue.trim(),
      refreshToken: json['refresh_token'] as String?,
      tokenType: json['token_type'] as String? ?? 'Bearer',
      expiresIn: expiresIn,
      actorType: actorType,
      actorId: actorId,
    );
  }
}
