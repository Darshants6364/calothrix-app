> **Mobile apps (Android / iOS), Render hosting, push and in-app purchases:** see [`docs/MOBILE_SETUP.md`](docs/MOBILE_SETUP.md).
> Note: the backend has since moved to Supabase; Firebase sections below are historical.

# Calotrix — User-Owned Firebase Migration & Setup Guide

This guide walks you through moving Calotrix onto a **user-owned Firebase project** with zero hard-coded project IDs, full Authentication providers, Firestore & Storage security rules, and optional Cloud CDN exercise video hosting.

---

## 1. Create a Firebase Project & Enable Blaze Plan

1. Open [Firebase Console](https://console.firebase.google.com/) and click **Add project** (e.g. `calotrix-prod`).
2. Under **Usage and billing** (bottom-left), click **Modify plan** and upgrade to **Blaze (Pay as you go)**.
   - Required for **Firebase Storage**, **Phone Auth** SMS quotas beyond free limits, and Cloud Run / production deployments.
   - Set a monthly budget alert in Google Cloud Billing (`$5` / `₹500`) right away.

---

## 2. Register the Web App & Capture Client Config

1. In **Project Overview**, click the **Web (`</>`)** icon to register your web app (`Calotrix Web`).
2. Copy the generated `firebaseConfig` values into your `.env` (from `.env.example`):
   - `VITE_FIREBASE_API_KEY`
   - `VITE_FIREBASE_AUTH_DOMAIN`
   - `VITE_FIREBASE_PROJECT_ID`
   - `VITE_FIREBASE_STORAGE_BUCKET`
   - `VITE_FIREBASE_MESSAGING_SENDER_ID`
   - `VITE_FIREBASE_APP_ID`
   - `VITE_FIREBASE_MEASUREMENT_ID`
3. Update `.firebaserc` with your project ID:
   ```json
   {
     "projects": {
       "default": "<your-firebase-project-id>"
     }
   }
   ```

---

## 3. Enable Authentication Providers & Authorized Domains

In **Authentication → Sign-in method**, enable all four providers supported by Calotrix:

1. **Email/Password**: Enable **Email/Password** (keep Email link disabled unless needed; Calotrix sends email verification on signup).
2. **Google**: Enable **Google**, set a support email, and save.
3. **Apple**:
   - Enable **Apple**.
   - In Apple Developer Portal: register a **Services ID** (`com.calotrix.web`), configure **Sign In with Apple** with your Firebase auth callback URL (`https://<your-project-id>.firebaseapp.com/__/auth/handler`), and create a **Sign In with Apple Key** (`.p8`).
   - Paste your **Services ID**, **Apple Team ID**, **Key ID**, and **Private Key** into Firebase Auth → Apple.
4. **Phone**:
   - Enable **Phone**.
   - Add test phone numbers for QA under **Phone numbers for testing** so you do not burn SMS quota during development.
5. **Authorized Domains**:
   - Go to **Authentication → Settings → Authorized domains**.
   - Confirm `localhost` is present for local dev, and add your staging and production domains (e.g. `app.calotrix.in`, Cloud Run URL, or AI Studio preview host).

---

## 4. Provision Firestore Database & Composite Indexes

1. Open **Firestore Database → Create database**.
2. Choose **Standard edition**, select a region close to users (e.g. `asia-south1` Mumbai), and choose **Start in production mode**.
3. Use the `(default)` database ID (or set `VITE_FIREBASE_FIRESTORE_DATABASE_ID` & `FIREBASE_FIRESTORE_DATABASE_ID` if you create a named database).
4. Note: `firestore.indexes.json` already defines the composite indexes for `trainerId` + `sharedWithTrainer` across `mealLogs`, `workoutSessions`, `progressLogs`, and `weeklyCheckIns`.

---

## 5. Provision Firebase Storage Bucket (and Optional 3D Exercise Clips Host)

1. Open **Storage → Get started** and create the default bucket (`<your-project-id>.firebasestorage.app` or `.appspot.com`).
2. Keep **Production rules** — `storage.rules` restricts access to verified authenticated owners and linked trainers.
3. **Exercise 3D Clips (`VITE_EXERCISE_CLIPS_BASE_URL`)**:
   - During development, `bench-press.mp4` and `incline-dumbbell-press.mp4` (~720p silent loops, <1 MB each) are served from `/dev-media/exercises` via `/__dev-clips/*` and excluded from `dist/`.
   - For production, upload those clips to a public prefix in your Storage bucket (e.g. `gs://<your-bucket>/public/exercise-clips/`) or a CDN bucket and set:
     ```env
     VITE_EXERCISE_CLIPS_BASE_URL=https://storage.googleapis.com/<your-bucket>/public/exercise-clips
     ```

---

## 6. Create Service Account for `firebase-admin` & Migration Scripts

1. In Firebase Console → **Project settings → Service accounts**, click **Generate new private key**.
2. Save the JSON file **outside** the repository (never commit service account keys).
3. Export or set in `.env`:
   ```env
   FIREBASE_PROJECT_ID=<your-firebase-project-id>
   FIREBASE_STORAGE_BUCKET=<your-storage-bucket>
   FIREBASE_FIRESTORE_DATABASE_ID=(default)
   GOOGLE_APPLICATION_CREDENTIALS=/absolute/path/to/service-account.json
   ```

---

## 7. Run Security Rules Emulator Tests Locally (Requires JDK 17+)

1. Install Firebase CLI & verify Java:
   ```bash
   java -version
   npm install -g firebase-tools
   firebase login
   ```
2. Run both Firestore and Storage rules test suites inside the local emulator:
   ```bash
   npx firebase emulators:exec --only firestore,storage "npm run test:rules"
   ```
   Or validate rules syntax statically:
   ```bash
   npx eslint firestore.rules
   ```

---

## 8. Deploy Rules, Indexes & Migrate Existing Data

### Deploy Firestore Rules, Composite Indexes & Storage Rules
```bash
npm run firebase:deploy
# Or explicitly target a project / service:
./scripts/deploy-firebase.sh <your-firebase-project-id> all
```

### Export / Import Firestore Data (Optional)
Export from an existing project:
```bash
GOOGLE_APPLICATION_CREDENTIALS=/path/to/source-sa.json \
FIREBASE_PROJECT_ID=<source-project-id> \
FIREBASE_FIRESTORE_DATABASE_ID=<source-db-id> \
npm run firestore:export -- --out=firestore-export.json
```

Import into your new user-owned project:
```bash
GOOGLE_APPLICATION_CREDENTIALS=/path/to/target-sa.json \
FIREBASE_PROJECT_ID=<target-project-id> \
FIREBASE_FIRESTORE_DATABASE_ID=(default) \
npm run firestore:import -- --in=firestore-export.json
```

---

## 9. Next Step After Confirming Your New Project

Once your new project ID & service account are ready and confirmed, the remaining server-side tasks can be enabled:
- Server-side DPDP account deletion endpoint (`firebase-admin`: Firestore + Storage + Auth, idempotent/resumable, anonymize `ai_scans`, Apple token revocation)
- Live `storage.rules` deployment and one-time media migration
