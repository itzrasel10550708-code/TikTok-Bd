// Verification spec for TikTok BD Firestore security rules (see security_spec.md)
export const DIRTY_DOZEN_RULE_CASES = [
  '1. Unauthenticated create on /videos/{videoId} -> PERMISSION_DENIED',
  '2. Unverified email create on /videos/{videoId} -> PERMISSION_DENIED',
  '3. Identity spoofing (userId != auth.uid) -> PERMISSION_DENIED',
  '4. Shadow field injection (extra unknown key) -> PERMISSION_DENIED',
  '5. Non-owner reading /users/{otherUid}/private/info -> PERMISSION_DENIED',
  '6. Non-admin creating /admins/{uid} -> PERMISSION_DENIED',
  '7. Oversized ID (> 128 chars) -> PERMISSION_DENIED',
  '8. Counter forgery (likesCount > 0 on create) -> PERMISSION_DENIED',
  '9. Title > 100 chars on update -> PERMISSION_DENIED',
  '10. Foreign video edit/delete -> PERMISSION_DENIED',
  '11. Backdated client timestamp -> PERMISSION_DENIED',
  '12. Non-admin reopening resolved report -> PERMISSION_DENIED',
] as const;
