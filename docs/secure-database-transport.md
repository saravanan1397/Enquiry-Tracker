# Database transport and request filtering

Web admin and Android use the Firebase client SDK over HTTPS/TLS for reads,
writes, and listeners. Firebase Authentication identifies the user; Firestore
rules decide what each session can read or modify. No private keys, proxy, or
custom encryption were added, so the database format, offline queue, and
Excel export are unchanged.

- The browser policy restricts network requests to secure connections
  (with same-origin and local blob/data resources) and blocks embedded
  plug-ins and foreign base URLs. It does not restrict arbitrary HTTPS
  destinations or protect a public URL with an edge WAF.
- Android denies cleartext traffic and uses the normal Android system
  certificate trust store. The installed staff APK only picks up this
  explicit policy after a future Android release.
- The Firestore rules deny access by default. A staff profile marked
  `deleting` cannot use normal promoter permissions even if its active
  flag is stale. The local emulator tests signed-out, cross-account,
  authorized, and deleting-account requests with synthetic data.

Deploy and test Firestore rules separately from the web build. Production
Firebase Hosting headers only take effect when deployed there, while the
policy in the web page also works with GitHub Pages. App Check setup and
enforcement are not part of this change.
