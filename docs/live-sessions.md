# Live Sessions

The dashboard button appears only for the active admin named by the
server-managed `securityConfig/liveSessions` document. Set its `ownerUid`
privately in Firebase to the verified owner's account UID after checking the
deployed rules. Other admins and promoters cannot list or read session
records. Clients cannot create or change the owner policy.

Each newly opened signed-in app or browser tab reports a session. The
sign-in time must match Firebase's authentication token; the last-seen time
is set by Firestore. Device and browser are best-effort labels. Assigned
branch and names come from the existing protected profiles; no GPS, IP,
raw user-agent string, customer data, or authentication secrets are stored
in the session record. Do not put the owner UID in source code.

The app reports only in the foreground, about every two minutes. Logging
out attempts to remove the row; closing the device or going offline ages
it out of the display after five minutes. Stale rows that couldn't be
deleted are hidden, not physically purged. Review presence write usage on
the existing Firebase quota, and plan periodic retention cleanup of
`liveSessions` records before treating it as an ongoing rollout.

Deploy this feature only after the Firestore rules are ready and the
owner policy can be provisioned. Without that document, it is off. Old APKs
do not report sessions. Reporting and policy checks are non-blocking and
do not change existing permissions or enable App Check enforcement.
