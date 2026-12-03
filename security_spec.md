# Calotrix Firestore Security Specification (Phase 0 – Phase 5)

## 1. Data Invariants
1. **Owner-Bound Writes**: Every user-owned document (`mealLogs`, `savedMeals`, `waterLogs`, `workoutSessions`, `progressLogs`, `weeklyCheckIns`, `foods`, `recipeBookmarks`, `media`, `dailyAdherence`) MUST carry `userId == request.auth.uid` (or `ownerId == request.auth.uid`) on creation and keep that ownership immutable on update.
2. **PII Isolation**: User email, phone number, and trainer payout UPI are isolated in `/users/{userId}/private/pii` and readable/writable exclusively by the document owner (`request.auth.uid == userId`), never by trainers or admins.
3. **Trainer-Client Privacy Sharing**: Trainers may read client meal logs, workout sessions, weight logs, check-ins, daily adherence rollups, and progress media ONLY when `trainerId == request.auth.uid && sharedWithTrainer == true && hasActiveTrainerLink(trainerId, userId)`.
4. **Master Gate on Chat**: Messages in `/chatThreads/{threadId}/messages/{messageId}` require the parent `/chatThreads/{threadId}` document to exist and verify `senderId == request.auth.uid` and `senderId` is either `trainerId` or `clientId` on the parent thread.
5. **Path & Field Size Hardening**: All document IDs match `^[a-zA-Z0-9_\-]+$` (`<= 128` chars), `mealSlot` IDs match `^[a-z0-9_\-]+$` (`<= 40` chars), strings are length-bounded, arrays have explicit `.size()` caps, and `createdAt`/`updatedAt` timestamps match `request.time`.
6. **System Catalog & Admin Editor Guard**: Signed-in users may read/query `/foods` and `/exercises` documents where `ownerId == 'system'`. Custom client `foods` writes cannot forge `verified: true`, and regular users cannot write `/exercises`. Users holding a manually created `/admins/{uid}` document may edit/verify `/foods` and edit `/exercises`.
7. **Narrow Admin RBAC**: `/admins/{uid}` allows self-get only (`allow list, write: if false`). Admins have narrow read access strictly to `/users/{userId}` (excluding `/private/pii`), `/trainerLinks`, `/trainerCodes`, `/foods`, `/exercises`, and `/ai_scans`. Admins are strictly denied access to `/media`, `/weeklyCheckIns`, `/chatThreads`, `/chatThreads/*/messages`, and `/users/*/private`. Admin access is also enforced server-side on `/api/admin/*`.
8. **Trainer Log Comments**: Active linked trainers may add `trainerComment`, `trainerCommentAt == request.time`, and `trainerCommentBy == request.auth.uid` on shared `mealLogs`, `workoutSessions`, and `weeklyCheckIns` without mutating user-logged nutrition, exercises, or ownership.
9. **Invites & Consent**: `/pendingInvites` supports expiry (`expiresAt`) and single-use recipient acceptance (`acceptedBy == request.auth.uid`, `acceptedAt == request.time`) without granting clients permission to alter `trainerId` or `referralCode`.
10. **In-App Notifications, Prefs & Rate Limiting**: `/dailyAdherence/{userId_date}` enforces deterministic key matching (`docId == userId + '_' + date`). `/notifications/{notificationId}` enforces max lengths (`title <= 120`, `body <= 400`), respects recipient `notificationPrefs[category]`, requires atomic `/notificationRateLimits/{senderId}` batching capped at `<= 15` per 50s window, and limits recipients to toggling `read`.

## 2. The "Dirty Dozen+" Payloads (Expected: `PERMISSION_DENIED`)
1. **Unauthenticated read/write**: Reading `/users/u1` without `request.auth`.
2. **Unverified email write**: Creating a `/mealLogs/m1` doc with `email_verified: false`.
3. **Identity spoofing**: Creating `/mealLogs/m2` where `userId: "victimUid"` while signed in as `"attackerUid"`.
4. **Ghost/Shadow field injection**: Creating `/users/u1` with an undeclared field `{ isVerifiedAdmin: true }`.
5. **PII blanket read**: Reading `/users/victimUid/private/pii` while signed in as `"attackerUid"` or an `"adminUid"`.
6. **Privilege/role tamper via trainerLink or admins**: Client trying to write `/admins/{uid}` or forge a `trainerLinks` document where `clientId != request.auth.uid && trainerId != request.auth.uid`.
7. **Unshared data scrape**: Trainer querying `mealLogs` or `dailyAdherence` of a client with `sharedWithTrainer == false`.
8. **Blanket list bypass**: Running an unconstrained `list` query on `/mealLogs`, `/dailyAdherence`, or `/notifications` without scoping to `userId` or `trainerId`.
9. **Path ID poisoning**: Writing to `/foods/${"a".repeat(200)}` or `/dailyAdherence/wrong_key`.
10. **Denial of Wallet oversized payload**: Writing a `/media/m1` doc with `dataUrl` exceeding `450,000` characters, or notification `title > 120` / `body > 400`, or exceeding per-sender notification rate limit (`> 15`).
11. **Chat & Notification spoofing**: Posting to `/chatThreads/t1_c1/messages/msg1` or `/notifications/n1` with `senderId != request.auth.uid`, toward an opted-out recipient (`notificationPrefs`), or toward an unlinked stranger.
12. **Admin privacy boundary**: Admin user attempting to read `/media/*`, `/weeklyCheckIns/*`, `/chatThreads/*`, or `/users/*/private/*`.

