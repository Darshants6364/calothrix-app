# CALOTHRIX — Audit & Mobile Production Plan

## 1. What exists today (verified)

| Area | State |
|---|---|
| Stack | React 19 + Vite 8 + Tailwind 4 SPA, Express API (`server/`), Supabase (auth/db/storage), Gemini AI, Razorpay, Capacitor 9 config |
| Size | ~88k lines, 236 files. Typecheck clean, **94/94 tests pass**, production build succeeds |
| Screens | Every screen in the Stitch designs already has an implementation: welcome, role choice, onboarding (goal / body / preferences / daily plan), home, nutrition, food search, quick add, AI meal photo, recipes, coach meals, workout, plan builder, workout player, exercise detail, progress, weekly check-in, coach chat, paywall, settings, connect trainer; trainer today / clients / client detail / builders / templates / import / messages / earnings / invite / settings; admin dashboard; legal + DPDP consent |
| Design | App already follows the Stitch direction (dark `#0E1116`, volt-lime accent, Manrope/Inter, light + dark themes) |
| Supabase | 34 tables, RLS on all, storage bucket `calotrix-media`, real user data present (1 user, 4 progress logs) |
| Backend API | 33 Express routes: AI (meal photo, plan import, workout/diet generation, assistant, trainer copilot), billing, invites, notifications, barcode, weekly coaching job, account delete |

So this is **not a rebuild**. It's a "make it ship as a native app" job plus hardening and polish.

## 2. Blocking issues for a native app

1. **API has no home on mobile (critical).** The app calls `/api/...` with relative URLs. In the browser that hits the Express server; inside the Android/iOS app the web bundle is served from `https://localhost` / `capacitor://localhost`, so **every AI, billing, invite and account-delete call fails**. Fix: an `API_BASE_URL` in the client, CORS on the server, and the Express API deployed to a public host.
2. **Payments violate store policy.** Pro (₹399/mo, ₹2,999/yr) is a digital subscription sold through Razorpay. Apple requires In-App Purchase for this; Google requires Play Billing (India's user-choice billing is the only alternative, and it's not available on iOS). Selling Pro through Razorpay inside the app is a likely rejection.
3. **OAuth / magic-link / invite links don't come back to the app.** `redirectTo: window.location.origin` points at `localhost` inside the native shell. This needs a custom URL scheme (`app.calotrix.fitness://auth-callback`) plus `appUrlOpen` handling, and Supabase redirect URLs set to match. Trainer invite links need the same treatment, and later App Links / Universal Links.
4. **No native projects yet.** There are no `android/` or `ios/` folders, and no icon or splash assets were generated from your icon.
5. **The PWA service worker is shipped into the native bundle.** In a Capacitor shell it can serve stale bundles after updates. It should be disabled for native builds.
6. **Missing native permissions.** Camera (meal photos, barcode) and photo library need `Info.plist` usage strings and Android manifest entries. Without them the app crashes or iOS rejects it.

## 3. Security findings (Supabase advisors)

- Five `SECURITY DEFINER` functions can be executed by `anon` (`is_admin`, `is_active_trainer_of`, `client_shares_scope`, `protect_user_privileged_fields`, `rls_auto_enable`). Revoke `anon` execute. The trigger and helper functions should not be callable over RPC.
- `set_updated_at` has a mutable `search_path`. Pin it.
- Leaked-password protection is off. Turn it on (dashboard setting).

## 4. Smaller issues

- Main JS chunk is over 500 kB. The `WaterView` dynamic import is defeated by static imports. Split it for a faster cold start.
- `firestoreService.ts` (3.5k lines) is the Supabase data layer under an old name. Rename it later; no functional change.
- `SETUP.md` still documents Firebase. Rewrite it for Supabase and the mobile builds.
- The barcode lookup uses a raw `fetch('/api/barcode')`. It gets the same base-URL fix as everything else.
- Native polish: safe-area insets, keyboard handling, Android back-stack (currently it jumps straight to home), haptics, network-status banner via `@capacitor/network`, and pausing or resuming timers on app background.

## 5. Proposed work (in order)

1. **Backend reachability:** add `VITE_API_BASE_URL`, route every client call through `apiClient` (including barcode), add strict CORS allowing the Capacitor origins, and add a Dockerfile so the API can be deployed.
2. **Native shell:** run `cap add android ios`; generate icons and splash screens from your C-arc icon; add permissions, the deep-link scheme and status bar/safe-area handling; disable the service worker on native; use `@capacitor/network` for connectivity, `@capacitor/haptics` and `@capacitor/keyboard`; handle the app lifecycle (pause/resume, session refresh, the workout timer).
3. **Auth on native:** native-aware OAuth for Google and Apple (Apple sign-in is mandatory on iOS once Google is offered), email/password, email verification and reset, and phone OTP if enabled. Deep-link callback handling.
4. **Payments:** set up the store-compliant path from the decision in section 6.
5. **Supabase hardening:** a migration for the advisor findings, re-running the advisors, and verifying RLS with a real test user.
6. **UX pass:** go screen by screen against the Stitch designs (light and dark). Fix spacing and hierarchy drift, add loading, empty and error states, fix navigation and back behaviour, and keep motion consistent.
7. **Testing:** run the end-to-end user journeys in a mobile viewport (sign up → onboarding → log meal → workout → progress → check-in; trainer invite → client link → plan build → chat), the existing test suite, typecheck, build and `cap sync`.
8. **Build pipeline:** I can't run Android/iOS builds in this sandbox. I'll add GitHub Actions for a signed Android AAB/APK, plus an iOS archive guide (needs a Mac or Codemagic). I'll also rewrite `SETUP.md`.

Out of scope for now, as you asked: workout videos and AI media.
