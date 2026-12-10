# Admin and mobile app security

## Built in

- Admin sign-in must verify the active admin role against the server. A reload or relaunch requires a fresh admin sign-in.
- Admin sessions sign out after 15 minutes without keyboard, pointer, or touch activity. Losing the active admin role also closes the workspace when the server change reaches the app.
- Android protects the recent-app preview. On Android 12 and older, the fallback also blocks screenshots while the app is open. The Android app requests HTTPS rather than permitting cleartext traffic.
- The existing Firestore rules remain the server-side access control. The promoter offline session and the Sales Tracker backup process are unchanged.

## One-time owner checks

1. Turn on two-step verification for the GitHub and Google accounts that control the project. Keep recovery codes somewhere private and separate from the laptop.
2. Review the active admins in Firestore `users`, and review GitHub collaborators and Google Cloud IAM. Remove access that is no longer needed. When an admin leaves, set their admin profile to inactive and disable their Firebase Auth account if they do not need any other app role.
3. Use a unique, long password for each app admin. Verify email-enumeration protection in Firebase Authentication. Do not impose a project-wide password rule that would reject the promoter PIN flow without planning a migration.
4. Keep service-account keys and GitHub tokens outside the repository. If a key or token was ever shared or committed, revoke and replace it even if the file is now ignored.
5. After the web deploy, check that an admin can sign in, a promoter cannot open the admin workspace, refreshing requires a new admin login, and the idle lock works. Install the updated Android build on staff phones separately.

References: [Firebase security checklist](https://firebase.google.com/support/guides/security-checklist), [Firebase password sign-in settings](https://firebase.google.com/docs/auth/web/password-auth).
