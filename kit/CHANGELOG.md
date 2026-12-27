# Changelog

## [0.1.0-rc.0] - Unreleased

### Added
- Function kit port of the kwtSMS Firebase Extension: 2nd gen functions, Cloud Functions params and secrets with the extension's names, declarative IAM role and API, lifecycle hooks.
- Multi-region Firestore locations (nam5, nam7, eur3) accepted for LOCATION.
- Offline unit tests.

- When kwtSMS refuses the API username or API password, the Cloud Functions log has an error and `sms_config/sync` has `login_refused: true`.

### Security
- hardening after a security review.
- OTP messages are no longer written to `sms_logs`, so a code never appears in your logs.
- `sendSms` and `handleOtp` require an App Check token by default (`ENFORCE_APP_CHECK`, set it to `false` only while you add App Check to your app).
- `sendSms` caps recipients (20) and message length (1000) per call; both are configurable, and you can restrict it to users with a custom claim (`REQUIRED_CLAIM`).
- OTP sending is limited per user and per IP, and the cooldown and attempt limits now hold under parallel requests.
- A queue document can no longer be sent twice when an event is delivered twice.
- Phone numbers in `sms_logs` are masked and the caller id is shortened; `sms_queue` errors no longer expose internal details. A failed send writes only the gateway error code (for example ERR010) to the queue document, and the document no longer shows your balance.
- Dependencies updated to clear a known issue in a websocket library.
- README: deny-all Firestore rules for the kit collections, with the reason for each.
- The `kwtsms` dependency is pinned to an exact version and `package-lock.json` is now tracked.

### Changed
- firebase-admin 14, firebase-functions 7, Node 22.
