import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:leadloop/website_media_screen.dart';

void main() {
  testWidgets(
      'Website Media switches sections and does not publish unconfigured',
      (tester) async {
    await tester.pumpWidget(
      const MaterialApp(home: Scaffold(body: WebsiteMediaScreen())),
    );
    expect(find.text('Website Media'), findsOneWidget);
    expect(find.text('Add an offer image'), findsOneWidget);
    expect(
        tester
            .widget<FilledButton>(
                find.widgetWithText(FilledButton, 'Publish to website'))
            .onPressed,
        isNull);
    await tester.tap(find.text('Gallery'));
    await tester.pumpAndSettle();
    expect(find.text('Add a gallery photo'), findsOneWidget);
    expect(find.text('Add an offer image'), findsNothing);
  });
}
