# Changelog

## [Unreleased]

### Added
- The dashboard shows a notice when kwtSMS refuses the API username or API password. The Cloud Functions log has an error, and `sms_config/sync` has `login_refused: true`.

### Fixed
- Dashboard: "Sent Today" shows the number of SMS. The "Sync Now" button is gone, because it did nothing; the sync runs every 24 hours.

## [1.0.1] - 2027-01-04

### Fixed
- Bug fixes.

## [1.0.0] - 2026-12-20

### Added
- Admin dashboard: stats, settings, templates, SMS logs and help.
- Send test SMS form.
- Dashboard login with Firebase Auth.
- Emulator support for local development.
- Integration name and version sent with requests.
- Configurable app name.
- New install setting "Enforce App Check on callables" (on by default). Set up App Check in your app before updating, or turn the setting off.

### Changed
- The bundled Firestore rules no longer let app users create `sms_queue` documents. Write to the queue from your server with the Admin SDK, or call `sendSms`.
- `sendSms` takes at most 20 recipients and 1000 characters per call.
- Runtime is now Node.js 22, with upgraded Firebase libraries.
- The dashboard follows the OS dark setting.
- The dashboard works on phones.
- Balance check is now a warning.

### Fixed
- Bug fixes.

## [0.1.0] - 2026-03-27

### Added
- Firestore queue trigger, welcome SMS on signup and on-demand SMS.
- OTP generation and verification.
- Scheduled daily sync.
- English and Arabic templates.
- Test mode on by default.

### Changed
- Runtime upgraded to nodejs20.
- Extension manifest updated.
