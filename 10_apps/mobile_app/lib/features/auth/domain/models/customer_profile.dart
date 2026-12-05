import '../../../../core/network/json_parse.dart';

class CustomerProfile {
  const CustomerProfile({
    required this.customerId,
    required this.firstName,
    required this.lastName,
    required this.email,
    required this.phone,
    required this.status,
    required this.createdAt,
  });

  final int customerId;
  final String firstName;
  final String lastName;
  final String email;
  final String? phone;
  final String status;
  final DateTime createdAt;

  String get fullName => '$firstName $lastName'.trim();

  factory CustomerProfile.fromJson(Map<String, dynamic> json) {
    final phone = json['phone'];
    return CustomerProfile(
      customerId: readInt(json, 'customer_id'),
      firstName: readString(json, 'first_name'),
      lastName: readString(json, 'last_name'),
      email: readString(json, 'email'),
      phone: phone is String && phone.trim().isNotEmpty ? phone.trim() : null,
      status: readString(json, 'status'),
      createdAt: readDate(json, 'created_at'),
    );
  }
}
