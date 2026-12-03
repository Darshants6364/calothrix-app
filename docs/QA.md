# Calotrix End-to-End QA & Pilot Checklist

> Scope: Client flows, Trainer studio flows, `/admin` RBAC workflows, PWA/Offline behavior, and the 5-trainer pilot checklist (Phase 5D). Deferred Blaze/IAM items (FCM push, nightly Cloud Functions, Universal/App Links, Storage, Server-side deletion, Apple/Phone sign-in, Health Connect/Apple Health, Store submission) are excluded until dedicated Firebase project ownership confirmation.

---

## 1. Security, Consent & Auth Gate
- [ ] Unauthenticated user opening app sees Welcome / Sign In screen; Firestore private reads do not leak data.
- [ ] Signing in with unverified email prompts verification before onboarding or database writes succeed.
- [ ] First-time user must accept **DPDP Consent** (`dpdpConsentAt`, `dpdpConsentVersion`) before entering tracking views.
- [ ] Privacy Policy & Terms of Service are reachable from both Onboarding and Client/Trainer Settings, with Grievance Officer contact visible.
- [ ] No hardcoded API keys or admin credentials anywhere in client bundle.

---

## 2. Client Flows

### 2.1 Onboarding & Safety Floors
- [ ] Role selection (`Client` / `Trainer`) and Fitness Goal (`Lose fat`, `Build muscle`, `Stay fit`, `Eat better`).
- [ ] Body metrics (`birthYear`, `sex`, `weightKg`, `targetWeightKg`, `heightCm`, `trainingDaysPerWeek`) compute Mifflin-St Jeor calories & macros accurately.
- [ ] **Safety calorie floor**: Attempting to save targets below `1200 kcal` (female/other) or `1500 kcal` (male) snaps/clamps to the minimum safe floor and shows a safety warning.
- [ ] **Under-18 protection**: Setting `birthYear` indicating age `< 18` suppresses calorie deficit targets and applies at least maintenance calories + higher minimum floor.
- [ ] Timezone defaults to `Asia/Kolkata` and can be changed in Settings; day rollovers match the selected IANA timezone, not UTC.

### 2.2 Nutrition & Food Logging
- [ ] **Food Search (`foods` catalog)**: Loads Firestore `system` + user custom foods with offline in-code catalog fallback (~510 Indian foods).
- [ ] Header shows exact **Verified** vs **Estimate** food counts (`Verified: X · Estimate: Y`).
- [ ] Each food card displays `Verified` badge (only when `verified === true`) or `Estimate` badge.
- [ ] Selecting a food allows switching household measures (`katori`, `roti`, `tbsp`, `piece`) OR scaling per-100g grams, updating calories & protein/carbs/fat live.
- [ ] **Extra Meal Slots & Times**: User can add/rename custom meal slots (e.g., `Pre-Workout`, `Late Snack`) with custom `mealTime` labels and reorder or log directly into them.
- [ ] **Saved Meals**: Multi-item combinations can be saved as reusable presets (`savedMeals`) and logged in one tap.
- [ ] **Recipe Builder**: Supports `manual` macro entry AND `calculated` mode summing ingredient foods divided by servings.
- [ ] **Barcode Lookup**: Scanning/entering a barcode hits `/api/barcode` (requires Firebase Auth Bearer token + rate-limited) and returns Open Food Facts nutrition data; unknown barcodes open a clean manual creation fallback.
- [ ] **AI Meal Photo Review**: Uploading/capturing a meal photo hits `/api/ai/analyze-meal-photo`, enforces `appConfig/limits` quota, matches items against catalog foods (`Estimate` badge for estimates), logs `ai_scans` with cost & `unmatchedFoods`, and allows logging unmatched items manually.
- [ ] **Coach Diet Plan Alternatives & "Ate something else"**: Planned meals display trainer-configured swap alternatives and allow logging an unplanned alternative (`status: 'swapped'`) without deleting history.

### 2.3 Workouts & 3D Exercise Player
- [ ] Exercise library loads ~170 seeded exercises (`exercises`) with `targetMuscles` filter chips and `difficulty` filter (`Beginner`, `Intermediate`, `Advanced`).
- [ ] Exercises with demo video (`clipId` e.g., Bench Press, Incline Dumbbell Press) loop smoothly (`muted`, `playsInline`, ~720p) via `getExerciseClipUrl()`; exercises without a clip display a clean placeholder card with target muscle chips (never a broken video frame).
- [ ] Assigned plan exercises show the **Calotrix 3D | Trainer video** toggle when a trainer `videoUrl` exists, plus a safe **Open link** fallback when embedding is unsupported.
- [ ] Rest timer plays completion beep/vibration and persists the **Mute** toggle (`restTimerMuted`).
- [ ] Completing a workout logs `workoutSessions`, updates PR/volume totals, and refreshes `dailyAdherence/{userId_date}`.

### 2.4 Progress, Weekly AI Summary & Trainer Link
- [ ] Weight, waist, chest, and arm measurements log cleanly into `progressLogs` and sync `dailyAdherence`.
- [ ] Progress screen displays calorie adherence, **protein adherence %**, and a weekly check-in summary card.
- [ ] **Weekly AI Summary**: Calls `/api/ai/weekly-summary`, logs token cost to `ai_scans`, respects `appConfig/limits`, never returns medical claims or unsafe deficit suggestions, and displays the mandatory `"AI-generated, not medical advice"` disclaimer.
- [ ] **Trainer Connect & Sharing Toggles**: Opening an invite link/code renders the `"Connect with Trainer X?"` consent screen showing every shared scope (`shareFood`, `shareWorkouts`, `shareWeight`, `sharePhotos` **OFF by default**).
- [ ] Switching trainers preserves all historical `mealLogs`, `workoutSessions`, and `progressLogs`. Self-referral (`referralTrainerId == uid`) is blocked.
- [ ] **Coach Chat & Comments**: Real-time chat works with meal/workout/photo attachments; trainer comments appear on individual meal logs, workout sessions, and weekly check-ins.
- [ ] **In-App Notifications**: Bell shows unread count; users can mark single/all read and toggle per-category `notificationPrefs` in Settings.

---

## 3. Trainer Studio Flows
- [ ] **Today & Needs Attention Queue**: Accurately flags clients who missed 2+ days OR haven't logged food in 2 days — **including clients with zero `dailyAdherence` documents over the last 3 days**.
- [ ] Trainers can dismiss individual alerts (`dismissedAlerts` persisted on `trainerLinks`).
- [ ] **Clients List & Filter Chips**: Filter chips (`Trained today`, `Missed 2+ days`, `Hasn't logged food`, `Check-in due`) match `dailyAdherence` state in real time.
- [ ] **Client Detail**: Displays 4-week (28-day) adherence heatmap, weight + measurement trend, protein adherence, and respects each `shareFood` / `shareWorkouts` / `shareWeight` / `sharePhotos` toggle.
- [ ] **Plan Builders & AI Import**: Trainers can build Workout & Diet plans, parse unstructured plans via Gemini AI Import, set `startDate`, **bulk assign** to multiple clients, **copy** a plan to another client, and **export as PNG Image and PDF**.
- [ ] **Trainer Comments**: Trainers can post inline feedback on shared client meals, workouts, and check-ins (client sees the comment immediately; trainer cannot alter calories/weights).
- [ ] **Invites**: Setting `expiresAt` works; personalized links include one-tap **WhatsApp (`wa.me`)** sharing and display `acceptedBy` once redeemed.

---

## 4. Admin Console (`/admin`) & Narrow RBAC
- [ ] User without `admins/{uid}` document navigating to `/admin` or calling `GET /api/admin/session` receives Access Denied / HTTP `403`.
- [ ] User with manually created `admins/{uid}` doc sees **Open Admin Console** in Settings and accesses `/admin`.
- [ ] **Omitted billing tabs**: Verify no subscriptions, commission, or payouts pages exist in `/admin`.
- [ ] **Users tab**: Lists user profiles (`displayName`, `role`, `goal`, `timezone`) without loading `private/pii`.
- [ ] **Trainers tab**: Lists trainers with active client counts derived from `trainerLinks`.
- [ ] **Food DB Editor**: Search/filter unverified foods, inspect **Verified vs Unverified** counts, edit macros/serving/category, single-verify (`verified: true`), and bulk-verify selected/filtered foods.
- [ ] **Exercise Editor**: Edit `clipId`, `targetMuscles`, `difficulty`, `equipment`, and `muscleGroup`; save persists to `/exercises/{id}`.
- [ ] **AI Usage & Cost**: Aggregates `ai_scans` per user per day showing scan count, token usage, USD cost, and INR cost.
- [ ] **Unmatched Foods Report**: Aggregates frequent unmatched items from `ai_scans.unmatchedFoods` with one-tap **+ Add to Food DB** workflow.
- [ ] **Privacy Hardening Check**: Verify in Firestore Rules Tests (test 36) that an admin account is strictly `PERMISSION_DENIED` from reading `media`, `weeklyCheckIns`, `chatThreads`, `messages`, or `users/*/private`.

---

## 5. PWA & Mobile Shell (Capacitor Scaffolding)
- [ ] `npm run build` outputs Web App Manifest (`dist/manifest.webmanifest`), precached app shell service worker (`dist/sw.js`), and `/offline.html`.
- [ ] **Offline fallback**: With network disabled in DevTools, navigating to an uncached path renders `/offline.html` cleanly with `#0E1116` styling and working `Try again` retry button; opening the app shows `OfflineIndicator` banner.
- [ ] `PWAInstallBanner` renders cleanly when `beforeinstallprompt` fires and can be dismissed persistently.
- [ ] `npx cap sync` (when Android/iOS platforms are added locally) copies `dist/` cleanly with safe-area CSS (`safe-top`, bottom nav inset) and Android hardware back handler active.

---

## 6. 5-Trainer Pilot Checklist (Pre-Blaze Field Test)

### 6.1 Pilot Cohort Setup
- [ ] Onboard **5 pilot coaches** (mix of hypertrophy, fat-loss, and Indian home-nutrition specialists) with 3–5 real test clients each (15–25 clients total).
- [ ] Assign each trainer's invite code (`trainerCodes`) and verify personalized WhatsApp invite link delivery.
- [ ] Seed Firestore catalog via `npm run seed:catalog` and spot-check top 50 Indian staples in `/admin` Food DB Editor (export remaining via `npm run foods:export-unverified`).
- [ ] Confirm `appConfig/limits` values match pilot budget (`freeAiScansPerWeek`, `freeHistoryDays`, `freePlanCount`).

### 6.2 What to Observe Daily (Days 1–14)
- [ ] **Client onboarding completion rate**: Time from Google/Email sign-in + DPDP consent to first logged meal/workout (target `< 4 min`).
- [ ] **Food search accuracy**: Count of unmatched Indian foods logged via AI photo (`/admin -> Unmatched Foods`); prioritize adding top 20 missing staples weekly.
- [ ] **Adherence accuracy**: Confirm timezone rollover (`Asia/Kolkata` 00:00 IST) accurately flips Today status and triggers `Needs Attention` after 2 inactive days.
- [ ] **Trainer workflow latency**: Time to build/assign a weekly Workout + Diet plan, copy across clients, and export PDF/PNG for WhatsApp delivery.
- [ ] **AI scan cost burn rate**: Monitor daily per-user cost in `/admin -> AI Usage & Cost` to ensure Gemini Flash spend stays within per-client unit economics.
- [ ] **Offline gym floor reliability**: Observe workout logging inside low-signal gym basements (PWA cached shell + set timer responsiveness).

### 6.3 Bug & Friction Triage Template
Log every pilot issue during the 2-week trial with these 5 fields before enabling Phase 6 IAM/Blaze features:

| Field | Detail to Capture |
| --- | --- |
| **Trainer / Client Role & Device** | e.g., Client on Android Chrome PWA / iOS Safari / Trainer Desktop |
| **Screen & Action** | e.g., Food Search -> Household Measure -> Log Dinner |
| **Expected vs Actual** | Exact error toast or wrong macro/date calculation |
| **Screenshot / Console / Rules Error** | Any `PERMISSION_DENIED` or `/api/*` HTTP 4xx/5xx |
| **Severity (`P0` Blocker / `P1` Friction / `P2` Polish)** | P0 fixed same day; P1 batched before public launch |

### 6.4 Pilot Exit Criteria (Before Phase 6 Cutover)
- [ ] Zero P0 data-loss, privacy-leak, or calculation bugs across 14 days.
- [ ] All 5 pilot trainers confirm PDF/PNG plan export, Needs Attention alerts, and 4-week adherence heatmaps replace their spreadsheet tracking.
- [ ] Top 100 pilot unmatched/unverified Indian foods verified in `/admin`.
- [ ] Dedicated Firebase project created + Blaze enabled -> ready to unlock deferred Phase 6 items (FCM push, nightly Cloud Functions, App/Universal Links, Cloud Storage media, Server-side deletion, Apple/Phone Auth, Health Connect/Apple Health, Store builds).
