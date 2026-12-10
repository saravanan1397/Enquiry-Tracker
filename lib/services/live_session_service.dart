import 'dart:async';

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';

import 'session_browser_native.dart'
    if (dart.library.js_interop) 'session_browser_web.dart';

const liveSessionWindow = Duration(minutes: 5);

({String device, String browser}) describeSessionClient({
  required bool web,
  required TargetPlatform platform,
  String agent = '',
}) {
  final ua = agent.toLowerCase();
  final device = switch (platform) {
    TargetPlatform.android || TargetPlatform.iOS => 'Mobile',
    TargetPlatform.windows ||
    TargetPlatform.macOS ||
    TargetPlatform.linux =>
      'Desktop',
    _ => 'Unknown',
  };
  if (!web) {
    return (
      device: device,
      browser: platform == TargetPlatform.android ? 'Android app' : 'Native app'
    );
  }
  final browser = switch (ua) {
    _
        when ua.contains('edg/') ||
            ua.contains('edga/') ||
            ua.contains('edgios/') =>
      'Edge',
    _ when ua.contains('opr/') || ua.contains('opera') => 'Opera',
    _ when ua.contains('firefox/') || ua.contains('fxios/') => 'Firefox',
    _ when ua.contains('chrome/') || ua.contains('crios/') => 'Chrome',
    _ when ua.contains('safari/') => 'Safari',
    _ => 'Unknown',
  };
  return (
    device: ua.contains('ipad') ||
            (ua.contains('android') && !ua.contains('mobile'))
        ? 'Tablet'
        : device,
    browser: browser,
  );
}

class LiveSessionReporter with WidgetsBindingObserver {
  LiveSessionReporter(this.uid, this.role);

  final String uid, role;
  DocumentReference<Map<String, dynamic>>? _record;
  Timer? _heartbeat;
  bool _started = false;
  bool _foreground = true;
  bool _inFlight = false;
  bool _permissionDenied = false;

  void start() {
    if (Firebase.apps.isEmpty || _record != null) return;
    _record = FirebaseFirestore.instance.collection('liveSessions').doc();
    final state = WidgetsBinding.instance.lifecycleState;
    _foreground = state == null || state == AppLifecycleState.resumed;
    WidgetsBinding.instance.addObserver(this);
    _heartbeat =
        Timer.periodic(const Duration(minutes: 2), (_) => unawaited(_ping()));
    unawaited(_ping());
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _foreground = state == AppLifecycleState.resumed;
    if (_foreground) unawaited(_ping());
  }

  Future<void> _ping() async {
    final record = _record;
    if (record == null || !_foreground || _inFlight || _permissionDenied) {
      return;
    }
    _inFlight = true;
    try {
      final user = FirebaseAuth.instance.currentUser;
      if (user == null || user.uid != uid) return;
      if (_started) {
        await _write((transaction) {
          transaction
              .update(record, {'lastSeen': FieldValue.serverTimestamp()});
        });
      } else {
        final signInTime = (await user.getIdTokenResult()).authTime;
        if (signInTime == null || _record != record) return;
        final client = describeSessionClient(
          web: kIsWeb,
          platform: defaultTargetPlatform,
          agent: readBrowserAgent(),
        );
        await _write((transaction) {
          transaction.set(record, {
            'uid': uid,
            'role': role,
            'signedInAt': signInTime.millisecondsSinceEpoch ~/ 1000,
            'lastSeen': FieldValue.serverTimestamp(),
            'device': client.device,
            'browser': client.browser,
          });
        });
        _started = true;
      }
    } on FirebaseException catch (error) {
      // A missing record can be re-created after routine cleanup. Never
      // interrupt the existing authenticated workspace or offline queue.
      if (error.code == 'not-found') _started = false;
      if (error.code == 'permission-denied') _permissionDenied = true;
    } catch (_) {
      // Presence is optional; no effect on login or sync.
    } finally {
      _inFlight = false;
    }
  }

  void stop() {
    final record = _record;
    if (record == null) return;
    _record = null;
    _heartbeat?.cancel();
    WidgetsBinding.instance.removeObserver(this);
    unawaited(_remove(record));
  }

  Future<void> _remove(DocumentReference<Map<String, dynamic>> record) async {
    try {
      if ((_started || _inFlight) &&
          FirebaseAuth.instance.currentUser?.uid == uid) {
        await _write((transaction) => transaction.delete(record));
      }
    } catch (_) {
      // If the process or network closes, the entry ages out of the live view.
    }
  }

  // Transactions fail while offline rather than adding presence writes to the
  // durable queue shared by existing business-record sync.
  Future<void> _write(void Function(Transaction) write) =>
      FirebaseFirestore.instance.runTransaction<void>(
        (transaction) async => write(transaction),
        timeout: const Duration(seconds: 8),
        maxAttempts: 1,
      );
}
