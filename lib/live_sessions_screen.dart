import 'dart:async';

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter/material.dart';

import 'services/live_session_service.dart';

class LiveSessionsScreen extends StatefulWidget {
  const LiveSessionsScreen({super.key});

  @override
  State<LiveSessionsScreen> createState() => _LiveSessionsScreenState();
}

class _LiveSessionsScreenState extends State<LiveSessionsScreen> {
  final _db = FirebaseFirestore.instance;
  final _profiles =
      <(String, String), Future<({String name, String branch})>>{};
  late Stream<QuerySnapshot<Map<String, dynamic>>> _sessions;
  Timer? _clock;
  int _ticks = 0;

  @override
  void initState() {
    super.initState();
    _sessions = _watchRecent();
    _clock = Timer.periodic(const Duration(seconds: 20), (_) {
      setState(() {
        if (++_ticks % 15 == 0) {
          _profiles.clear();
          _sessions = _watchRecent();
        }
      });
    });
  }

  Stream<QuerySnapshot<Map<String, dynamic>>> _watchRecent() => _db
      .collection('liveSessions')
      .where('lastSeen',
          isGreaterThan:
              Timestamp.fromDate(DateTime.now().subtract(liveSessionWindow)))
      .orderBy('lastSeen', descending: true)
      .snapshots(includeMetadataChanges: true);

  Future<({String name, String branch})> _profile(
      String role, String uid) async {
    try {
      final profile = (await _db
              .collection(role == 'admin' ? 'users' : 'promoters')
              .doc(uid)
              .get(const GetOptions(source: Source.server)))
          .data();
      final name = profile?['name'];
      final branch = profile?['shopName'];
      return (
        name: name is String && name.trim().isNotEmpty
            ? name
            : role == 'admin'
                ? 'Admin'
                : 'Promoter',
        branch: branch is String && branch.trim().isNotEmpty
            ? branch
            : 'Not assigned',
      );
    } catch (_) {
      return (
        name: role == 'admin' ? 'Admin' : 'Promoter',
        branch: 'Unavailable'
      );
    }
  }

  @override
  void dispose() {
    _clock?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => StreamBuilder(
        stream: _sessions,
        builder: (context, snapshot) {
          final data = snapshot.data;
          final cutoff = DateTime.now().subtract(liveSessionWindow);
          final sessions = data == null || data.metadata.isFromCache
              ? <QueryDocumentSnapshot<Map<String, dynamic>>>[]
              : data.docs.where((doc) {
                  final fields = doc.data();
                  final seen = fields['lastSeen'];
                  return seen is Timestamp &&
                      seen.toDate().isAfter(cutoff) &&
                      fields['signedInAt'] is int &&
                      fields['uid'] is String &&
                      (fields['role'] == 'admin' ||
                          fields['role'] == 'promoter');
                }).toList();
          return ListView(
            padding: const EdgeInsets.all(20),
            children: [
              Text('Live Sessions',
                  style: Theme.of(context).textTheme.headlineSmall),
              const Text(
                  'Activity in the last five minutes. Times are shown in IST.'),
              const SizedBox(height: 12),
              if (snapshot.hasError)
                const Text(
                    'Live sessions are unavailable or this account does not have access.')
              else if (data == null || data.metadata.isFromCache)
                const Text('Waiting for a connection to verify live sessions…')
              else if (sessions.isEmpty)
                const Text('No recently active sessions.')
              else ...[
                Text('${sessions.length} recently active'),
                for (final entry in sessions) _sessionCard(entry.data()),
              ],
            ],
          );
        },
      );

  Widget _sessionCard(Map<String, dynamic> entry) {
    final role = entry['role'] as String;
    final uid = entry['uid'] as String;
    final signedIn = DateTime.fromMillisecondsSinceEpoch(
      (entry['signedInAt'] as int) * 1000,
      isUtc: true,
    );
    final seen = (entry['lastSeen'] as Timestamp).toDate();
    return FutureBuilder(
      future: _profiles.putIfAbsent((role, uid), () => _profile(role, uid)),
      builder: (context, profile) => Card(
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                  '${profile.data?.name ?? 'Checking account…'} · ${role == 'admin' ? 'Admin' : 'Promoter'}',
                  style: Theme.of(context).textTheme.titleMedium),
              Text(
                  '${entry['device'] ?? 'Unknown'} · ${entry['browser'] ?? 'Unknown'}'),
              Text('Signed in: ${formatSessionIst(signedIn)}'),
              Text('Last seen: ${formatSessionIst(seen)}'),
              Text('Assigned branch: ${profile.data?.branch ?? '—'}'),
            ],
          ),
        ),
      ),
    );
  }
}

String formatSessionIst(DateTime time) {
  final ist = time.toUtc().add(const Duration(hours: 5, minutes: 30));
  String two(int n) => n.toString().padLeft(2, '0');
  return '${two(ist.day)}/${two(ist.month)}/${ist.year} '
      '${two(ist.hour)}:${two(ist.minute)} IST';
}
