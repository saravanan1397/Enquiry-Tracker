# SSH Website Media — one-time setup

## What this connects

The SSH web admin signs publishers in with its existing Firebase Auth project. The publishing service verifies each Firebase ID token and checks the signed-in UID against an explicit allowlist. It uses a GitHub App to commit an image and the updated image list together to the website repo. GitHub Pages deploys the updated site; the custom domain and DNS do not need to change. Firebase Storage is not used.

The widget supports up to 15 active offers, batch upload of up to 15 offers, individual removal, and confirmed Delete All Offers. Gallery remains a separate section. Selected JPEG, PNG and WebP images (up to 12 MB per original; 24 megapixels maximum) are reduced in the browser and re-encoded server-side as WebP, with source metadata stripped. The service limits batch bytes, rejects invalid images, and saves the image files and manifest in one non-force Git commit. The widget checks the actual public manifest and distinguishes repository entries from confirmed live images; it loads live thumbnails directly from the public website. The fallback Offers image is a static asset, not a removable uploaded image. The Gallery body stays empty when nothing is published.

## 1. Collect the settings

- Website repository: [Selvan-Steel-House/SSH_Website](https://github.com/Selvan-Steel-House/SSH_Website). The URL ending in `.git` is for cloning the same repo.
- Website repo → Settings → Pages shows **Deploy from a branch → main → /(root)**. Leave the publish-directory setting empty.
- Website: [selvansteelhouse.in](https://selvansteelhouse.in/). Admin: [Enquiry Tracker](https://saravanan1397.github.io/Enquiry-Tracker/). Use `https://saravanan1397.github.io` as the admin origin, without the repository path.
- Firebase project: `sshtrackingapp`. In Firebase Console → Authentication → Users, copy the Firebase UID for each permitted publisher, not their password, email or phone number.
- An HTTPS host for a small Node 22 container. Use an existing authorized host if you have one. GitHub Pages can serve the website but cannot run this publishing service. A container host may have its own pricing and access requirements.
- Firebase server credentials via Application Default Credentials, restricted to reading authentication user records for revocation checks, not Firestore or Storage data. Use a dedicated service identity with the necessary Firebase Authentication viewer permissions. Store credentials only in the hosting environment. The publisher verifies email, allowlisted UID, revoked/disabled account status, and requires sign-in within 10 minutes before a mutation. Other business modules and promoter access are unaffected.

## 2. Create and install the GitHub App

1. In GitHub, open Settings → Developer settings → GitHub Apps → New GitHub App, or create it under the repo-owning organization.
2. Give it a descriptive name and HTTPS homepage. Disable the webhook; this service does not need events sent to it.
3. Under Repository permissions, grant **Contents: Read and write**. Leave other permissions ungranted apart from GitHub's automatic metadata access. Make the app installable only on the owning account if appropriate.
4. Install the app on **only the website repository**. Note the app ID and installation ID (the installation settings URL normally ends with its numeric ID).
5. Generate the private key. Convert the PEM file to a single base64 string locally, for example in PowerShell: `[Convert]::ToBase64String([IO.File]::ReadAllBytes('D:/secure/github-app.pem'))`. Store the output in the publishing host's secret manager. Base64 is not encryption. Do not paste the key into chat, the admin web build, the website repo, or a checked-in environment file.
6. If the publishing branch is protected, have the repository owner decide how the app may write, or use a dedicated publishing branch/pipeline. Do not disable branch protection or force-push to make setup work.

## 3. Deploy the publishing service

Use the Docker build context `tools/website-media` from the D-drive admin project. The container starts `node server.mjs` on port 8080 (or the host's `PORT`). Expose it over HTTPS. Configure an at-most-one-replica publishing service, a request body limit of 18 MiB, request timeout long enough for image optimization and the Git API batch, and host-level rate limiting. The service also enforces exact admin origin, verified Firebase credentials, per-UID limits, a single mutation at a time per process, stale-list protection for Delete All, and non-force Git updates. No SQL database is used. Set:

| Variable | Value |
| --- | --- |
| `FIREBASE_PROJECT_ID` | `sshtrackingapp` |
| `WEBSITE_MEDIA_ADMIN_UIDS` | Comma-separated Firebase Auth UIDs of authorized publishers |
| `ADMIN_ORIGIN` | `https://saravanan1397.github.io` (no repo path) |
| `PUBLIC_WEBSITE_URL` | `https://selvansteelhouse.in/` |
| `GITHUB_REPOSITORY` | `Selvan-Steel-House/SSH_Website` |
| `GITHUB_BRANCH` | `main` |
| `GITHUB_PUBLISH_DIR` | Unset or empty, because Pages serves the branch root |
| `GITHUB_APP_ID` | App ID from GitHub |
| `GITHUB_INSTALLATION_ID` | Installation ID for the website repo |
| `GITHUB_APP_PRIVATE_KEY_B64` | Secret: base64 of the app's PEM private key |

Note the deployed HTTPS base URL, without `/media`. Only the service host gets the GitHub private key. Give network access to GitHub's API and Google's Firebase signing-key endpoint. If an admin should lose publishing access, remove their UID and apply the revised configuration.

## 4. Connect the website and admin web build

1. **Website repository:** review the files in `D:/Projects/SSH_Website-main/GPT_Generated/home-page-preview`. Publish that Home draft when approved, alongside `about.html`, `gallery.html`, all page CSS and JavaScript files, and the required `assets/` images. The static HTML already contains the shared header and footer; `templates/` and `tools/` are optional editor files, not browser dependencies. If retaining the current website design, integrate the script and the `data-website-media="offers"` and `data-website-media="gallery"` containers into its pages instead. Match the existing Gallery filename and link casing on GitHub Pages. Keep `CNAME`, unrelated source files and any existing Pages configuration. Do not install another Pages workflow if the current one already publishes that source. The first upload creates `images/website-media.json` and `images/offers/` or `images/gallery/` under the configured publishing folder.
2. **Admin repository:** Settings → Secrets and variables → Actions → Variables → add `WEBSITE_MEDIA_API_URL` with the service base URL. This is a public build setting, not a secret. Deploy the updated admin web app. For a manual build, add `--dart-define=WEBSITE_MEDIA_API_URL=https://your-service.example` to your existing build command.
3. **Smoke test:** log in with an authorized UID, open Website Media, upload a disposable non-sensitive image to Offers, and verify the commit and Pages run. Refresh the public Home page after Pages succeeds. Remove the image in the widget, verify it leaves the admin list after the commit and the public site after deploy. Repeat for Gallery. Confirm a non-allowed account gets a publishing denial. If GitHub Pages does not update, check the configured branch/folder and workflow triggers.

4. Test a 15-image batch, verify one Git commit, confirm all live thumbnails after deployment, remove one, then delete all remaining offers using the confirmation. Verify the Offers Coming Soon fallback on both Home and Offers, and that Gallery files are unaffected. Test a revoked/disabled account and a stale Delete All confirmation. Never expose credentials in chat, source or build output.

After this one-time setup, routine publishing and removal happen entirely in Website Media. Deleting an image is not a Git history purge, and browser caches can briefly retain previously fetched images. Never upload private documents or customer records to these public sections.
