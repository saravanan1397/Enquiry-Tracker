import 'package:flutter_test/flutter_test.dart';
import 'package:leadloop/services/admin_idle_policy.dart';

void main() {
  final start = DateTime.utc(2026, 12, 10);

  test('active admin gets only the time remaining in the inactivity window', () {
    expect(adminIdleRemaining(start, start), const Duration(minutes: 15));
    expect(adminIdleRemaining(start, start.add(const Duration(minutes: 14))),
        const Duration(minutes: 1));
  });

  test('deadline, long suspension and clock rollback fail closed', () {
    expect(adminIdleRemaining(start, start.add(adminIdleLimit)), Duration.zero);
    expect(adminIdleRemaining(start, start.add(const Duration(hours: 2))),
        Duration.zero);
    expect(adminIdleRemaining(start, start.subtract(const Duration(seconds: 1))),
        Duration.zero);
  });
}
