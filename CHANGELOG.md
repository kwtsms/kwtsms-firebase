# Changelog

## [Unreleased]

### Changed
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
- Runtime upgraded to nodejs20.
- Extension manifest updated.
