import 'package:intl/intl.dart';

String formatWhen(DateTime value) {
  return DateFormat.yMMMd().add_jm().format(value.toLocal());
}
