import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../../core/utils/format.dart';
import '../../../../core/utils/money.dart';
import '../../../auth/presentation/viewmodels/session_controller.dart';
import '../../../transfers/presentation/viewmodels/transfer_controller.dart';

class ProfileScreen extends ConsumerWidget {
  const ProfileScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final session = ref.watch(sessionProvider);
    return ListView(
      padding: const EdgeInsets.all(20),
      children: [
        Text('Profile', style: Theme.of(context).textTheme.headlineSmall),
        const SizedBox(height: 16),
        if (session is SessionSignedIn) ...[
          Text(session.profile.fullName, style: Theme.of(context).textTheme.titleLarge),
          const SizedBox(height: 8),
          Text(session.profile.email),
          if (session.profile.phone != null) Text(session.profile.phone!),
          const SizedBox(height: 8),
          Text('Status ${titleLabel(session.profile.status)}'),
          Text('Customer since ${formatWhen(session.profile.createdAt)}'),
        ] else if (session is SessionProfileUnavailable)
          Text(session.message)
        else
          const Text('Profile is not available.'),
        const SizedBox(height: 24),
        OutlinedButton(
          key: const Key('logout_button'),
          onPressed: () => _confirmLogout(context, ref),
          child: const Text('Log out'),
        ),
      ],
    );
  }

  Future<void> _confirmLogout(BuildContext context, WidgetRef ref) async {
    final phase = ref.read(transferControllerProvider).phase;
    final unfinished = phase == TransferPhase.uncertain || phase == TransferPhase.review;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Log out'),
        content: Text(
          unfinished
              ? 'A transfer on this device is not confirmed. Logging out removes its retry key from this phone. The bank may still have received it. Check your transactions after you sign in again.'
              : 'You will need to sign in again to view your accounts.',
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('Log out')),
        ],
      ),
    );
    if (confirmed == true) {
      await ref.read(sessionProvider.notifier).signOut();
    }
  }
}
