# VaiCar release readiness — 2026-11-30

## Current verification
- Web/API CI: 258 tests passed across 11 test files; web build and API type-check succeeded.
- Android CI: Passenger and Driver unit-test tasks succeeded; debug APKs built; unsigned release variants assembled successfully.
- Passenger application ID: `com.vaicar.passenger`.
- Driver application ID: `com.vaicar.driver`.
- Current Android artifacts are DEBUG builds only and are not production-signed release packages.

## Authentication status
- Existing-user login has NOT yet been verified end-to-end against the live production API using existing passenger and driver accounts.
- The mobile login calls `POST /api/v1/auth/login`; this route verifies credentials with Firebase Identity Toolkit and issues a server HMAC JWT.
- The current hardening branch requires a production `JWT_SECRET` or `SESSION_SECRET` of at least 32 characters. Cloud Run secret configuration has not been verified from this repository workflow. Do not deploy the API change until the secret is configured privately in Cloud Run/Secret Manager.
- Registration endpoints now require a verified Firebase ID token in real environments and check that token UID/email match the submitted registration. Web registration now sets the Firebase token before protected uploads.

## Release blockers
1. Confirm production Cloud Run has a strong JWT signing secret before deploying the auth hardening API.
2. Run real login checks for existing passenger and driver accounts on website and both Android apps; never include passwords or tokens in CI logs.
3. Validate account migration only for legacy accounts that need it; do not overwrite existing profiles.
4. Configure protected Android release signing and build signed release APKs/AABs.
5. Validate continuous driver location on a physical Android device, including background/foreground behavior and notification permission.
6. Run a real two-device passenger/driver ride test in São Sebastião, including dispatch, acceptance, GPS, completion and payment flow. Pix remains direct P2P and is not bank-confirmed by the app.

## Deployment policy
Preview deployments may be used for testing. Production API, production website, Firebase/Firestore data, secrets, and public APK distribution must not be changed until the release blockers are resolved and production promotion is explicitly authorized.
