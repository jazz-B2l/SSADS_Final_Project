import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'app.dart';
import 'core/config/app_config.dart';
import 'core/network/dio_provider.dart';
import 'core/preferences/preference_store.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  try {
    final config = AppConfig.fromEnvironment();
    final preferences = SharedPreferenceStore(await SharedPreferences.getInstance());
    runApp(
      ProviderScope(
        overrides: [
          appConfigProvider.overrideWithValue(config),
          preferenceStoreProvider.overrideWithValue(preferences),
        ],
        child: const SsadsApp(),
      ),
    );
  } on FormatException catch (error) {
    runApp(ConfigErrorApp(message: error.message));
  }
}
