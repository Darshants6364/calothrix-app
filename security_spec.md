# Calotrix Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. **Owner-Bound Writes**: Every user-owned document (`mealLogs`, `savedMeals`, `waterLogs`, `workoutSessions`, `progressLogs`, `weeklyCheckIns`, `foods`, `recipeBookmarks`, `media`) MUST carry `userId == request.auth.uid` (or `ownerId == request.auth.uid`) on creation and keep that ownership immutable on update.
2. **PII Isolation**: User email, phone number, and trainer payout UPI are isolated in `/users/{userId}/private/pii` and readable/writable exclusively by the document owner (`request.auth.uid == userId`).
3. **Trainer-Client Privacy Sharing**: Trainers may read client meal logs, workout sessions, weight logs, check-ins, and progress media ONLY when `trainerId == request.auth.uid && sharedWithTrainer == true`.
4. **Master Gate on Chat**: Messages in `/chatThreads/{threadId}/messages/{messageId}` require the parent `/chatThreads/{threadId}` document to exist and verify `senderId == request.auth.uid` and `senderId` is either `trainerId` or `clientId` on the parent thread.
5. **Path & Field Size Hardening**: All document IDs match `^[a-zA-Z0-9_\-]+$` (`<= 128` chars), `mealSlot` IDs match `^[a-z0-9_\-]+$` (`<= 40` chars), strings are length-bounded, arrays have explicit `.size()` caps, and `createdAt`/`updatedAt` timestamps match `request.time`.
6. **System Foods Read-Only Guard**: Signed-in users may read/query `/foods` documents where `ownerId == 'system'`, while writes/updates/deletes are strictly scoped to `ownerId == request.auth.uid`.

## 2. The "Dirty Dozen" Payloads (Expected: `PERMISSION_DENIED`)
1. **Unauthenticated read/write**: Reading `/users/u1` without `request.auth`.
2. **Unverified email write**: Creating a `/mealLogs/m1` doc with `email_verified: false`.
3. **Identity spoofing**: Creating `/mealLogs/m2` where `userId: "victimUid"` while signed in as `"attackerUid"`.
4. **Ghost/Shadow field injection**: Creating `/users/u1` with an undeclared field `{ isVerifiedAdmin: true }`.
5. **PII blanket read**: Reading `/users/victimUid/private/pii` while signed in as `"attackerUid"`.
6. **Privilege/role tamper via trainerLink**: Client trying to forge a `trainerLinks` document where `clientId != request.auth.uid && trainerId != request.auth.uid`.
7. **Unshared data scrape**: Trainer querying `mealLogs` of a client with `sharedWithTrainer == false`.
8. **Blanket list bypass**: Running an unconstrained `list` query on `/mealLogs` without scoping to `userId` or `trainerId`.
9. **Path ID poisoning**: Writing to `/foods/${"a".repeat(200)}` or with invalid characters `foo/bar`.
10. **Denial of Wallet oversized payload**: Writing a `/media/m1` doc with `dataUrl` exceeding `450,000` characters or unbounded `days` array in `/workoutPlans`.
11. **Chat spoofing**: Posting to `/chatThreads/t1_c1/messages/msg1` with `senderId` not equal to `request.auth.uid` or by a non-participant.
12. **Immutable field tampering**: Updating `createdAt` or `ownerId` on an existing `/recipes/r1` or `/trainerNotes/n1` document.
