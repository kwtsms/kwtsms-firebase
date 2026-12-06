# Changelog

## [Unreleased]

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
