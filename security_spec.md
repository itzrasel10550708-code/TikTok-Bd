# TikTok BD Security Specification

## 1. Data Invariants
1. Public `/users/{userId}` documents never contain PII (`email`); emails live strictly in `/users/{userId}/private/info`, accessible only to the owner or an admin.
2. Users can only create, edit, or delete their own profiles, videos, comments, likes, follows, and watch history.
3. Video creation initializes all counters (`viewsCount`, `sharesCount`, `likesCount`, `commentsCount`) to `0` and requires `userId == request.auth.uid`.
4. Like writes under `/videos/{videoId}/likes/{userId}` are atomic with `likesCount` updates on the parent video via `existsAfter` / `getAfter` checks.
5. All timestamps (`createdAt`, `updatedAt`, `watchedAt`) are validated against `request.time`.
6. Once a report reaches a terminal status (`resolved` or `dismissed`), non-admin updates are blocked.
7. Admin privileges require membership in `/admins/{uid}` or the verified bootstrap admin email (`itzrasel10550708@gmail.com` with `email_verified == true`).

## 2. Adversarial "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated Write**: Creating `/videos/v1` with `request.auth == null`.
2. **Unverified Email Write**: Creating `/videos/v1` with `request.auth.token.email_verified == false`.
3. **Identity Spoofing**: Creating `/videos/v1` with `userId: "otherUserUid"`.
4. **Shadow Field Injection**: Updating `/users/{uid}` with an unlisted ghost key `isAdmin: true`.
5. **PII Leak Attempt**: Reading `/users/{otherUid}/private/info` as a non-owner non-admin user.
6. **Privilege Escalation**: Creating `/admins/{myUid}` as a regular user without bootstrap email or existing admin role.
7. **ID Poisoning**: Creating `/videos/${'a'.repeat(500)}` exceeding `isValidId` 128-char limit.
8. **Counter Forgery**: Creating `/videos/v1` with `likesCount: 999999`.
9. **Update-Gap Title Poisoning**: Updating `/videos/v1` with a `title` > 100 characters or non-string type.
10. **Foreign Video Edit/Delete**: Updating or deleting `/videos/{otherUsersVideoId}` as another user.
11. **Timestamp Forgery**: Creating a comment with a backdated client `createdAt` instead of `request.time`.
12. **Terminal Report Tampering**: Updating a `resolved` report back to `open` as a non-admin user.
