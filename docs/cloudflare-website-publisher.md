# Cloudflare Website Media publisher — setup and safety checks

This is a candidate for a Workers Free deployment, not a live service. Firebase
Spark, GitHub Pages, DNS and other Workers are unchanged. The existing Node
publisher remains available. Do not point the production admin build here until
the staging checks below pass.

## What changed

The Flutter web picker already renders images to WebP. The Worker accepts only
bounded static WebP containers, strips metadata and checks dimensions; it does
not decode the compressed pixel stream. This is **not equivalent** to the Node
publisher's server-side Sharp decoding. For untrusted uploaders or if full pixel
validation is required, add a trusted decoder/validation pipeline before launch.
Each image is staged as a GitHub blob and signed receipts are finalized in one
non-force commit. Failed batches can leave unreachable Git objects. Deleting
files does not purge Git history. Free Worker CPU limits may still reject real
uploads; measure actual CPU and test 15 images before enabling production.

Firebase tokens are checked against Google's public signing keys, project,
owner UID, verified email and recent authentication for changes. A separate
Firebase REST account lookup checks disabled status and token revocation.
No Google service-account key is needed. Requests fail closed if checks fail.
Cloudflare rate limits are approximate and per location, not a global lock.

## 1. Deploy only the new Worker

From `D:\Projects\Mobile App\tools\website-media-worker`, use Node and
`npx wrangler@4 login`, then `npx wrangler@4 deploy`. Check the Cloudflare account
and Worker name before confirming. The Worker is unavailable until its settings
are configured. Do not select a paid plan or change website DNS. Do not touch
the existing gold Worker. Alternatively have the owner perform deployment after
reviewing this directory. Use a dedicated production domain for business-critical
traffic if needed; workers.dev is suitable for initial tests.

## 2. Configure the new Worker

Cloudflare → Workers & Pages → ssh-website-publisher → Settings → Variables and
Secrets. Add these as text variables:

| Name | Value |
| --- | --- |
| FIREBASE_PROJECT_ID | sshtrackingapp |
| FIREBASE_WEB_API_KEY | Firebase Project settings → web app config → apiKey |
| WEBSITE_MEDIA_ADMIN_UIDS | Owner's Firebase Authentication UID only |
| ADMIN_ORIGIN | https://saravanan1397.github.io |
| PUBLIC_WEBSITE_URL | https://selvansteelhouse.in/ |
| GITHUB_REPOSITORY | Selvan-Steel-House/SSH_Website |
| GITHUB_BRANCH | main |
| GITHUB_APP_ID | GitHub App ID |
| GITHUB_INSTALLATION_ID | Installation ID for the website repository |

The Firebase web API key is not a service-account private key. Ensure its API
restrictions allow Identity Toolkit requests from the Worker; browser referrer
restrictions may prevent server lookup. Do not weaken the existing app's key:
use a separately restricted key if necessary. The REST lookup is made with the
user's ID token, not admin credentials.

Add these as **Secrets**, never plain variables:

- `GITHUB_APP_PRIVATE_KEY_B64`: base64 of the downloaded GitHub App PEM. Convert
  locally and paste directly into the secret field. Base64 is not encryption.
- `UPLOAD_RECEIPT_SECRET`: a new cryptographically random value of at least
  32 characters. Generate locally using a cryptographic random generator.

Never paste either value into chat, source, GitHub, screenshots or a public
build. If a key leaks, revoke it in GitHub and rotate it. Restrict the GitHub App
to Contents read/write on SSH_Website only. Cloudflare secret changes deploy a
new revision. The Firebase service account created earlier is not needed for
this design; leave it unused or review its permissions separately.

## 3. Test before connecting production

Use a disposable test repository and a GitHub App installation restricted to
that repository for the initial test. Configure a separate test Worker and
test admin origin if possible; do not point tests at production. Verify a valid
owner login, rejection of another user and revoked/disabled sessions, expired
recent-login checks, individual deletion, stale Delete All rejection, and a
15-image batch. Check Cloudflare CPU/resource errors and actual image rendering.
Confirm one commit updates the manifest and images, and GitHub Pages deploys.
Check actual Free plan limits and the pixel-validation caveat above. If the
limits or validation are insufficient, stop and choose another hosting design.

## 4. Connect only after approval

In admin GitHub repository → Settings → Secrets and variables → Actions →
Variables, set `WEBSITE_MEDIA_API_URL` to the HTTPS Worker base URL (no `/media`)
and `WEBSITE_MEDIA_STAGED_UPLOADS` to `true`. Re-run the admin Pages deployment.
Verify the owner can publish and remove a disposable image and that the public
website updates. Never expose a GitHub token or private key in these variables.
To roll back, remove the URL variable and redeploy the admin; this disables
publishing without affecting other widgets.

Official references: https://developers.cloudflare.com/workers/configuration/secrets/
and https://firebase.google.com/docs/reference/rest/auth/
