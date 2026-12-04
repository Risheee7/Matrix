# Firestore Security Rules Specification

## Data Invariants
1. All `/users/{userId}` and `/users/{userId}/private/info` documents belong exclusively to the authenticated Firebase user whose `request.auth.uid == userId`.
2. PII (`email`, `phoneNumber`) is strictly isolated under `/users/{userId}/private/info` and never stored on `/users/{userId}`.
3. Only verified Google (`email_verified == true`) or verified Phone (`sign_in_provider == 'phone'`) accounts can read/write their own documents.
4. `uid` and `createdAt` are immutable once created, and timestamps must match `request.time`.

## Dirty Dozen Adversarial Payloads (Expected: PERMISSION_DENIED)
1. Unauthenticated read of `/users/user123`
2. Cross-user read of `/users/otherUser/private/info`
3. Shadow field injection (`isAdmin: true`) on `/users/{uid}` create
4. Shadow field injection (`role: "admin"`) on `/users/{uid}` update
5. Spoofed `uid` mismatching `request.auth.uid` on `/users/{uid}` create
6. Client-forged `createdAt` timestamp not equal to `request.time`
7. Oversized `displayName` (> 80 chars) on `/users/{uid}`
8. Invalid `provider` enum value (`"anonymous"`)
9. Unverified email Google/OAuth token trying to write `/users/{uid}`
10. Blank collection `list` query on `/users`
11. Mutating immutable `uid` or `createdAt` on `/users/{uid}` update
12. Invalid path ID containing `.` or `/` exceeding 128 characters
