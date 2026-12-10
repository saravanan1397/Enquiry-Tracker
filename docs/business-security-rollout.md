# Business data security

Enquiry Tracker's public web files and Android APK are not secret. The Android
package identifier and Firebase client configuration are required by the
platform and inspectable. Never put passwords, private keys, owner allowlists
or customer records into either build. A Firebase UID identifies a record;
it is not authorization. An authenticated client may need record IDs for
sync, but avoid displaying or logging them.

## Protection and remaining verification

| Area | Protection in source | Production check |
| --- | --- | --- |
| Dashboard, enquiries, follow-ups and recycle bins | Firestore denies unknown collections. Staff access to enquiries is scoped to their own records. Customer Excel exports contain full details. Shared deletion notices carry only an ID and timestamp. | Compare deployed rules, confirm no legacy deletion events contain other fields, and test each staff role. |
| Sales and backup status | Admin access only; client may queue a validated request but cannot mark it successful. Sales backup archives are encrypted. | Confirm the release destination is private and that backup and deletion identities are separate and least-privilege. |
| Inventory | In-app stock, suppliers, orders and transfers use Firestore authorization and stock movement validation. | Verify deployed rules. The separate Inventory-System service needs its own deployment, IAM and backup review; it is not covered by the app rules. |
| Promoters and reminders | Protected lifecycle changes; notification payloads and routine failure logs omit names and account identifiers. | Verify active accounts, pending requests, and device registrations. |
| Website Media | Separate server; the local draft uses a dedicated editor allowlist. Do not infer access from the navbar or CORS. | Keep unpublished until its server-side owner authorization, origin checks and media-write credentials are reviewed. |

Firebase Hosting security headers in this repository do not apply to GitHub
Pages. The web entry point asks crawlers not to index it, but crawler directives
do not stop a tool from visiting a public address. Do not give AI agents or
plugins browser sessions, Firebase credentials, GitHub secrets or exported
files. The measured control is that a signed-out or unauthorized caller cannot
read protected data, regardless of client type. An authorized person or tool
can still copy what that session is allowed to read.

## Promoter compatibility checks

The current app's registration and enquiry sync should work unchanged. The
rules check the fields and types sent by the current app. Unsupported clients
or old queued records with missing fields or invalid types may be rejected.
Check a real registration and a device with queued edits before deploying
the rules. The permanent-deletion function checks that a promoter has been
moved to the recycle bin and is inactive, matching the admin UI. It still
allows cleanup retries for jobs it already started.

Permanent enquiry deletion also needs a staged sync change: a tombstone must
be checked on the server before recreating a record. Adding that check to
the rules would affect older clients that batch offline writes. Ship and
verify a compatible sync update before enabling that rule.

The app's Android lead cache is encrypted. Firestore browser disk persistence
is disabled for new sessions; this does not erase prior browser storage or
remove the app's separate lead cache. Check for unsynced entries before clearing
old site data. Firebase service encryption at rest and TLS do not constitute
end-to-end field encryption. Migrating customer fields to application-managed
encryption requires a key/recovery design and a staged data and search migration.
The Excel report contains customer data and is not an encrypted or restorable
backup. Keep it in approved storage and use customer contacts for marketing only
where appropriate permission has been recorded.

## Owner access cutover — do not deploy unseeded restrictions

1. Privately confirm the exact verified Firebase sign-in email for the sole
   owner. Turn on MFA for the accounts that control GitHub and Google Cloud.
   Review existing Firebase admin roles and recovery access without exporting
   identities into Git, issue trackers or logs.
2. In an emulator, seed a server-only policy with one owner identity, resolved
   from the verified email. Represent delegated access separately, with
   per-widget permissions and an immediate server-side disabled flag. Only the
   owner can grant or revoke a delegation. Never grant a role based only on an
   email typed into the app.
3. Test owner sign-in, the absence of any delegates, grant/revoke, attempts to
   self-promote, revoked sessions, and all widget APIs. Check every Admin SDK
   caller separately: it is not constrained by Firestore client rules.
4. Seed and verify the owner policy in production before switching Firestore,
   callable functions and the separate widget services to it. Confirm the
   owner can still sign in, then remove or disable obsolete admin grants.
   Verify privately that the admin list contains only approved accounts.

## Enquiry backup

Keep reporting separate from recovery. Provision a private backup destination
first, with a read-only backup identity and a separate encryption key kept
outside Git. Write only encrypted archives to the destination, never to public
releases or job logs. Agree retention, test restore using synthetic data, and
prevent restored snapshots from resurrecting intentionally deleted records.
