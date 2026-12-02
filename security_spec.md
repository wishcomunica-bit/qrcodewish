# Security Specification — QR CODE DINÂMICO

## 1. Data Invariants

1. **Ownership Isolation**: Every administrative collection (`users`, `qrCodes`, `logos`, `redirectHistory`, `scanEvents` reads, `qrScanCounters` reads, `activityLogs`) is strictly owned by `request.auth.uid` (`ownerId == request.auth.uid` or `userId == request.auth.uid`). No authenticated user can read, list, update, or delete another user's records.
2. **Immutable Permanent Slugs**: Once a QR Code is created with a random non-sequential `slug`, its `slug` can never be mutated on `qrCodes/{qrId}`, `publicRedirects/{slug}`, or `usedSlugs/{slug}`. `usedSlugs/{slug}` is append-only (no update or delete) so deleted/archived slugs are never recycled.
3. **Atomic Creation Sync**: Creating `qrCodes/{qrId}` requires both `publicRedirects/{slug}` and `usedSlugs/{slug}` to exist in the same atomic batch (`existsAfter`).
4. **Public Redirect Isolation**: Public visitors hitting `/q/{slug}` can ONLY `get` the exact `publicRedirects/{slug}` document (never `list` or enumerate slugs), and cannot access any administrative collections.
5. **Safe URL Protocol Enforcement**: Target URLs stored in `qrCodes` and `publicRedirects` must either be empty (`""`, representing "sem destino configurado") or strictly match `^https?://.+` — blocking `javascript:`, `data:`, and `file:` schemes at both application and Firestore rules layers.
6. **Terminal State Locking**: Once a QR Code reaches `status == 'archived'`, no further updates are permitted.
7. **Temporal Integrity**: All `createdAt`, `updatedAt`, `changedAt`, `scannedAt`, and `lastScannedAt` timestamps must strictly equal `request.time`.
8. **Verified Identity**: All authenticated administrative writes require `request.auth.token.email_verified == true`.

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)

1. **Identity Spoofing on QR Create**: User A creates `qrCodes/qr_1` with `ownerId: "user_B"`.
2. **Shadow Field Injection on User Profile**: User A updates `users/user_A` adding a ghost field `isAdmin: true`.
3. **Immutable Slug Tampering**: User A updates `qrCodes/qr_1` changing `slug` from `"a8F3kP92"` to `"hacked99"`.
4. **Dangerous Protocol Injection**: User A sets `targetUrl: "javascript:alert(1)"` on `qrCodes/qr_1` or `publicRedirects/a8F3kP92`.
5. **Public Enumeration Attack**: Unauthenticated caller attempts `list` on `publicRedirects` or `qrCodes`.
6. **Cross-Tenant PII Read**: Authenticated User B attempts `get` on `users/user_A`.
7. **Orphaned QR Creation (No Atomic Sync)**: User A creates `qrCodes/qr_orphan` without creating `publicRedirects/{slug}` and `usedSlugs/{slug}` in the same batch.
8. **Scan Counter Manipulation**: Public caller updates `qrScanCounters/a8F3kP92` setting `totalScans: 99999` instead of `+1`.
9. **Forged Scan Event for Non-Existent Slug**: Public caller creates `scanEvents/ev_fake` referencing a `slug` that does not exist in `publicRedirects` or with a mismatched `ownerId`.
10. **Terminal State Resurrection**: User A attempts to update a `qrCodes` document whose existing `status` is `'archived'`.
11. **Backdated Timestamp Tampering**: User A creates `redirectHistory/h1` with a client-forged timestamp instead of `request.time`.
12. **Unverified Email Write**: Caller with `email_verified: false` attempts to create a `logos` document or modify a `qrCodes` document.
