#!/usr/bin/env bash
set -euo pipefail

# Deploy Firestore rules + indexes and Storage rules to your user-owned Firebase project.
# Usage:
#   ./scripts/deploy-firebase.sh [firebase-project-id] [firestore|storage|all]

PROJECT_ID="${1:-${FIREBASE_PROJECT_ID:-${VITE_FIREBASE_PROJECT_ID:-}}}"
TARGET="${2:-all}"

if [[ -z "${PROJECT_ID}" && -f ".firebaserc" ]]; then
  PROJECT_ID="$(node -e "const fs=require('fs');const d=JSON.parse(fs.readFileSync('.firebaserc','utf8'));console.log(d.projects?.default||'');")"
fi

if [[ -z "${PROJECT_ID}" || "${PROJECT_ID}" == "YOUR_FIREBASE_PROJECT_ID" ]]; then
  echo "Error: Set FIREBASE_PROJECT_ID, pass project ID as arg 1, or update .firebaserc first." >&2
  exit 1
fi

if ! command -v firebase >/dev/null 2>&1; then
  echo "Error: Firebase CLI not found. Install with: npm install -g firebase-tools" >&2
  exit 1
fi

echo "Validating Firestore security rules with ESLint..."
npx eslint firestore.rules

case "${TARGET}" in
  firestore)
    firebase deploy --project "${PROJECT_ID}" --only firestore
    ;;
  storage)
    firebase deploy --project "${PROJECT_ID}" --only storage
    ;;
  all)
    firebase deploy --project "${PROJECT_ID}" --only firestore,storage
    ;;
  *)
    echo "Unknown target '${TARGET}'. Use: firestore | storage | all" >&2
    exit 1
    ;;
esac

echo "Deployment complete for project '${PROJECT_ID}'."
