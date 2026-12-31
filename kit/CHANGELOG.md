# Changelog

## [0.1.0] - 2027-01-11

First release: the kwtSMS Firebase Extension as a function kit.

- Send SMS from a Firestore queue, a welcome SMS to new Auth users, and SMS and OTP from your app.
- Daily sync of balance, Sender IDs and coverage.
- Same collections, templates, parameter names and secrets as the extension, so you can move with `firebase ext:migrate`.
- App Check is required by default for calls from your app.
- Limits per call, per user and per address, all of them settings.
- Phone numbers are masked in the logs, and OTP codes are never logged.
- Multi-region Firestore locations (nam5, nam7, eur3) are accepted.
- Needs Node 22, firebase-admin 14 and firebase-functions 7.
