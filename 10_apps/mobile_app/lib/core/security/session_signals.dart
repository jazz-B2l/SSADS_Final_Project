import 'dart:async';

/// Notifies the session controller when a token can no longer be refreshed.
class SessionSignals {
  final _controller = StreamController<void>.broadcast();

  Stream<void> get stream => _controller.stream;

  void notifyExpired() {
    if (!_controller.isClosed) {
      _controller.add(null);
    }
  }

  void close() {
    _controller.close();
  }
}
