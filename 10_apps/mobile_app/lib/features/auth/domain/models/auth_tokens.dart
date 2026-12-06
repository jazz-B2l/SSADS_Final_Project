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
    return AuthTokens(
      accessToken: readString(json, 'access_token'),
      refreshToken: json['refresh_token'] as String?,
      tokenType: json['token_type'] as String? ?? 'bearer',
      expiresIn: readInt(json, 'expires_in'),
      actorType: readString(json, 'actor_type'),
      actorId: readInt(json, 'actor_id'),
    );
  }
}
