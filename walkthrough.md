# Calotrix Phase 10 Production-Readiness Walkthrough

## Overview
Phase 10 hardens Calotrix across authentication, database access controls, server-verified billing & 7-day trial entitlements, AI telemetry, structured error observability, full database backup coverage, automated AI quality evaluation, concurrent scale benchmarking, and installable PWA mobile assets—without replacing Vite, Express, Firebase, `@google/genai`, or Capacitor.

---

# Security Summary

| Area | Severity | Plain-Language Risk Addressed | Status |
| :--- | :--- | :--- | :--- |
| Subscription & Trial Spoofing | High | Client-side rule previously allowed users to toggle `isPro` directly without a verified payment or bounded trial window. Now blocked by Firestore rules (`isSafeSubscriptionUpdate`) and server-verified billing endpoints. | Resolved in codebase; pending Firestore rules deploy |
| Commission Payout Integrity | Medium | Trainers could previously create/settle payout ledger rows with `'Paid'` status. Rules now restrict `'Active'` creation to linked trainers and `'Paid'` settlement strictly to verified Admins. | Resolved in codebase; pending Firestore rules deploy |
| Cross-User Job Telemetry Access | Medium | `GET /api/jobs/weekly-coaching/status?userId=...` accepted arbitrary `userId` query params without verifying trainer-client linkage or admin role on the Express handler. | Resolved |
| Privacy & PII Isolation | High | Verified `users/{uid}/private/pii` remains inaccessible to trainers/admins and `trainerNotes` remain invisible to clients and AI prompts across Intelligence and Copilot workflows. | Verified |
| DPDP Data Export & Cascade Delete | Medium | JSON data export now retrieves all user-owned collections (`users`, private PII, `mealLogs`, `workoutSessions`, `workoutPlans`, `dietPlans`, `weeklySummaries`, `planRevisions`, `aiAssistantThreads`, `trainerLinks`, etc.); account deletion now clears `notificationRateLimits` too. | Resolved |
| Payment Gateway Secrets & Webhooks | High | Razorpay order verification (`order_id|payment_id`) and webhook signature validation use timing-safe HMAC-SHA256 via `crypto.timingSafeEqual`. Live checkout remains cleanly gated until `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET` are provisioned. | Code verified; merchant keys external |

---

## PoC Verification

1. **Blocked Self-Granted Pro Upgrade (`firestore.rules` + `/api/billing/start-trial`)**:
   - Calling Firestore `users/{uid}` update with `isPro: true, proPlanSource: 'razorpay', proPaymentRef: 'pay_forged'` is rejected by `isSafeSubscriptionUpdate()` because only unchanged subscription fields or a first-time bounded trial (`proTrialExpiresAt <= request.time + 7d`) are permitted from client context.
   - Repeated calls to `POST /api/billing/start-trial` return HTTP `409` (`trial_already_used`).
   - Expired trial profiles automatically evaluate to `isPro: false` in both server (`readCallerSafetyProfile` / `evaluateEntitlements`) and client (`computeClientEntitlements`) authorization paths.
2. **HMAC-SHA256 Razorpay Signature & Webhook Check (`server/services/billingService.ts`)**:
   - `POST /api/billing/verify-payment` and `POST /api/billing/webhook` return HTTP `403` on tampered or mismatched signatures and HTTP `200` only when timing-safe HMAC-SHA256 digests match.
3. **Cross-User Job Status Isolation (`server/routes/apiRouter.ts`)**:
   - `GET /api/jobs/weekly-coaching/status?userId=victim` from an unlinked user returns HTTP `403`.
4. **AI Quality & Safety Evaluation + Scale Benchmark (`npm test`)**:
   - Executed 12 test suites verifying nutrition floors, verified Indian food allergy safety, workout injury/equipment swapping, trainer privacy scopes, AI telemetry logging, 30 concurrent HTTP requests (`< 2s`), 120-client roster evaluation (`< 1s`), and binary PNG verification for all PWA assets.
