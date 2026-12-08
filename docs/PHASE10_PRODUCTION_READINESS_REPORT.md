# CALOTHRIX — Phase 10 Production-Readiness & Scale Report

**Assessment Date**: 2026-12-07  
**Target Environment**: React 19 / Vite 8 + Express 4 (`server.ts`) + Firebase Auth/Firestore/Storage + `@google/genai` + PWA / Capacitor  
**Primary Admin**: `vishalgowda707@gmail.com`  

---

## 1. Executive Verdict

**Codebase Readiness**: **Production-hardened for architecture, authorization logic, AI safety/telemetry, billing verification code, backup tooling, and PWA assets.**  
**Live Launch Verdict**: **Conditional — Go only after closing the external infrastructure blockers listed in Section 9.** None of those external items (live merchant payment secrets, running Firebase rules deployment/emulator suite in CI, provisioning Admin IAM credentials, and native store keystore signing) can be completed purely inside the local workspace without external credentials/accounts.

---

## 2. Security Audit & Hardening Completed

1. **Authentication & Server RBAC (`src/middleware/auth.ts`, `server/services/authPermissionsService.ts`)**:
   - All authenticated API routes enforce `requireAuth` (`firebase-admin/auth` token verification).
   - Admin routes (`/api/admin/session`, `/api/admin/ai-errors`, `/api/admin/ai-usage`, `/api/admin/system-health`) enforce `requireAdmin` (`admins/{uid}` check).
   - Fixed authorization gap on `GET /api/jobs/weekly-coaching/status`: querying another `userId` now verifies either verified Admin status or active Trainer-Client linkage via `authorizeTrainerClientAccess`, returning `403` otherwise.
2. **Firestore & Storage Rules (`firestore.rules`, `firebase-blueprint.json`, `storage.rules`)**:
   - Locked `users/{userId}` creates/updates via `isSafeSubscriptionUpdate()` so clients cannot self-grant `isPro: true`, cannot forge `proPaymentRef` / `proPlanSource: 'razorpay'`, and can only start a single 7-day trial bounded to `request.time + 7d`.
   - Locked `commissionLedger` so trainers can only log `'Active'` ledger records (`0 <= amountInr <= 500000`, `0 <= commissionInr <= amountInr`) while `'Paid'` settlement requires an Admin.
   - Added client-read-only rules (`allow write: if false`) for `billingSubscriptions/{userId}` and `paymentTransactions/{txId}`.
   - Expanded `ai_scans` rule allow-list for Phase 10 telemetry fields (`trainerId`, `latencyMs`, `status`, `quotaConsumed`, `errorCode`, `workout_plan`, `trainer_client_intelligence`, `trainer_copilot`).
   - Verified syntax & security lint via `npx eslint firestore.rules` (0 errors, 0 warnings).
   - Audited `storage.rules`: private `progressPhotos/{userId}/{allPaths=**}` enforces owner/linked-trainer (`sharePhotos == true`) access + 10 MB image cap + strict `image/*` content-type check; exercise/food/profile uploads enforce owner/admin scope and size limits.
3. **DPDP Account Export & Cascade Deletion (`src/services/firestoreService.ts`, `src/components/client/ProgressAndProfileViews.tsx`)**:
   - Added `exportAllUserAccountData(uid)` exporting user profile, private PII, meal logs, saved meals, water logs, workouts, daily adherence, workout/diet plans, plan revisions, weekly summaries, weekly check-ins, progress logs, AI Assistant threads/messages, notifications, AI scans, and trainer links.
   - Updated `deleteAllUserAccountData(uid)` to also delete `notificationRateLimits/{uid}` alongside all user-owned docs/subcollections.
4. **HTTP Hardening (`server/app.ts`)**:
   - Added `X-Request-Id` correlation IDs, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-DNS-Prefetch-Control: off`, `Permissions-Policy: camera=(self), microphone=(), geolocation=()`, `app.disable('x-powered-by')`, and JSON error handling. Intentionally omitted `X-Frame-Options` so the preview iframe operates cleanly.

---

## 3. AI Monitoring & Telemetry (`server/services/aiUsageService.ts`, `server/ai/orchestrator.ts`)

- Upgraded `executeStructuredAiTask` and `aiUsageService.ts` to track every AI invocation (both **success** and **failure**) across:
  - **Model** (`gemini-4-hydrogen`, `gemini-3.1-flash-lite`)
  - **AI Task** (`meal_photo`, `import_plan`, `weekly_summary`, `workout_plan`, `assistant_chat`, `diet_plan`, `trainer_client_intelligence`, `trainer_copilot`, `weekly_adaptive_coaching`)
  - **User & Trainer Attribution** (`uid`, `trainerId`, `targetUserId`)
  - **Usage & Cost** (`promptTokens`, `outputTokens`, `totalTokens`, `estimatedCostUsd`, `estimatedCostInr`)
  - **Latency & Outcome** (`latencyMs`, `avgLatencyMs`, `p95LatencyMs`, `status: 'success' | 'failure'`, `statusCode`, `errorCode`, `quotaConsumed`)
- Exposed `GET /api/admin/ai-usage` & `GET /api/admin/system-health` to Admins and updated `AdminDashboard` -> `AdminAiUsagePanel` to display live KPIs, model/task/trainer breakdowns, and integration readiness.
- Fixed client-side scan logging labels in `src/services/aiService.ts` (`workout_plan`, `trainer_client_intelligence`, `trainer_copilot`).

---

## 4. AI Quality Evaluation (`server/aiQualityEvalPhase10.test.ts`)

Automated assertions verify accuracy, structured output validity, safety guardrails, and privacy boundaries across all 7 AI domains:
1. **Nutrition Calculations**: Adult deficit/surplus BMR/TDEE/macro/fiber/hydration precision + minor goal safety checks (`validateGoalPreference`).
2. **Food Identification & Allergy Rules**: Verified Indian food matching (`Paneer Tikka`, `Dal Tadka`), hallucinated food rejection confidence (`< 0.5`), dietary/allergen exclusion (`vegetarian`, `peanut`), and smart meal recommendations.
3. **Workout Generation**: Equipment compatibility (`home_bodyweight` never prescribes barbell movements — also fixed an edge-case in `hardenAndValidateWorkoutPlan` where fallback exercises weren't substituted if pattern-matched alternatives were empty), injury exclusions, and experience programming bounds.
4. **Exercise Substitutions**: Safe pattern/muscle substitutions for chest pressing under bodyweight-only beginner constraints.
5. **Trainer Client Intelligence**: Privacy enforcement when `shareFood: false` (never leaks unshared logs into summary/intelligence output) + defensive handling of sessions missing `totalVolumeKg`.
6. **Weekly Adaptive Coaching**: Distinguishes incomplete logging (`dataReliability: 'incomplete'`, `decision: 'more_data_required'`) from poor adherence, enforces calorie floors, and recommends deloading under severe fatigue (`energyLevel: 1`, `perceivedRpe: 9.5`).
7. **Trainer Copilot**: Deterministic intent classification (`roster_analysis`, `compare_workout_plans`, `client_message`) and multi-plan volume comparison accuracy.

---

## 5. Performance & Scalability

- **Bounded Reads & Indexed Queries (`firestore.indexes.json`)**: Queries use bounded `.limit(...)` windows (meals, workouts, adherence, chat messages, 200-scan admin window, bounded 7d quota count).
- **Concurrency & Roster Benchmarks (`server/productionReadinessPhase10.test.ts`)**:
  - 30 concurrent HTTP requests to `/api/health/ready` and `/api/billing/plans` complete in `< 2000ms` with `100%` HTTP 200 responses.
  - 120-client roster intelligence + comparison generation (`buildTrainerAttentionQueue` + `computeClientComparisons`) executes cleanly in `< 1000ms`.

---

## 6. Reliability, Observability & Recovery

- **Correlation & Error Monitoring**: Express emits structured JSON alerts for 5xx/slow (`>= 3000ms`) HTTP requests alongside `X-Request-Id` correlation headers and structured JSON AI error logs (`ai_execution_error`). Optional Sentry (`VITE_SENTRY_DSN`) and PostHog (`VITE_POSTHOG_KEY`) hooks are wired cleanly for runtime secrets.
- **Health Endpoints**:
  - `GET /api/health` preserved strictly as `{ ok: true, service: 'calotrix-api' }`.
  - `GET /api/health/ready` reports uptime and non-secret integration flags (`aiConfigured`, `razorpayConfigured`, `weeklyCronSecretConfigured`).
- **Scheduler Idempotency & Retries**: Weekly adaptive scheduler (`weeklyAdaptiveScheduler.ts`) enforces per-user-per-week locks, exponential backoff (`retry_scheduled`), quota gating (`skipped_quota`), exhaustion notifications (`failed_notified`), and constant-time cron secret verification.
- **Backup & Recovery Script (`scripts/firestore-export-import.mjs`)**: Updated `TOP_LEVEL_COLLECTIONS` and `SUBCOLLECTIONS` to back up and restore every Phase 1–10 collection including `admins`, `invitePreviews`, `planRevisions`, `weeklySummaries`, `weeklyAdaptationJobs`, `aiAssistantThreads` (`messages`), `billingSubscriptions`, and `paymentTransactions`.

---

## 7. Business & Subscription Readiness

- **Authoritative Plan Catalog (`server/services/billingService.ts`)**:
  - Pro Annual: `₹2,999` / 365 days / 7-day trial (`299900` paise).
  - Pro Monthly: `₹399` / 30 days / 7-day trial (`39900` paise).
- **Real Entitlement Enforcement**: Replaced client-side `useEntitlements` mock `isPro: true` with `computeClientEntitlements` backed by live Firestore snapshots and server-side `evaluateEntitlements` automatically downgrading expired trials.
- **Verified Checkout & Trial Endpoints**:
  - `POST /api/billing/start-trial` enforces one trial per account via server timestamps + Firestore rules.
  - `POST /api/billing/create-order`, `POST /api/billing/verify-payment`, and `POST /api/billing/webhook` implement Razorpay REST order creation and HMAC-SHA256 verification.

---

## 8. Mobile & PWA Readiness

- **Installable PWA Assets Created**: Generated missing PNG assets in `/public/`:
  - `/public/pwa-192x192.png` (192×192)
  - `/public/pwa-512x512.png` (512×512)
  - `/public/pwa-maskable-512x512.png` (512×512 maskable safe zone)
  - `/public/apple-touch-icon.png` (180×180)
- **Offline & Video Fallbacks**: Workbox offline fallback (`public/offline.html`) + Firestore persistent local cache verified; added explicit offline message and "Retry clip" recovery control in `ExerciseVideoPlayer`.
- **Android Hardware Back & Push Readiness**: Verified hardware back navigation event listener in `src/App.tsx` + `src/lib/capacitor.ts`; added `getPushNotificationReadiness()` capability reporter.

---

## 9. Remaining Unresolved Blockers & External Risks (Honest Launch Checklist)

Before switching real paying users or app-store builds to production, the following **external / environment** items remain unresolved locally and MUST be completed in deployment:

1. **Payment Gateway Merchant Keys & Server Persistence IAM**:
   - `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET` are unset in this environment (`.env.example` documents them). Paid card/UPI checkouts return `503 payment_gateway_unconfigured` until live/test Razorpay credentials are configured.
   - Server-side `billingSubscriptions` / `paymentTransactions` writes on Razorpay webhook events require `GOOGLE_APPLICATION_CREDENTIALS` (Firebase Admin service account with Firestore IAM permissions, typically Blaze/upgraded project IAM rather than Starter Tier).
2. **Firebase Security Rules Deployment & Emulator Execution**:
   - Updated `firestore.rules` (v10), `storage.rules`, and `firestore.indexes.json` must be deployed via `npm run firebase:deploy`.
   - `npm run test:rules` (`firestore.rules.test.ts` + `storage.rules.test.ts`, including new tests 47–49) requires the Firebase Emulator Suite (`FIRESTORE_EMULATOR_HOST` / `FIREBASE_STORAGE_EMULATOR_HOST`), which is not running in this container.
3. **NPM Transitive Dependency Advisories**:
   - Earlier `bun audit` surfaced 26 transitive dependency advisories (`@grpc/grpc-js` via `firebase` / `firebase-admin`, `tar` via `@capacitor/cli`, `glob`, `minimatch`). Track upstream SDK minor/major updates and verify Capacitor Android/iOS build outputs (`npx cap sync`) before store submission.
4. **CDN & Native Push Plugin Rollout**:
   - External R2/CDN URL reachability for full 3D exercise videos (`VITE_EXERCISE_CLIPS_BASE_URL`) and native `@capacitor/push-notifications` FCM token sync (requiring Play Services `google-services.json` / APNs key) are ready architecturally but unverified against live native hardware binaries here.
5. **Observability Keys & Scheduled Cron Secret**:
   - Configure `WEEKLY_COACHING_CRON_SECRET`, `VITE_SENTRY_DSN`, and `VITE_POSTHOG_KEY` in production secrets so Cloud Scheduler and external telemetry dashboards capture live traffic.
