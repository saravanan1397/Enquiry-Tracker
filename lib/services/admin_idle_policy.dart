const adminIdleLimit = Duration(minutes: 15);

Duration adminIdleRemaining(DateTime lastActivity, DateTime now) {
  final elapsed = now.difference(lastActivity);
  // A wall clock reset must not extend a privileged session.
  if (elapsed.isNegative || elapsed >= adminIdleLimit) return Duration.zero;
  return adminIdleLimit - elapsed;
}
