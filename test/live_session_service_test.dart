import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:leadloop/live_sessions_screen.dart';
import 'package:leadloop/services/live_session_service.dart';

void main() {
  test('labels browser families without retaining raw browser metadata', () {
    expect(
      describeSessionClient(
          web: true,
          platform: TargetPlatform.windows,
          agent: 'AppleWebKit Chrome/100 Safari/100 Edg/100'),
      (device: 'Desktop', browser: 'Edge'),
    );
    expect(
      describeSessionClient(
          web: true,
          platform: TargetPlatform.android,
          agent: 'Android Chrome/100'),
      (device: 'Tablet', browser: 'Chrome'),
    );
    expect(describeSessionClient(web: false, platform: TargetPlatform.android),
        (device: 'Mobile', browser: 'Android app'));
  });

  test('formats IST across midnight', () {
    expect(formatSessionIst(DateTime.utc(2026, 12, 11, 21)),
        '12/12/2026 02:30 IST');
  });
}
