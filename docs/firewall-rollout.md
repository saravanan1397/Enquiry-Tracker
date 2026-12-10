# Firewall rollout

The GitHub Pages site serves static code; the browser and Android app connect
directly to Firebase. A firewall in front of the site would not protect those
direct Firebase requests. Use Firebase App Check for backend abuse protection
alongside Firebase Authentication and Firestore rules. App Check is not a
replacement for either and does not authenticate a staff member.

## Start in monitoring mode

1. In Firebase Console → App Check → Apps, register the existing web app with
   reCAPTCHA v3 and restrict the allowed hostnames to the ones actually serving
   the app. Put only the public site key in the GitHub repository variable
   `APP_CHECK_WEB_SITE_KEY` and run the Pages deployment. Do not put the
   reCAPTCHA secret in Git or the app.
2. Register the Android app with Play Integrity using the signing certificate
   for the distributed APK. If staff install the APK outside Google Play,
   follow Firebase's outside-Play settings. Do not assume the Play recognition
   labels meant for a Play Store install work with a shared APK.
3. Build and distribute the Android release with
   `--dart-define=APP_CHECK_ANDROID_ENABLED=true`. Do not use debug providers
   or debug tokens in production builds.
4. Leave enforcement off while checking App Check metrics. Test sign-in,
   enquiries, Sales and Inventory from the live web app and a representative
   set of actual staff devices. Also check other clients that share the
   Firebase project. Verify the expected traffic is marked verified.
5. Enable enforcement for Firestore only after all supported clients are
   verified and there is a rollback owner. Recheck sign-in and sync immediately.
   If legitimate users are blocked, turn enforcement off and investigate.
   Review Authentication and callable Functions separately before enforcement.

The callable export and reminder registration changes cap instance counts
when redeployed. This limits service capacity; it's not a per-user rate limit.

To add an edge web application firewall, first identify the domain and hosting
account you control. Verify whether the original host can be reached directly;
an accessible origin can bypass an edge firewall. Keep the Firebase control
even if an edge firewall is added.
