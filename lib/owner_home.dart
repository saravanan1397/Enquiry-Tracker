import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';

import 'inventory_workspace.dart';
import 'models/customer_lead.dart';
import 'services/follow_up_deadline_service.dart';

class OwnerHome extends StatelessWidget {
  const OwnerHome({
    super.key,
    required this.leads,
    required this.onFollowup,
    required this.onSales,
    this.onInventory,
    this.onWebsiteMedia,
    this.onLiveSessions,
  });

  final List<CustomerLead> leads;
  final VoidCallback onFollowup;
  final VoidCallback? onSales;
  final VoidCallback? onInventory;
  final VoidCallback? onWebsiteMedia;
  final VoidCallback? onLiveSessions;

  @override
  Widget build(BuildContext context) => LayoutBuilder(
        builder: (context, viewport) => ListView(
          padding: EdgeInsets.symmetric(
            horizontal: viewport.maxWidth < 600 ? 12 : 24,
            vertical: viewport.maxWidth < 600 ? 12 : 20,
          ),
          children: [
            if (onLiveSessions != null) ...[
              Center(
                child: OutlinedButton.icon(
                  onPressed: onLiveSessions,
                  icon: const Icon(Icons.devices_outlined),
                  label: const Text('Live Sessions'),
                ),
              ),
              const SizedBox(height: 16),
            ],
            Center(
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 1280),
                child: LayoutBuilder(
                  builder: (context, constraints) {
                    final followupCard = _ModuleCard(
                      title: 'Followup widget',
                      eyebrow: 'CUSTOMER ENQUIRIES',
                      description: 'Customer follow-ups at a glance',
                      footer:
                          'Open records, filters, exports and follow-up management',
                      icon: Icons.forum_outlined,
                      actionLabel: 'Open follow-ups',
                      lightAccent: const Color(0xFF1F5E9C),
                      darkAccent: const Color(0xFF82B7E8),
                      lightGradient: const [
                        Color(0xFFF4F8FC),
                        Color(0xFFE2ECF6)
                      ],
                      darkGradient: const [
                        Color(0xFF0D1722),
                        Color(0xFF142B40)
                      ],
                      onTap: onFollowup,
                      metrics: [
                        ('TOTAL ENQUIRIES', '${leads.length}'),
                        (
                          'ACTIVE',
                          '${leads.where((lead) => !lead.isCompleted).length}'
                        ),
                        (
                          'COMPLETED',
                          '${leads.where((lead) => lead.isCompleted).length}'
                        ),
                        (
                          'OVERDUE',
                          '${leads.where((lead) => FollowUpDeadlineService.isOverdue(lead)).length}'
                        ),
                      ],
                    );
                    final salesCard = _ModuleCard(
                      title: 'Sales tracker',
                      eyebrow: 'SALES',
                      description: 'Your sales workspace',
                      footer:
                          'Daily entries, monthly totals, Excel exports and backups',
                      icon: Icons.insights_outlined,
                      lightAccent: const Color(0xFF14735F),
                      darkAccent: const Color(0xFF7AC7B2),
                      lightGradient: const [
                        Color(0xFFF3F8F6),
                        Color(0xFFE0EEE9)
                      ],
                      darkGradient: const [
                        Color(0xFF0C1917),
                        Color(0xFF17332D)
                      ],
                      actionLabel:
                          onSales == null ? 'Web only' : 'Open sales tracker',
                      metrics: const [
                        ('SCHEDULE', 'Daily'),
                        ('CURRENCY', 'INR')
                      ],
                      onTap: onSales,
                    );
                    final inventoryCard = _ModuleCard(
                      title: inventoryTitle,
                      eyebrow: 'INVENTORY',
                      description: 'Stock by location, purchases and transfers',
                      footer:
                          'Open stock records using your current admin sign-in.',
                      icon: Icons.inventory_2_outlined,
                      actionLabel: 'Open inventory',
                      lightAccent: const Color(0xFF176E70),
                      darkAccent: const Color(0xFF82D4CF),
                      lightGradient: const [
                        Color(0xFFF4FAFA),
                        Color(0xFFE0F0EF),
                      ],
                      darkGradient: const [
                        Color(0xFF0D1B1D),
                        Color(0xFF173538),
                      ],
                      onTap: onInventory,
                    );
                    final websiteMediaCard = _ModuleCard(
                      title: 'Website Media',
                      eyebrow: 'WEBSITE',
                      description: 'Manage offer images and gallery photos',
                      footer: 'Publish or remove photos from the public site.',
                      icon: Icons.photo_library_outlined,
                      actionLabel: 'Open Website Media',
                      lightAccent: const Color(0xFF8A530E),
                      darkAccent: const Color(0xFFFFCC7C),
                      lightGradient: const [
                        Color(0xFFFFFAEF),
                        Color(0xFFF6E8C9)
                      ],
                      darkGradient: const [
                        Color(0xFF251B11),
                        Color(0xFF382819)
                      ],
                      onTap: onWebsiteMedia,
                    );
                    if (constraints.maxWidth < 920) {
                      return Column(
                        children: [
                          followupCard,
                          const SizedBox(height: 16),
                          salesCard,
                          if (kIsWeb) ...[
                            const SizedBox(height: 16),
                            inventoryCard,
                            const SizedBox(height: 16),
                            websiteMediaCard,
                          ],
                        ],
                      );
                    }
                    return Column(
                      children: [
                        Row(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Expanded(child: followupCard),
                            const SizedBox(width: 18),
                            Expanded(child: salesCard),
                          ],
                        ),
                        if (kIsWeb) ...[
                          const SizedBox(height: 18),
                          inventoryCard,
                          const SizedBox(height: 18),
                          websiteMediaCard,
                        ],
                      ],
                    );
                  },
                ),
              ),
            ),
          ],
        ),
      );
}

class _ModuleCard extends StatelessWidget {
  const _ModuleCard({
    required this.title,
    required this.eyebrow,
    required this.description,
    required this.footer,
    required this.icon,
    required this.actionLabel,
    required this.lightAccent,
    required this.darkAccent,
    required this.lightGradient,
    required this.darkGradient,
    this.metrics = const [],
    this.onTap,
  });

  final String title, eyebrow, description, footer;
  final String actionLabel;
  final IconData icon;
  final Color lightAccent, darkAccent;
  final List<Color> lightGradient, darkGradient;
  final List<(String, String)> metrics;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final dark = Theme.of(context).brightness == Brightness.dark;
    final foreground = dark ? const Color(0xFFE9F0F1) : const Color(0xFF20383F);
    final muted = dark ? const Color(0xFF9AADB6) : const Color(0xFF586D76);
    final accent = dark ? darkAccent : lightAccent;
    final accentForeground = dark ? const Color(0xFF07191D) : Colors.white;
    final border = accent.withValues(alpha: dark ? 0.46 : 0.3);
    return Material(
      clipBehavior: Clip.antiAlias,
      borderRadius: BorderRadius.circular(22),
      color: dark ? const Color(0xFF0B141A) : const Color(0xFFF0F7F5),
      child: Ink(
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(22),
          border: Border.all(color: border),
          gradient: LinearGradient(colors: dark ? darkGradient : lightGradient),
        ),
        child: InkWell(
          onTap: onTap,
          child: Stack(
            children: [
              Positioned(
                left: 0,
                top: 0,
                bottom: 0,
                child: Container(width: 6, color: accent),
              ),
              Positioned(
                right: -8,
                top: 24,
                child: Transform.rotate(
                  angle: -0.22,
                  child: Icon(icon,
                      size: 170, color: accent.withValues(alpha: 0.07)),
                ),
              ),
              Padding(
                padding: const EdgeInsets.all(20),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(children: [
                      Expanded(
                          child: Text(eyebrow,
                              style: TextStyle(
                                  color: muted,
                                  fontSize: 11,
                                  letterSpacing: 1.1))),
                      if (onTap != null)
                        Container(
                          padding: const EdgeInsets.all(8),
                          decoration: BoxDecoration(
                              color: accent, shape: BoxShape.circle),
                          child: Icon(Icons.north_east,
                              size: 18, color: accentForeground),
                        )
                      else
                        Icon(Icons.insights_outlined, color: muted, size: 24),
                    ]),
                    const SizedBox(height: 14),
                    Text(title,
                        style: TextStyle(
                            color: foreground,
                            fontSize: 22,
                            fontWeight: FontWeight.w700)),
                    const SizedBox(height: 6),
                    Text(description,
                        style: TextStyle(color: muted, fontSize: 13)),
                    const SizedBox(height: 18),
                    if (metrics.isNotEmpty) ...[
                      Container(
                        decoration: BoxDecoration(
                          color: (dark ? Colors.black : Colors.white)
                              .withValues(alpha: 0.3),
                          borderRadius: BorderRadius.circular(16),
                          border: Border.all(color: border),
                        ),
                        child: LayoutBuilder(builder: (context, constraints) {
                          final columns = metrics.length == 1
                              ? 1
                              : constraints.maxWidth < 520
                                  ? 2
                                  : metrics.length;
                          return Wrap(children: [
                            for (var index = 0; index < metrics.length; index++)
                              SizedBox(
                                width: constraints.maxWidth / columns,
                                child: Container(
                                  padding: const EdgeInsets.symmetric(
                                      horizontal: 14, vertical: 12),
                                  decoration: BoxDecoration(
                                      border: Border(
                                    left: index % columns == 0
                                        ? BorderSide.none
                                        : BorderSide(color: border),
                                    top: index < columns
                                        ? BorderSide.none
                                        : BorderSide(color: border),
                                  )),
                                  child: Column(
                                      crossAxisAlignment:
                                          CrossAxisAlignment.start,
                                      children: [
                                        Text(metrics[index].$1,
                                            style: TextStyle(
                                                color: muted,
                                                fontSize: 10,
                                                letterSpacing: 0.4)),
                                        const SizedBox(height: 6),
                                        Text(metrics[index].$2,
                                            style: TextStyle(
                                                color: accent,
                                                fontWeight: FontWeight.w700,
                                                fontSize: 18)),
                                      ]),
                                ),
                              ),
                          ]);
                        }),
                      ),
                      const SizedBox(height: 18),
                    ],
                    LayoutBuilder(builder: (context, constraints) {
                      final action = FilledButton.icon(
                        onPressed: onTap,
                        style: FilledButton.styleFrom(
                          backgroundColor: accent,
                          foregroundColor: accentForeground,
                          disabledBackgroundColor:
                              accent.withValues(alpha: 0.32),
                          disabledForegroundColor:
                              foreground.withValues(alpha: 0.72),
                          padding: const EdgeInsets.symmetric(
                              horizontal: 18, vertical: 12),
                        ),
                        icon: Icon(onTap == null
                            ? Icons.schedule_outlined
                            : Icons.arrow_forward_rounded),
                        label: Text(actionLabel,
                            style:
                                const TextStyle(fontWeight: FontWeight.w700)),
                      );
                      final details = Row(children: [
                        Icon(Icons.circle, size: 5, color: accent),
                        const SizedBox(width: 8),
                        Expanded(
                            child: Text(footer,
                                style: TextStyle(color: muted, fontSize: 12))),
                      ]);
                      if (constraints.maxWidth < 520) {
                        return Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            details,
                            const SizedBox(height: 16),
                            action,
                          ],
                        );
                      }
                      return Row(children: [
                        Expanded(child: details),
                        const SizedBox(width: 16),
                        action,
                      ]);
                    }),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
