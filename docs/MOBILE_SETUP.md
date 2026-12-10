# Calotrix — Android & iOS setup

The native apps are the existing Vite + React web app wrapped with **Capacitor 9**
(`android/`, `ios/`). The Express API is hosted separately (Render) and the app talks to
Supabase directly for auth and data, exactly like the web app.

```
Phone (Capacitor WebView, origin https://localhost / capacitor://localhost)
  ├── Supabase (auth, RLS tables, storage)          ← VITE_SUPABASE_URL / ANON_KEY
  └── Express API on Render (/api/*)                 ← VITE_API_BASE_URL
        ├── AI (Gemini), billing webhooks (Razorpay web, RevenueCat native)
        └── push fan-out (FCM / APNs) from device_tokens
```

All `VITE_*` values are **inlined at build time** — changing them means rebuilding the app.

---

## 1. Android test APK (GitHub Actions)

Workflow: `.github/workflows/android.yml`. Runs on every push to `mobile-production` / `main`
and on demand (**Actions → Android APK → Run workflow**).

### Repository variables (Settings → Secrets and variables → Actions → **Variables**)

| Variable | Required | Value |
|---|---|---|
| `VITE_SUPABASE_URL` | yes | `https://grqqjfnklmcskcnwxulg.supabase.co` |
| `VITE_SUPABASE_ANON_KEY` | yes | Supabase anon (public) key |
| `VITE_API_BASE_URL` | yes | Render URL, e.g. `https://calothrix-app.onrender.com` (https only, no trailing slash) |
| `VITE_PUBLIC_WEB_URL` | no | Public web origin for invite links (defaults to `VITE_API_BASE_URL`) |
| `VITE_REVENUECAT_ANDROID_KEY` | no | RevenueCat public SDK key `goog_…` (without it the Pro purchase button is disabled) |
| `VITE_REVENUECAT_ENTITLEMENT_ID` | no | defaults to `pro` |

### Repository secrets (optional)

| Secret | Enables |
|---|---|
| `GOOGLE_SERVICES_JSON` | Push notifications (contents of Firebase `google-services.json`, raw or base64). Sets `VITE_PUSH_ENABLED=true`. |
| `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` | Signed release APK + AAB for Play Console |

The build **fails fast** (`scripts/check-mobile-env.mjs`) if a required variable is missing.

### Installing on a phone

1. Open the repo's **Releases** page on the phone → newest *Android test build N* → tap
   `calotrix-N-debug.apk`. (The same file is also attached to the workflow run as an artifact.)
2. Allow "Install unknown apps" for your browser when Android asks.
3. A newer build installs over the old one (versionCode = workflow run number).

Debug APKs are signed with a throwaway debug key — fine for testing, **not** for the Play Store.

### Create a release keystore (once, keep it safe — losing it means you cannot update the app)

```bash
keytool -genkeypair -v -keystore calotrix-release.jks -alias calotrix \
  -keyalg RSA -keysize 4096 -validity 10000
base64 -w0 calotrix-release.jks   # → ANDROID_KEYSTORE_BASE64
```

---

## 2. API hosting (Render free tier)

1. Render → **New → Blueprint** → select this repo (uses `render.yaml`).
2. Fill every `sync: false` variable in the dashboard (same values as your local `.env`).
3. After the first deploy, copy the service URL into the GitHub variable `VITE_API_BASE_URL`
   and re-run the Android workflow.

Free instances sleep after ~15 min idle; the first request after that takes ~30–60 s.

---

## 3. Supabase auth configuration

Authentication → URL Configuration → **Redirect URLs**, add:

- `app.calotrix.fitness://auth-callback` (native OAuth, email confirm, password reset)
- your web origin (Render URL / custom domain)

Providers:
- **Google**: Web OAuth client in Google Cloud; Supabase callback `https://grqqjfnklmcskcnwxulg.supabase.co/auth/v1/callback`.
- **Apple**: needs an Apple Developer account (Services ID + key). Required by App Review if Google sign-in is offered on iOS.
- **Phone OTP**: configure Twilio (Account SID, Auth Token, Messaging Service SID) under Auth → Providers → Phone.

Database: review and apply `supabase/migrations/20261210120000_mobile_security_and_push.sql`
(creates `device_tokens`, needed for push).

---

## 4. Push notifications

- **Android (FCM)**: Firebase project → add Android app `app.calotrix.fitness` → download
  `google-services.json` → GitHub secret `GOOGLE_SERVICES_JSON`. Firebase → Service accounts →
  generate key → Render env `FIREBASE_SERVICE_ACCOUNT_JSON`.
- **iOS (APNs)**: Apple Developer → Keys → new key with APNs → Render env `APNS_KEY_P8`,
  `APNS_KEY_ID`, `APNS_TEAM_ID`; `APNS_PRODUCTION=true` for TestFlight/App Store builds.
  In Xcode enable the *Push Notifications* capability; set `aps-environment` in
  `ios/App/App/App.entitlements` to `production` for release.

---

## 5. In-app purchases (RevenueCat)

1. Create products in Play Console / App Store Connect (monthly + yearly), add them to a
   RevenueCat project, attach both to an entitlement named **`pro`**, and put them in the
   *current* offering.
2. Public SDK keys → GitHub variables `VITE_REVENUECAT_ANDROID_KEY` / `VITE_REVENUECAT_IOS_KEY`.
3. Integrations → Webhooks: URL `https://<render-url>/api/billing/revenuecat-webhook`,
   Authorization header = any long random string; set the same string as Render env
   `REVENUECAT_WEBHOOK_SECRET`.

Razorpay remains the web checkout. Store policy forbids it inside the native apps.

---

## 6. iOS build (later — needs a Mac or Codemagic + Apple Developer account, $99/yr)

Already configured in `ios/`: bundle id `app.calotrix.fitness`, URL scheme, camera/photo
usage strings, background push mode, APNs forwarding in `AppDelegate.swift`, entitlements,
icons and splash, portrait-only on iPhone.

**Xcode (Mac):**
```bash
bun install && VITE_API_BASE_URL=https://<render-url> npm run cap:sync
npx cap open ios   # select your Team under Signing & Capabilities, then Product → Archive
```

**Codemagic (no Mac):** connect the repo, use a Capacitor iOS workflow with the commands above,
add the App Store Connect API key, and enable automatic code signing for `app.calotrix.fitness`.

---

## 7. Local commands

```bash
npm run mobile:check-env   # validates VITE_* for a native build
npm run cap:sync           # check env → vite build → cap sync
npx cap open android       # Android Studio
npx capacitor-assets generate --iconBackgroundColor '#0E1116' --splashBackgroundColor '#0E1116'
                           # regenerate icons/splash from resources/
```

Never commit `google-services.json`, `GoogleService-Info.plist`, keystores or `.p8` keys
(they are in `.gitignore`).
