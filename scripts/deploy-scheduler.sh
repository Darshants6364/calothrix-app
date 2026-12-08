#!/usr/bin/env bash
set -euo pipefail

# Provisions an hourly Cloud Scheduler HTTP trigger targeting /api/jobs/weekly-coaching/tick.
# Requires a user-owned Google Cloud / Firebase project with Cloud Scheduler enabled.
# Usage:
#   PROJECT_ID="your-gcp-project" REGION="asia-south1" SERVICE_URL="https://your-app-url" CRON_SECRET="your-secret" ./scripts/deploy-scheduler.sh

PROJECT_ID="${PROJECT_ID:-sapient-cascade-gf900}"
REGION="${REGION:-asia-south1}"
SERVICE_URL="${SERVICE_URL:?Set SERVICE_URL to your deployed backend URL}"
CRON_SECRET="${CRON_SECRET:?Set CRON_SECRET matching WEEKLY_COACHING_CRON_SECRET}"

gcloud scheduler jobs create http calotrix-weekly-adaptive-tick \
  --project="${PROJECT_ID}" \
  --location="${REGION}" \
  --schedule="0 * * * *" \
  --time-zone="UTC" \
  --uri="${SERVICE_URL}/api/jobs/weekly-coaching/tick" \
  --http-method=POST \
  --headers="Content-Type=application/json,x-cron-secret=${CRON_SECRET}" \
  --message-body='{"targets":[]}' \
  --attempt-deadline=180s
