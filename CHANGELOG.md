# Changelog

## [Unreleased]

### Security
- App Check is now enforced on the `sendSms` and `handleOtp` callables. New install setting "Enforce App Check on callables" (on by default); set up App Check in your app before updating, or turn it off until you have (2026-12-10 15:33 +03, #2272).
- `sendSms` accepts at most 20 recipients and 1000 characters per call. Verification codes can be requested 5 times per 10 minutes per user and 20 times per 10 minutes per IP address.
- SMS logs now hold masked phone numbers and a short caller id, and never keep the text of a verification message.
- Verification code checks, resend limits and queue processing are now safe against parallel requests.
- Queue documents show only the gateway error code on failure, no account balance or internal error text.
- The bundled Firestore rules no longer let app users create `sms_queue` documents. Write to the queue from your server (Admin SDK) or as a dashboard admin; send from a browser or mobile app with the `sendSms` callable. If your app wrote the queue directly, move those sends to `sendSms` before updating (2026-12-10 15:51 +03, #2272).

### Changed
- Upgraded firebase-admin 12 to 14, firebase-functions 5 to 7 (v1 API via firebase-functions/v1), firebase 10 to 13 and firebase-tools to 15; function runtime nodejs20 to nodejs22; clears high runtime npm audit findings (2026-12-06 11:03 +03, #1663).
- Dashboard colours use --kwtsms-* theme tokens and follow the OS dark setting (2026-12-06 09:58 +03, #2225).

### Added
- Integration name and version sent with requests.

## [1.0.0] - 2026-04-09

### Added
- Admin dashboard: stats, settings, templates, SMS logs and help.
- Send test SMS form.
- Firebase Auth login for dashboard access.
- Emulator support for local development.

### Changed
- Upgraded firebase-admin 12 to 14, firebase-functions 5 to 7 (v1 API via firebase-functions/v1), firebase 10 to 13 and firebase-tools to 15; function runtime nodejs20 to nodejs22; clears high runtime npm audit findings (2026-12-06 11:03 +03, #1663).
- Bug fixes.
- Configurable app name.
- Balance check is now a warning.

## [0.1.0] - 2026-03-27

### Added
- Firestore queue trigger, welcome SMS on signup and on-demand SMS.
- OTP generation and verification.
- Scheduled daily sync.
- English and Arabic templates.
- Test mode on by default.

### Changed
- Upgraded firebase-admin 12 to 14, firebase-functions 5 to 7 (v1 API via firebase-functions/v1), firebase 10 to 13 and firebase-tools to 15; function runtime nodejs20 to nodejs22; clears high runtime npm audit findings (2026-12-06 11:03 +03, #1663).
- Runtime upgraded to nodejs20.
- Extension manifest updated.
