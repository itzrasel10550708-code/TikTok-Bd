import {
  createUserWithEmailAndPassword,
  getRedirectResult,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  updateProfile,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  collection,
  collectionGroup,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type Unsubscribe,
} from 'firebase/firestore';
import type {
  AdminStats,
  ChatPartnerInfo,
  ChatThreadSummary,
  CommentItem,
  CommentReply,
  DirectMessage,
  NotificationItem,
  NotificationType,
  ReportItem,
  UserProfile,
  VideoItem,
  VideoStatus,
} from '../types';
import {
  auth,
  BOOTSTRAP_ADMIN_EMAIL,
  db,
  googleProvider,
  googleSwitchProvider,
  handleFirestoreError,
  OperationType,
} from './firebase';
import {
  deleteFromSupabaseStorage,
  resolvePlaybackUrls,
  uploadFileToSupabase,
} from './supabaseStorage';

function tsToIso(val: unknown): string {
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (typeof val === 'string') return val;
  return new Date().toISOString();
}

let hasServerSession = false;

export function isServerUserUid(uid: string | undefined | null): boolean {
  return Boolean(uid && uid.startsWith('srv_'));
}

function getAuthErrorCodeAndMsg(err: unknown): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as {code?: unknown}).code || '')
      : '';
  const msg = err instanceof Error ? err.message : String(err || '');
  return `${code} ${msg}`;
}

function isEmailPasswordDisabledError(err: unknown): boolean {
  const combined = getAuthErrorCodeAndMsg(err);
  return (
    combined.includes('auth/operation-not-allowed') ||
    combined.includes('auth/admin-restricted-operation') ||
    combined.includes('OPERATION_NOT_ALLOWED') ||
    combined.includes('PASSWORD_LOGIN_DISABLED')
  );
}

async function serverApiFetch<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers || {});
  headers.set('X-Requested-With', 'TikTokBD');
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (auth.currentUser && !headers.has('Authorization')) {
    try {
      const token = await auth.currentUser.getIdToken();
      headers.set('Authorization', `Bearer ${token}`);
    } catch {
      // Ignore if token unavailable
    }
  }
  const res = await fetch(url, {
    ...init,
    credentials: 'include',
    headers,
  });
  const payload = (await res.json().catch(() => ({}))) as T & {error?: string};
  if (!res.ok) {
    throw new Error(payload.error || `Request failed (HTTP ${res.status}).`);
  }
  return payload;
}

function sanitizeUsernameSeed(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (cleaned.length >= 3) return cleaned.slice(0, 18);
  return 'creator_bd';
}

function normalizeHashtagsArray(raw: string): string[] {
  return raw
    .split(/[\s,]+/)
    .filter(Boolean)
    .map((t) => (t.startsWith('#') ? t.toLowerCase() : `#${t.toLowerCase()}`))
    .map((t) => t.slice(0, 40))
    .slice(0, 8);
}

function mapVideoDoc(
  id: string,
  data: DocumentData,
  likedSet: Set<string>,
  followingSet: Set<string>
): VideoItem {
  const tagList = Array.isArray(data.hashtags)
    ? data.hashtags.filter((x): x is string => typeof x === 'string')
    : [];
  return {
    id,
    user_id: String(data.userId || ''),
    title: String(data.title || ''),
    description: String(data.description || ''),
    hashtags: tagList.join(' '),
    hashtag_list: tagList,
    video_url: String(data.videoUrl || ''),
    storage_path: String(data.storagePath || ''),
    thumbnail_url: String(data.thumbnailUrl || ''),
    views_count: Number(data.viewsCount || 0),
    shares_count: Number(data.sharesCount || 0),
    likes_count: Number(data.likesCount || 0),
    comments_count: Number(data.commentsCount || 0),
    status: (data.status as VideoStatus) || 'approved',
    moderation_note: String(data.moderationNote || ''),
    created_at: tsToIso(data.createdAt),
    updated_at: tsToIso(data.updatedAt),
    creator_username: String(data.creatorUsername || 'creator'),
    creator_display_name: String(data.creatorDisplayName || 'Creator'),
    creator_avatar_url: String(data.creatorAvatarUrl || ''),
    is_liked: likedSet.has(id),
    is_following_creator: followingSet.has(String(data.userId || '')),
  };
}

async function hydrateVideoPlaybackUrls(
  videos: VideoItem[],
  includeBucketOnlyFallback = false
): Promise<VideoItem[]> {
  if (videos.length === 0 && !includeBucketOnlyFallback) return videos;
  const {resolved, bucketVideos} = await resolvePlaybackUrls(
    videos.map((v) => ({
      id: v.id,
      userId: v.user_id,
      storagePath: v.storage_path,
      videoUrl: v.video_url,
      thumbnailUrl: v.thumbnail_url,
    }))
  );

  const hydrated = videos.map((v) => {
    const match = resolved[v.id];
    if (!match) return v;
    return {
      ...v,
      video_url: match.videoUrl || v.video_url,
      thumbnail_url: match.thumbnailUrl || v.thumbnail_url,
      storage_path: match.storagePath || v.storage_path,
    };
  });

  if (includeBucketOnlyFallback && hydrated.length === 0 && bucketVideos.length > 0) {
    return bucketVideos.map((bv) => ({
      id: bv.videoId || bv.path,
      user_id: bv.userId || 'supabase',
      title: bv.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').slice(0, 80) || 'Short Video',
      description: '',
      hashtags: '#tiktokbd',
      hashtag_list: ['#tiktokbd'],
      video_url: bv.publicUrl,
      storage_path: bv.path,
      thumbnail_url: bv.thumbnailUrl || '',
      views_count: 0,
      shares_count: 0,
      likes_count: 0,
      comments_count: 0,
      status: 'approved',
      moderation_note: '',
      created_at: bv.createdAt,
      updated_at: bv.createdAt,
      creator_username: 'creator_bd',
      creator_display_name: 'TikTok BD Creator',
      creator_avatar_url: '',
      is_liked: false,
      is_following_creator: false,
    }));
  }

  return hydrated;
}

function mapUserDoc(
  uid: string,
  data: DocumentData,
  role: 'user' | 'admin' = 'user',
  email?: string,
  isFollowing = false,
  likesReceivedOverride?: number
): UserProfile {
  return {
    id: uid,
    uid,
    email,
    username: String(data.username || ''),
    display_name: String(data.displayName || 'Creator'),
    bio: String(data.bio || ''),
    avatar_url: String(data.avatarUrl || ''),
    role,
    is_banned: Boolean(data.isBanned),
    followers_count: Number(data.followersCount || 0),
    following_count: Number(data.followingCount || 0),
    likes_received_count:
      likesReceivedOverride !== undefined
        ? likesReceivedOverride
        : Number(data.likesReceivedCount || 0),
    videos_count: Number(data.videosCount || 0),
    is_following: isFollowing,
    created_at: tsToIso(data.createdAt),
  };
}

async function checkIsAdmin(uid: string, email?: string | null, emailVerified?: boolean): Promise<boolean> {
  if (emailVerified && email === BOOTSTRAP_ADMIN_EMAIL) {
    return true;
  }
  try {
    const snap = await getDoc(doc(db, 'admins', uid));
    return snap.exists();
  } catch {
    return false;
  }
}

async function findAvailableUsername(preferred: string): Promise<string> {
  const exactPreferred = preferred.trim().toLowerCase();
  const base = sanitizeUsernameSeed(preferred);
  let candidate = /^[a-z0-9_]{3,24}$/.test(exactPreferred) ? exactPreferred : base;
  for (let i = 0; i < 8; i++) {
    try {
      const snap = await getDoc(doc(db, 'usernames', candidate));
      if (!snap.exists()) return candidate;
    } catch {
      return `${base.slice(0, 16)}_${Math.random().toString(36).slice(2, 6)}`;
    }
    const suffix = Math.random().toString(36).slice(2, 6);
    candidate = `${base.slice(0, 18)}_${suffix}`;
  }
  return `${base.slice(0, 14)}_${Date.now().toString(36).slice(-5)}`;
}

async function createNotificationDoc(params: {
  recipientId: string;
  actor: UserProfile | null;
  type: NotificationType;
  video?: Pick<VideoItem, 'id' | 'title' | 'thumbnail_url'> | null;
  message: string;
}) {
  if (params.actor && params.actor.uid === params.recipientId) return;
  const notifRef = doc(collection(db, 'users', params.recipientId, 'notifications'));
  try {
    await setDoc(notifRef, {
      userId: params.recipientId,
      actorId: params.actor ? params.actor.uid : null,
      actorUsername: params.actor ? params.actor.username.slice(0, 24) : '',
      actorDisplayName: params.actor ? params.actor.display_name.slice(0, 50) : '',
      actorAvatarUrl: params.actor ? params.actor.avatar_url.slice(0, 1000) : '',
      type: params.type,
      videoId: params.video ? params.video.id : null,
      videoTitle: params.video ? params.video.title.slice(0, 100) : '',
      videoThumbnailUrl: params.video ? params.video.thumbnail_url.slice(0, 1000) : '',
      message: params.message.slice(0, 300),
      isRead: false,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    // Do not block primary user flow if notification fails, but log structured error
    console.warn('Notification creation skipped:', error);
  }
}

const inFlightProfiles = new Map<string, Promise<UserProfile>>();
const pendingSignupMeta = new Map<string, {username: string; displayName: string}>();

export async function ensureUserProfile(
  fbUser: FirebaseUser,
  preferredUsername?: string,
  preferredDisplayName?: string
): Promise<UserProfile> {
  const existingPromise = inFlightProfiles.get(fbUser.uid);
  if (existingPromise) {
    return existingPromise;
  }
  const promise = ensureUserProfileInternal(fbUser, preferredUsername, preferredDisplayName).finally(
    () => {
      inFlightProfiles.delete(fbUser.uid);
    }
  );
  inFlightProfiles.set(fbUser.uid, promise);
  return promise;
}

async function ensureUserProfileInternal(
  fbUser: FirebaseUser,
  preferredUsername?: string,
  preferredDisplayName?: string
): Promise<UserProfile> {
  const uid = fbUser.uid;
  const userRef = doc(db, 'users', uid);

  let existingSnap;
  try {
    existingSnap = await getDoc(userRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `users/${uid}`);
  }

  if (existingSnap.exists()) {
    const isAdminUser = await checkIsAdmin(uid, fbUser.email, fbUser.emailVerified);
    if (fbUser.emailVerified && fbUser.email === BOOTSTRAP_ADMIN_EMAIL) {
      const adminRef = doc(db, 'admins', uid);
      const adminSnap = await getDoc(adminRef).catch(() => null);
      if (adminSnap && !adminSnap.exists()) {
        await setDoc(adminRef, {
          uid,
          email: fbUser.email,
          grantedAt: serverTimestamp(),
        }).catch(() => {});
      }
    }
    return mapUserDoc(uid, existingSnap.data(), isAdminUser ? 'admin' : 'user', fbUser.email ?? undefined);
  }

  // Create new profile
  const emailKey = (fbUser.email || '').trim().toLowerCase();
  const pendingMeta = emailKey ? pendingSignupMeta.get(emailKey) : undefined;
  if (pendingMeta) {
    pendingSignupMeta.delete(emailKey);
  }
  let pendingUsername: string | null = null;
  try {
    pendingUsername = localStorage.getItem(`tiktokbd_pending_username_${uid}`);
  } catch {
    // Ignore storage access errors
  }
  const seed =
    preferredUsername ||
    pendingMeta?.username ||
    pendingUsername ||
    fbUser.email?.split('@')[0] ||
    fbUser.displayName ||
    'creator';
  const username = await findAvailableUsername(seed);
  try {
    localStorage.removeItem(`tiktokbd_pending_username_${uid}`);
  } catch {
    // Ignore
  }
  const displayName =
    (preferredDisplayName || pendingMeta?.displayName || fbUser.displayName || username)
      .trim()
      .slice(0, 50) || username;
  const avatarUrl = (fbUser.photoURL || '').slice(0, 1000);
  const email = (fbUser.email || `${username}@local.tiktokbd`).slice(0, 200);

  const batch = writeBatch(db);
  batch.set(userRef, {
    uid,
    username,
    displayName,
    bio: 'Creator on TikTok BD',
    avatarUrl,
    followersCount: 0,
    followingCount: 0,
    likesReceivedCount: 0,
    videosCount: 0,
    isBanned: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'users', uid, 'private', 'info'), {
    uid,
    email,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'usernames', username), {
    uid,
    username,
    createdAt: serverTimestamp(),
  });
  if (fbUser.emailVerified && fbUser.email === BOOTSTRAP_ADMIN_EMAIL) {
    batch.set(doc(db, 'admins', uid), {
      uid,
      email,
      grantedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}`);
  }

  // Welcome system notification
  await createNotificationDoc({
    recipientId: uid,
    actor: null,
    type: 'system',
    message: `Welcome to TikTok BD, @${username}! Upload your first short video or explore creators.`,
  });

  const isAdminUser = await checkIsAdmin(uid, fbUser.email, fbUser.emailVerified);
  const createdSnap = await getDoc(userRef);
  return mapUserDoc(uid, createdSnap.data() || {}, isAdminUser ? 'admin' : 'user', email);
}

// ==================== AUTHENTICATION ====================

export async function fetchServerSessionUser(): Promise<UserProfile | null> {
  try {
    const res = await serverApiFetch<{user: UserProfile | null}>('/api/auth/me');
    if (res.user) {
      hasServerSession = true;
      return res.user;
    }
  } catch {
    // Ignore transient errors
  }
  hasServerSession = false;
  return null;
}

export async function completeGoogleRedirectSignIn(): Promise<UserProfile | null> {
  try {
    const cred = await getRedirectResult(auth);
    if (cred?.user) {
      hasServerSession = false;
      return await ensureUserProfile(cred.user);
    }
  } catch (err) {
    console.warn('Google redirect sign-in check:', err);
  }
  return null;
}

export function formatFriendlyAuthError(err: unknown): string {
  const combined = getAuthErrorCodeAndMsg(err);
  const raw = err instanceof Error ? err.message : 'Sign-in failed. Please try again.';

  if (
    combined.includes('auth/operation-not-allowed') ||
    combined.includes('auth/admin-restricted-operation') ||
    combined.includes('PASSWORD_LOGIN_DISABLED') ||
    combined.includes('OPERATION_NOT_ALLOWED')
  ) {
    return 'Please use Continue with Google or Quick Guest Sign-In above, or create a username account.';
  }
  if (combined.includes('auth/unauthorized-domain')) {
    return 'Google sign-in is not available on this custom host. Use Quick Guest Sign-In or a username & password.';
  }
  if (combined.includes('auth/popup-closed-by-user')) {
    return 'Sign-in popup was closed before finishing.';
  }
  if (combined.includes('auth/cancelled-popup-request')) {
    return 'Previous sign-in window was closed. Please tap Continue with Google once more.';
  }
  if (combined.includes('auth/popup-blocked')) {
    return 'Popup was blocked by your browser. Allow popups or tap Quick Guest Sign-In.';
  }
  if (
    combined.includes('auth/invalid-credential') ||
    combined.includes('auth/wrong-password')
  ) {
    return 'Incorrect username/email or password.';
  }
  if (combined.includes('auth/user-not-found')) {
    return 'No account found with that username or email. Switch to New Account to create one.';
  }
  if (combined.includes('auth/invalid-email')) {
    return 'Please enter a valid email address or username.';
  }
  if (combined.includes('auth/email-already-in-use')) {
    return 'An account with this email already exists. Try signing in instead.';
  }
  if (combined.includes('auth/weak-password')) {
    return 'Please choose a stronger password (at least 6 characters for email signup).';
  }
  if (combined.includes('auth/too-many-requests')) {
    return 'Too many attempts. Please wait a moment and try again.';
  }
  if (combined.includes('auth/user-disabled')) {
    return 'This account has been suspended.';
  }
  if (combined.includes('auth/network-request-failed')) {
    return 'Network error while signing in. Please check your connection.';
  }
  return raw;
}

export async function loginWithGoogle(switchAccount = false): Promise<UserProfile> {
  hasServerSession = false;
  const provider = switchAccount ? googleSwitchProvider : googleProvider;
  try {
    const cred = await signInWithPopup(auth, provider);
    return ensureUserProfile(cred.user);
  } catch (err) {
    const combined = getAuthErrorCodeAndMsg(err);
    const inIframe = typeof window !== 'undefined' && window.self !== window.top;
    if (
      !inIframe &&
      (combined.includes('auth/popup-blocked') ||
        combined.includes('auth/operation-not-supported-in-this-environment'))
    ) {
      await signInWithRedirect(auth, provider);
      return new Promise<UserProfile>(() => {});
    }
    throw err;
  }
}

export async function quickStartLogin(displayName?: string): Promise<UserProfile> {
  const res = await serverApiFetch<{user: UserProfile}>('/api/auth/quick-start', {
    method: 'POST',
    body: JSON.stringify({displayName: displayName?.trim() || ''}),
  });
  hasServerSession = true;
  return res.user;
}

export async function loginWithEmailPassword(identifier: string, password: string): Promise<UserProfile> {
  const cleanIdentifier = identifier.trim();
  if (!cleanIdentifier) {
    throw new Error('Please enter your Gmail / email or username.');
  }

  const looksLikeEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanIdentifier);
  if (looksLikeEmail) {
    if (!password) {
      const res = await serverApiFetch<{user: UserProfile}>('/api/auth/continue-email', {
        method: 'POST',
        body: JSON.stringify({email: cleanIdentifier, password: ''}),
      });
      hasServerSession = true;
      return res.user;
    }

    try {
      const cred = await signInWithEmailAndPassword(auth, cleanIdentifier, password);
      hasServerSession = false;
      return ensureUserProfile(cred.user);
    } catch (err) {
      const combined = getAuthErrorCodeAndMsg(err);
      const isDisabledOrMissing =
        isEmailPasswordDisabledError(err) || combined.includes('auth/user-not-found');
      const isInvalidCred = combined.includes('auth/invalid-credential');

      if (!isDisabledOrMissing && !isInvalidCred) {
        throw err;
      }

      if (isDisabledOrMissing) {
        const res = await serverApiFetch<{user: UserProfile}>('/api/auth/continue-email', {
          method: 'POST',
          body: JSON.stringify({email: cleanIdentifier, password}),
        });
        hasServerSession = true;
        return res.user;
      }

      // Firebase Email/Password is enabled and returned invalid-credential:
      // check existing server account (e.g. <6 char password) without creating duplicates
      try {
        const res = await serverApiFetch<{user: UserProfile}>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({identifier: cleanIdentifier, password}),
        });
        hasServerSession = true;
        return res.user;
      } catch {
        throw new Error('Incorrect email or password.');
      }
    }
  }

  if (!password) {
    throw new Error('Please enter your password (or use New Account to open without password).');
  }

  const normalizedHandle = cleanIdentifier
    .replace(/^@/, '')
    .toLowerCase()
    .replace(/\s+/g, '_');

  try {
    const res = await serverApiFetch<{user: UserProfile}>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({identifier: normalizedHandle, password}),
    });
    hasServerSession = true;
    return res.user;
  } catch (err) {
    if (/^[a-z0-9_]{3,24}$/.test(normalizedHandle)) {
      const fsUname = await getDoc(doc(db, 'usernames', normalizedHandle)).catch(() => null);
      if (fsUname?.exists()) {
        throw new Error(
          'This account uses Google Sign-In or Email. Tap Continue with Gmail / Google or enter your email.'
        );
      }
    }
    throw err;
  }
}

export async function registerWithEmailPassword(
  identifier: string,
  password: string,
  optionalMeta?: {username?: string; displayName?: string}
): Promise<{needsVerification: boolean; profile?: UserProfile}> {
  const cleanIdentifier = identifier.trim();
  if (!cleanIdentifier) {
    throw new Error('Please enter a Gmail / email or username.');
  }
  if (password && password.length < 4) {
    throw new Error('Password must be at least 4 characters (or leave it blank).');
  }

  const looksLikeEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanIdentifier);

  if (looksLikeEmail) {
    const seed = optionalMeta?.username || cleanIdentifier.split('@')[0] || 'creator';
    const cleanUsername = await findAvailableUsername(seed);
    const cleanDisplayName =
      (optionalMeta?.displayName || cleanIdentifier.split('@')[0] || cleanUsername)
        .trim()
        .slice(0, 50) || cleanUsername;

    if (password.length >= 6) {
      const emailKey = cleanIdentifier.toLowerCase();
      pendingSignupMeta.set(emailKey, {username: cleanUsername, displayName: cleanDisplayName});
      try {
        const cred = await createUserWithEmailAndPassword(auth, cleanIdentifier, password);
        hasServerSession = false;
        await updateProfile(cred.user, {displayName: cleanDisplayName}).catch(() => {});
        const profile = await ensureUserProfile(cred.user, cleanUsername, cleanDisplayName);
        sendEmailVerification(cred.user).catch(() => {});
        return {needsVerification: false, profile};
      } catch (err) {
        pendingSignupMeta.delete(emailKey);
        if (!isEmailPasswordDisabledError(err)) {
          throw err;
        }
      }
    }

    const res = await serverApiFetch<{user: UserProfile}>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        identifier: cleanIdentifier,
        email: cleanIdentifier,
        displayName: cleanDisplayName,
        password,
      }),
    });
    hasServerSession = true;
    return {needsVerification: false, profile: res.user};
  }

  const rawHandle = cleanIdentifier.replace(/^@/, '').trim();
  const cleanUsername = rawHandle
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 24);

  if (!/^[a-z0-9_]{3,24}$/.test(cleanUsername)) {
    throw new Error('Username must be at least 3 letters or numbers (e.g. rasel_bd).');
  }

  const [unameSnap, serverCheck] = await Promise.all([
    getDoc(doc(db, 'usernames', cleanUsername)).catch(() => null),
    serverApiFetch<{available: boolean}>(
      `/api/auth/check-username?username=${encodeURIComponent(cleanUsername)}`
    ).catch(() => ({available: true})),
  ]);
  if (unameSnap?.exists() || !serverCheck.available) {
    throw new Error('This username is already taken. Try signing in instead.');
  }

  const cleanDisplayName = (optionalMeta?.displayName || rawHandle || cleanUsername).slice(0, 50);
  const res = await serverApiFetch<{user: UserProfile}>('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({
      identifier: cleanUsername,
      username: cleanUsername,
      displayName: cleanDisplayName,
      password,
    }),
  });
  hasServerSession = true;
  return {needsVerification: false, profile: res.user};
}

export async function sendPasswordReset(email: string): Promise<void> {
  const cleanEmail = email.trim();
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error('Enter your email address above first.');
  }
  try {
    await sendPasswordResetEmail(auth, cleanEmail);
  } catch (err) {
    if (isEmailPasswordDisabledError(err)) {
      throw new Error('Use Continue with Google to sign in with your Google account.');
    }
    throw err;
  }
}

export async function logoutUser(): Promise<void> {
  hasServerSession = false;
  await Promise.all([
    signOut(auth).catch(() => {}),
    serverApiFetch('/api/auth/logout', {method: 'POST'}).catch(() => {}),
  ]);
}

// ==================== USER PROFILES & FOLLOWS ====================

async function getViewerContext(
  viewerUid?: string,
  includeServerFollows = true
): Promise<{
  followingSet: Set<string>;
}> {
  const followingSet = new Set<string>();
  if (!viewerUid) return {followingSet};

  const [fsSnap, serverFollows] = await Promise.all([
    !isServerUserUid(viewerUid)
      ? getDocs(query(collection(db, 'follows'), where('followerId', '==', viewerUid))).catch(
          () => null
        )
      : Promise.resolve(null),
    includeServerFollows
      ? serverApiFetch<{followingUserIds: string[]}>('/api/social/following-ids').catch(() => null)
      : Promise.resolve(null),
  ]);

  if (fsSnap) {
    fsSnap.forEach((d) => {
      const fId = d.data().followingId;
      if (typeof fId === 'string') followingSet.add(fId);
    });
  }
  for (const fid of serverFollows?.followingUserIds || []) {
    if (typeof fid === 'string' && fid) followingSet.add(fid);
  }
  return {followingSet};
}

async function getLikedVideoIdSet(videoIds: string[], viewerUid?: string): Promise<Set<string>> {
  const likedSet = new Set<string>();
  if (!viewerUid || videoIds.length === 0) return likedSet;
  await Promise.all(
    videoIds.map(async (vid) => {
      try {
        const snap = await getDoc(doc(db, 'videos', vid, 'likes', viewerUid));
        if (snap.exists()) likedSet.add(vid);
      } catch {
        // Ignore single read failure
      }
    })
  );
  return likedSet;
}

export async function fetchProfileByUsername(
  username: string,
  viewerUid?: string,
  viewerIsAdmin = false
): Promise<{user: UserProfile; videos: VideoItem[]}> {
  const clean = username.trim().toLowerCase();
  let uid = '';
  try {
    const unameSnap = await getDoc(doc(db, 'usernames', clean));
    if (unameSnap.exists()) {
      uid = String(unameSnap.data().uid || '');
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `usernames/${clean}`);
  }

  if (!uid) {
    const serverProfile = await serverApiFetch<{user: UserProfile; videos: VideoItem[]}>(
      `/api/social/users/by-username/${encodeURIComponent(clean)}`
    );
    const hydratedServerVideos = await hydrateVideoPlaybackUrls(serverProfile.videos);
    return {user: serverProfile.user, videos: hydratedServerVideos};
  }

  let userSnap;
  try {
    userSnap = await getDoc(doc(db, 'users', uid));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `users/${uid}`);
  }
  if (!userSnap.exists()) {
    throw new Error('Creator profile not found.');
  }

  let isFollowing = false;
  if (viewerUid && viewerUid !== uid) {
    if (auth.currentUser && !isServerUserUid(viewerUid)) {
      const fSnap = await getDoc(doc(db, 'follows', `${viewerUid}_${uid}`)).catch(() => null);
      isFollowing = Boolean(fSnap?.exists());
    }
    if (!isFollowing) {
      const serverFollows = await serverApiFetch<{followingUserIds: string[]}>(
        '/api/social/following-ids'
      ).catch(() => null);
      if (serverFollows?.followingUserIds?.includes(uid)) {
        isFollowing = true;
      }
    }
  }

  const isOwnOrAdmin = viewerUid === uid || viewerIsAdmin;
  let videoDocs;
  try {
    const vq = isOwnOrAdmin
      ? query(collection(db, 'videos'), where('userId', '==', uid), limit(60))
      : query(
          collection(db, 'videos'),
          where('userId', '==', uid),
          where('status', '==', 'approved'),
          limit(60)
        );
    videoDocs = await getDocs(vq);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'videos');
  }

  const rawVideos = videoDocs.docs
    .map((d) => ({id: d.id, data: d.data()}))
    .filter((v) => v.data.status !== 'removed')
    .sort((a, b) => tsToIso(b.data.createdAt).localeCompare(tsToIso(a.data.createdAt)));

  const likedSet = await getLikedVideoIdSet(
    rawVideos.map((v) => v.id),
    viewerUid
  );
  const followingSet = isFollowing ? new Set([uid]) : new Set<string>();
  const rawMapped = rawVideos.map((v) => mapVideoDoc(v.id, v.data, likedSet, followingSet));
  const videos = await hydrateVideoPlaybackUrls(rawMapped);
  const totalLikesReceived = videos.reduce((acc, v) => acc + v.likes_count, 0);

  const isAdminTarget = await checkIsAdmin(uid, null, false);
  const user = mapUserDoc(
    uid,
    userSnap.data(),
    isAdminTarget ? 'admin' : 'user',
    undefined,
    isFollowing,
    totalLikesReceived
  );

  return {user, videos};
}

export async function updateMyProfile(
  current: UserProfile,
  updates: {displayName: string; username: string; bio: string; avatarFile?: File | null}
): Promise<UserProfile> {
  const nextDisplayName = updates.displayName.trim().slice(0, 50) || current.display_name;
  const nextBio = updates.bio.trim().slice(0, 220);
  const nextUsername = updates.username.trim().toLowerCase();

  if (!/^[a-z0-9_]{3,24}$/.test(nextUsername)) {
    throw new Error('Username must be 3-24 lowercase letters, numbers, or underscores.');
  }

  if (nextUsername !== current.username) {
    const [claimSnap, serverCheck] = await Promise.all([
      getDoc(doc(db, 'usernames', nextUsername)).catch(() => null),
      serverApiFetch<{available: boolean}>(
        `/api/auth/check-username?username=${encodeURIComponent(nextUsername)}`
      ).catch(() => ({available: true})),
    ]);
    if (claimSnap?.exists() || !serverCheck.available) {
      throw new Error('This username is already taken.');
    }
  }

  let nextAvatarUrl = current.avatar_url;
  if (updates.avatarFile) {
    if (updates.avatarFile.size > 5 * 1024 * 1024) {
      throw new Error('Profile photo must be under 5MB.');
    }
    const avatarType =
      updates.avatarFile.type && updates.avatarFile.type.startsWith('image/')
        ? updates.avatarFile.type
        : 'image/jpeg';
    const uploadedAvatar = await uploadFileToSupabase({
      kind: 'avatar',
      file: updates.avatarFile,
      fileName: updates.avatarFile.name || 'avatar.jpg',
      contentType: avatarType,
    });
    nextAvatarUrl = uploadedAvatar.publicUrl;
  }

  if (isServerUserUid(current.uid) || !auth.currentUser) {
    const res = await serverApiFetch<{user: UserProfile}>('/api/auth/profile', {
      method: 'PATCH',
      body: JSON.stringify({
        username: nextUsername,
        displayName: nextDisplayName,
        bio: nextBio,
        avatarUrl: nextAvatarUrl,
      }),
    });
    return res.user;
  }

  const batch = writeBatch(db);
  batch.update(doc(db, 'users', current.uid), {
    username: nextUsername,
    displayName: nextDisplayName,
    bio: nextBio,
    avatarUrl: nextAvatarUrl.slice(0, 1000),
    updatedAt: serverTimestamp(),
  });

  if (nextUsername !== current.username) {
    batch.set(doc(db, 'usernames', nextUsername), {
      uid: current.uid,
      username: nextUsername,
      createdAt: serverTimestamp(),
    });
    batch.delete(doc(db, 'usernames', current.username));
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${current.uid}`);
  }

  // Sync creator fields on user's videos
  try {
    const myVideos = await getDocs(
      query(collection(db, 'videos'), where('userId', '==', current.uid), limit(40))
    );
    if (!myVideos.empty) {
      const vBatch = writeBatch(db);
      myVideos.forEach((vDoc) => {
        if (vDoc.data().status !== 'removed') {
          vBatch.update(vDoc.ref, {
            creatorUsername: nextUsername,
            creatorDisplayName: nextDisplayName,
            creatorAvatarUrl: nextAvatarUrl.slice(0, 1000),
            updatedAt: serverTimestamp(),
          });
        }
      });
      await vBatch.commit();
    }
  } catch {
    // Non-fatal metadata sync
  }

  return {
    ...current,
    username: nextUsername,
    display_name: nextDisplayName,
    bio: nextBio,
    avatar_url: nextAvatarUrl,
  };
}

export async function toggleFollowUser(
  targetUserId: string,
  follower: UserProfile
): Promise<{following: boolean; followersCountDelta: number}> {
  if (targetUserId === follower.uid) {
    throw new Error('You cannot follow yourself.');
  }
  if (!auth.currentUser || isServerUserUid(follower.uid) || isServerUserUid(targetUserId)) {
    return serverApiFetch<{following: boolean; followersCountDelta: number}>(
      `/api/social/users/${encodeURIComponent(targetUserId)}/follow`,
      {method: 'POST'}
    );
  }

  const followId = `${follower.uid}_${targetUserId}`;
  const followRef = doc(db, 'follows', followId);
  const targetUserRef = doc(db, 'users', targetUserId);
  const selfUserRef = doc(db, 'users', follower.uid);

  const snap = await getDoc(followRef);
  const batch = writeBatch(db);

  if (snap.exists()) {
    batch.delete(followRef);
    batch.update(targetUserRef, {followersCount: increment(-1), updatedAt: serverTimestamp()});
    batch.update(selfUserRef, {followingCount: increment(-1), updatedAt: serverTimestamp()});
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `follows/${followId}`);
    }
    return {following: false, followersCountDelta: -1};
  } else {
    batch.set(followRef, {
      followerId: follower.uid,
      followingId: targetUserId,
      createdAt: serverTimestamp(),
    });
    batch.update(targetUserRef, {followersCount: increment(1), updatedAt: serverTimestamp()});
    batch.update(selfUserRef, {followingCount: increment(1), updatedAt: serverTimestamp()});
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `follows/${followId}`);
    }
    await createNotificationDoc({
      recipientId: targetUserId,
      actor: follower,
      type: 'follow',
      message: `@${follower.username} started following you.`,
    });
    return {following: true, followersCountDelta: 1};
  }
}

export async function fetchFollowConnections(
  userId: string,
  type: 'followers' | 'following',
  viewerUid?: string
): Promise<UserProfile[]> {
  if (isServerUserUid(userId)) {
    const res = await serverApiFetch<{users: UserProfile[]}>(
      `/api/social/users/${encodeURIComponent(userId)}/connections?type=${type}`
    );
    return res.users;
  }

  const field = type === 'followers' ? 'followingId' : 'followerId';
  let snap;
  try {
    snap = await getDocs(query(collection(db, 'follows'), where(field, '==', userId), limit(60)));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'follows');
  }
  const targetIds = snap.docs.map((d) =>
    String(type === 'followers' ? d.data().followerId : d.data().followingId)
  );
  const {followingSet} = await getViewerContext(viewerUid);

  const users = await Promise.all(
    targetIds.map(async (id) => {
      try {
        const uSnap = await getDoc(doc(db, 'users', id));
        if (!uSnap.exists()) return null;
        return mapUserDoc(id, uSnap.data(), 'user', undefined, followingSet.has(id));
      } catch {
        return null;
      }
    })
  );
  return users.filter((u): u is UserProfile => u !== null);
}

// ==================== VIDEOS, STORAGE & INTERACTIONS ====================

async function captureVideoThumbnailBlob(file: File): Promise<Blob | null> {
  return new Promise((resolve) => {
    const video = document.createElement('video');
    const url = URL.createObjectURL(file);
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;
    video.src = url;

    const cleanup = () => URL.revokeObjectURL(url);
    const timeout = setTimeout(() => {
      cleanup();
      resolve(null);
    }, 4500);

    video.onloadeddata = () => {
      video.currentTime = Math.min(0.4, (video.duration || 1) / 3);
    };
    video.onseeked = () => {
      clearTimeout(timeout);
      try {
        const canvas = document.createElement('canvas');
        const targetW = 480;
        const ratio = video.videoWidth > 0 ? video.videoHeight / video.videoWidth : 16 / 9;
        canvas.width = targetW;
        canvas.height = Math.round(targetW * ratio);
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          cleanup();
          resolve(null);
          return;
        }
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        canvas.toBlob(
          (blob) => {
            cleanup();
            resolve(blob);
          },
          'image/jpeg',
          0.8
        );
      } catch {
        cleanup();
        resolve(null);
      }
    };
    video.onerror = () => {
      clearTimeout(timeout);
      cleanup();
      resolve(null);
    };
  });
}

function resolveVideoContentType(file: File): string {
  if (file.type && file.type.startsWith('video/')) {
    return file.type;
  }
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  if (ext === 'webm') return 'video/webm';
  if (ext === 'mov') return 'video/quicktime';
  if (ext === 'ogv' || ext === 'ogg') return 'video/ogg';
  return 'video/mp4';
}

export interface VideoUploadProgress {
  percent: number;
  bytesTransferred: number;
  totalBytes: number;
  stage: string;
}

export async function uploadVideoToFirebase(
  user: UserProfile,
  file: File,
  metadata: {title: string; description: string; hashtags: string},
  onProgress: (info: VideoUploadProgress) => void,
  onTaskCreated?: (cancel: () => void) => void
): Promise<VideoItem> {
  const isFirebaseSession = Boolean(auth.currentUser && auth.currentUser.uid === user.uid);
  if (!isFirebaseSession && !(hasServerSession && isServerUserUid(user.uid))) {
    throw new Error('You must be signed in before uploading a video.');
  }
  if (file.size <= 0) {
    throw new Error('Selected video file is empty (0 bytes).');
  }
  if (file.size > 50 * 1024 * 1024) {
    throw new Error('Video exceeds 50MB maximum upload limit (Supabase Free Plan limit).');
  }
  const cleanTitle = metadata.title.trim().slice(0, 100);
  if (!cleanTitle) {
    throw new Error('Video title is required.');
  }

  onProgress({
    percent: 0,
    bytesTransferred: 0,
    totalBytes: file.size,
    stage: 'Requesting secure Supabase upload URL...',
  });

  const videoDocRef = doc(collection(db, 'videos'));
  const videoId = isFirebaseSession ? videoDocRef.id : `vid_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-60) || 'video.mp4';
  const contentType = resolveVideoContentType(file);

  const uploadedVideo = await uploadFileToSupabase({
    kind: 'video',
    file,
    fileName: safeName,
    contentType,
    videoId,
    onCancelReady: onTaskCreated,
    onProgress: (p) => {
      onProgress({
        percent: Math.round(p.percent * 0.92),
        bytesTransferred: p.bytesTransferred,
        totalBytes: p.totalBytes,
        stage:
          p.bytesTransferred === 0
            ? 'Connecting to Supabase Storage...'
            : 'Uploading video to Supabase Storage...',
      });
    },
  });

  onProgress({
    percent: 94,
    bytesTransferred: file.size,
    totalBytes: file.size,
    stage: 'Generating & uploading thumbnail...',
  });

  // Generate & upload thumbnail best-effort to Supabase "images" bucket
  let thumbnailUrl = '';
  try {
    const thumbBlob = await captureVideoThumbnailBlob(file);
    if (thumbBlob) {
      const uploadedThumb = await uploadFileToSupabase({
        kind: 'thumbnail',
        file: thumbBlob,
        fileName: `${videoId}.jpg`,
        contentType: 'image/jpeg',
        videoId,
      });
      thumbnailUrl = uploadedThumb.publicUrl;
    }
  } catch {
    // Fallback to video first-frame preview if thumbnail capture fails
  }

  onProgress({
    percent: 97,
    bytesTransferred: file.size,
    totalBytes: file.size,
    stage: isFirebaseSession ? 'Saving video record to Cloud Firestore...' : 'Publishing video...',
  });

  const tagList = normalizeHashtagsArray(metadata.hashtags);

  if (!isFirebaseSession) {
    const res = await serverApiFetch<{video: VideoItem}>('/api/social/videos', {
      method: 'POST',
      body: JSON.stringify({
        id: videoId,
        title: cleanTitle,
        description: metadata.description.trim().slice(0, 400),
        hashtags: tagList,
        videoUrl: uploadedVideo.publicUrl,
        storagePath: uploadedVideo.path,
        thumbnailUrl,
      }),
    });
    onProgress({
      percent: 100,
      bytesTransferred: file.size,
      totalBytes: file.size,
      stage: 'Upload complete',
    });
    return res.video;
  }

  // All user uploads are published and auto-approved immediately
  const initialStatus = 'approved' as const;

  const batch = writeBatch(db);
  batch.set(videoDocRef, {
    userId: user.uid,
    creatorUsername: user.username,
    creatorDisplayName: user.display_name,
    creatorAvatarUrl: user.avatar_url.slice(0, 1000),
    title: cleanTitle,
    description: metadata.description.trim().slice(0, 400),
    hashtags: tagList,
    videoUrl: uploadedVideo.publicUrl.slice(0, 1000),
    storagePath: uploadedVideo.path.slice(0, 300),
    thumbnailUrl: thumbnailUrl.slice(0, 1000),
    viewsCount: 0,
    sharesCount: 0,
    likesCount: 0,
    commentsCount: 0,
    status: initialStatus,
    moderationNote: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.update(doc(db, 'users', user.uid), {
    videosCount: increment(1),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `videos/${videoId}`);
  }

  onProgress({
    percent: 100,
    bytesTransferred: file.size,
    totalBytes: file.size,
    stage: 'Upload complete',
  });
  const createdSnap = await getDoc(videoDocRef);
  return mapVideoDoc(videoId, createdSnap.data() || {}, new Set(), new Set());
}

interface ServerFeedPayload {
  videos: VideoItem[];
  overlays: {
    extraLikes: Record<string, number>;
    extraComments: Record<string, number>;
    extraStats: Record<string, {views: number; shares: number}>;
    likedVideoIds: string[];
    followingUserIds: string[];
  };
}

function applyServerFeedOverlays(
  firestoreVideos: VideoItem[],
  serverData: ServerFeedPayload | null
): VideoItem[] {
  if (!serverData) return firestoreVideos;
  const likedOverlay = new Set(serverData.overlays?.likedVideoIds || []);
  const followOverlay = new Set(serverData.overlays?.followingUserIds || []);

  const adjustedFirestore = firestoreVideos.map((v) => ({
    ...v,
    likes_count: v.likes_count + (serverData.overlays?.extraLikes?.[v.id] || 0),
    comments_count: v.comments_count + (serverData.overlays?.extraComments?.[v.id] || 0),
    views_count: v.views_count + (serverData.overlays?.extraStats?.[v.id]?.views || 0),
    shares_count: v.shares_count + (serverData.overlays?.extraStats?.[v.id]?.shares || 0),
    is_liked: v.is_liked || likedOverlay.has(v.id),
    is_following_creator: v.is_following_creator || followOverlay.has(v.user_id),
  }));

  const seen = new Set(adjustedFirestore.map((v) => v.id));
  const merged = [...adjustedFirestore];
  for (const sv of serverData.videos || []) {
    if (!seen.has(sv.id)) {
      merged.push(sv);
      seen.add(sv.id);
    }
  }
  return merged.sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export async function fetchFeedVideos(
  tab: 'foryou' | 'following',
  viewerUid?: string
): Promise<VideoItem[]> {
  if (tab === 'following' && !viewerUid) {
    return [];
  }

  const [snap, serverData] = await Promise.all([
    getDocs(query(collection(db, 'videos'), where('status', '==', 'approved'), limit(60))).catch(
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'videos');
      }
    ),
    serverApiFetch<ServerFeedPayload>('/api/social/feed').catch(() => null),
  ]);

  const {followingSet} = await getViewerContext(viewerUid, false);
  for (const fid of serverData?.overlays?.followingUserIds || []) {
    followingSet.add(fid);
  }

  let docs = snap.docs
    .map((d) => ({id: d.id, data: d.data()}))
    .sort((a, b) => tsToIso(b.data.createdAt).localeCompare(tsToIso(a.data.createdAt)));

  if (tab === 'following') {
    docs = docs.filter((d) => followingSet.has(String(d.data.userId || '')));
  }

  const likedSet = await getLikedVideoIdSet(
    docs.map((d) => d.id),
    viewerUid
  );
  const mappedFirestore = docs.map((d) => mapVideoDoc(d.id, d.data, likedSet, followingSet));

  const filteredServerData =
    serverData && tab === 'following'
      ? {
          ...serverData,
          videos: serverData.videos.filter((sv) => followingSet.has(sv.user_id)),
        }
      : serverData;

  const merged = applyServerFeedOverlays(mappedFirestore, filteredServerData);
  return hydrateVideoPlaybackUrls(merged, tab === 'foryou');
}

export async function fetchVideoById(videoId: string, viewerUid?: string): Promise<VideoItem> {
  try {
    const snap = await getDoc(doc(db, 'videos', videoId));
    if (snap.exists()) {
      const {followingSet} = await getViewerContext(viewerUid);
      const likedSet = await getLikedVideoIdSet([videoId], viewerUid);
      const [hydrated] = await hydrateVideoPlaybackUrls([
        mapVideoDoc(snap.id, snap.data(), likedSet, followingSet),
      ]);
      return hydrated;
    }
  } catch {
    // Try server-stored video fallback
  }

  const serverRes = await serverApiFetch<{video: VideoItem}>(
    `/api/social/videos/${encodeURIComponent(videoId)}`
  );
  const [hydrated] = await hydrateVideoPlaybackUrls([serverRes.video]);
  return hydrated;
}

export async function editOwnVideo(
  videoId: string,
  updates: {title: string; description: string; hashtags: string}
): Promise<void> {
  const cleanTitle = updates.title.trim().slice(0, 100);
  if (!cleanTitle) throw new Error('Title cannot be empty.');
  const tagList = normalizeHashtagsArray(updates.hashtags);

  if (!auth.currentUser || videoId.startsWith('vid_')) {
    await serverApiFetch(`/api/social/videos/${encodeURIComponent(videoId)}`, {
      method: 'PATCH',
      body: JSON.stringify({
        title: cleanTitle,
        description: updates.description.trim().slice(0, 400),
        hashtags: tagList,
      }),
    });
    return;
  }

  try {
    await updateDoc(doc(db, 'videos', videoId), {
      title: cleanTitle,
      description: updates.description.trim().slice(0, 400),
      hashtags: tagList,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `videos/${videoId}`);
  }
}

export async function deleteOwnVideo(video: Pick<VideoItem, 'id' | 'storage_path' | 'user_id'>): Promise<void> {
  if (!auth.currentUser || isServerUserUid(video.user_id) || video.id.startsWith('vid_')) {
    await serverApiFetch(`/api/social/videos/${encodeURIComponent(video.id)}`, {
      method: 'DELETE',
    });
  } else {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'videos', video.id));
    batch.update(doc(db, 'users', video.user_id), {
      videosCount: increment(-1),
      updatedAt: serverTimestamp(),
    });
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `videos/${video.id}`);
    }
  }

  if (video.storage_path) {
    const cleanPath = video.storage_path.replace(/^videos\//, '');
    await deleteFromSupabaseStorage('videos', cleanPath).catch(() => {});
  }
  await deleteFromSupabaseStorage('images', `thumbnails/${video.user_id}/${video.id}.jpg`).catch(
    () => {}
  );
}

export async function toggleVideoLike(
  video: VideoItem,
  viewer: UserProfile
): Promise<{liked: boolean; likesCount: number}> {
  if (!auth.currentUser || isServerUserUid(viewer.uid) || isServerUserUid(video.user_id) || video.id.startsWith('vid_')) {
    const res = await serverApiFetch<{liked: boolean; serverLikesCount: number}>(
      `/api/social/videos/${encodeURIComponent(video.id)}/like`,
      {method: 'POST'}
    );
    const delta = res.liked ? (video.is_liked ? 0 : 1) : video.is_liked ? -1 : 0;
    return {
      liked: res.liked,
      likesCount: Math.max(0, video.likes_count + delta),
    };
  }

  const likeRef = doc(db, 'videos', video.id, 'likes', viewer.uid);
  const videoRef = doc(db, 'videos', video.id);
  const snap = await getDoc(likeRef);
  const batch = writeBatch(db);

  if (snap.exists()) {
    batch.delete(likeRef);
    batch.update(videoRef, {
      likesCount: increment(-1),
      updatedAt: serverTimestamp(),
    });
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `videos/${video.id}/likes/${viewer.uid}`);
    }
    return {liked: false, likesCount: Math.max(0, video.likes_count - 1)};
  } else {
    batch.set(likeRef, {
      userId: viewer.uid,
      videoId: video.id,
      createdAt: serverTimestamp(),
    });
    batch.update(videoRef, {
      likesCount: increment(1),
      updatedAt: serverTimestamp(),
    });
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `videos/${video.id}/likes/${viewer.uid}`);
    }
    await createNotificationDoc({
      recipientId: video.user_id,
      actor: viewer,
      type: 'like',
      video,
      message: `@${viewer.username} liked your video "${video.title.slice(0, 45)}".`,
    });
    return {liked: true, likesCount: video.likes_count + 1};
  }
}

export async function recordVideoView(videoId: string, viewerUid?: string): Promise<void> {
  if (!viewerUid) return;
  if (!auth.currentUser || isServerUserUid(viewerUid) || videoId.startsWith('vid_')) {
    await serverApiFetch(`/api/social/videos/${encodeURIComponent(videoId)}/view`, {
      method: 'POST',
    }).catch(() => {});
    return;
  }

  const batch = writeBatch(db);
  batch.update(doc(db, 'videos', videoId), {
    viewsCount: increment(1),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'users', viewerUid, 'watchHistory', videoId), {
    userId: viewerUid,
    videoId,
    watchedAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch {
    // Non-critical telemetry
  }
}

export async function recordVideoShare(videoId: string, viewerUid?: string): Promise<void> {
  if (!viewerUid) return;
  if (!auth.currentUser || isServerUserUid(viewerUid) || videoId.startsWith('vid_')) {
    await serverApiFetch(`/api/social/videos/${encodeURIComponent(videoId)}/share`, {
      method: 'POST',
    }).catch(() => {});
    return;
  }

  try {
    await updateDoc(doc(db, 'videos', videoId), {
      sharesCount: increment(1),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-critical share counter
  }
}

// ==================== COMMENTS & REPLIES ====================

export async function fetchVideoComments(videoId: string): Promise<CommentItem[]> {
  const [fsSnap, serverRes] = await Promise.all([
    getDocs(collection(db, 'videos', videoId, 'comments')).catch(() => null),
    serverApiFetch<{comments: CommentReply[]}>(
      `/api/social/videos/${encodeURIComponent(videoId)}/comments`
    ).catch(() => ({comments: []})),
  ]);

  const fsComments: CommentReply[] = fsSnap
    ? fsSnap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          video_id: String(data.videoId || videoId),
          user_id: String(data.userId || ''),
          parent_id: data.parentId ? String(data.parentId) : null,
          content: String(data.content || ''),
          created_at: tsToIso(data.createdAt),
          username: String(data.username || 'user'),
          display_name: String(data.displayName || 'User'),
          avatar_url: String(data.avatarUrl || ''),
        };
      })
    : [];

  const flat: CommentReply[] = [...fsComments, ...(serverRes.comments || [])].sort((a, b) =>
    a.created_at.localeCompare(b.created_at)
  );

  const map = new Map<string, CommentItem>();
  const topLevel: CommentItem[] = [];

  for (const row of flat) {
    if (!row.parent_id) {
      const node: CommentItem = {...row, replies: []};
      map.set(row.id, node);
      topLevel.push(node);
    }
  }
  for (const row of flat) {
    if (row.parent_id) {
      const parent = map.get(row.parent_id);
      if (parent) {
        parent.replies.push(row);
      } else {
        topLevel.push({...row, replies: []});
      }
    }
  }
  topLevel.reverse();
  return topLevel;
}

export async function postVideoComment(
  video: VideoItem,
  user: UserProfile,
  content: string,
  parentComment?: {id: string; userId: string} | null
): Promise<void> {
  const clean = content.trim().slice(0, 500);
  if (!clean) throw new Error('Comment cannot be empty.');

  const useServer =
    !auth.currentUser ||
    isServerUserUid(user.uid) ||
    isServerUserUid(video.user_id) ||
    video.id.startsWith('vid_') ||
    Boolean(parentComment?.id?.startsWith('cmt_'));

  if (useServer) {
    await serverApiFetch(`/api/social/videos/${encodeURIComponent(video.id)}/comments`, {
      method: 'POST',
      body: JSON.stringify({
        content: clean,
        parentId: parentComment?.id ?? null,
        parentUserId: parentComment?.userId ?? null,
        actorUsername: user.username,
        actorDisplayName: user.display_name,
        actorAvatarUrl: user.avatar_url,
      }),
    });
    return;
  }

  const commentRef = doc(collection(db, 'videos', video.id, 'comments'));
  const batch = writeBatch(db);
  batch.set(commentRef, {
    videoId: video.id,
    userId: user.uid,
    username: user.username,
    displayName: user.display_name,
    avatarUrl: user.avatar_url.slice(0, 1000),
    parentId: parentComment?.id ?? null,
    content: clean,
    createdAt: serverTimestamp(),
  });
  batch.update(doc(db, 'videos', video.id), {
    commentsCount: increment(1),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `videos/${video.id}/comments/${commentRef.id}`);
  }

  if (parentComment) {
    await createNotificationDoc({
      recipientId: parentComment.userId,
      actor: user,
      type: 'reply',
      video,
      message: `@${user.username} replied: "${clean.slice(0, 60)}"`,
    });
  }
  if (!parentComment || parentComment.userId !== video.user_id) {
    await createNotificationDoc({
      recipientId: video.user_id,
      actor: user,
      type: 'comment',
      video,
      message: `@${user.username} commented on "${video.title.slice(0, 40)}": "${clean.slice(0, 50)}"`,
    });
  }
}

export async function deleteVideoComment(videoId: string, commentId: string): Promise<void> {
  if (!auth.currentUser || commentId.startsWith('cmt_') || videoId.startsWith('vid_')) {
    await serverApiFetch(
      `/api/social/videos/${encodeURIComponent(videoId)}/comments/${encodeURIComponent(commentId)}`,
      {method: 'DELETE'}
    );
    return;
  }

  const batch = writeBatch(db);
  batch.delete(doc(db, 'videos', videoId, 'comments', commentId));
  batch.update(doc(db, 'videos', videoId), {
    commentsCount: increment(-1),
    updatedAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `videos/${videoId}/comments/${commentId}`);
  }
}

// ==================== DISCOVER, SEARCH, HISTORY & LIKED ====================

export async function fetchDiscoverAndSearch(
  queryStr: string,
  viewerUid?: string
): Promise<{
  videos: VideoItem[];
  creators: UserProfile[];
  hashtags: {tag: string; count: number}[];
}> {
  const [fsResults, serverFeed, serverUsersRes] = await Promise.all([
    Promise.all([
      getDocs(query(collection(db, 'videos'), where('status', '==', 'approved'), limit(60))),
      getDocs(query(collection(db, 'users'), where('isBanned', '==', false), limit(120))),
    ]).catch((err) => {
      handleFirestoreError(err, OperationType.LIST, 'discover');
    }),
    serverApiFetch<ServerFeedPayload>('/api/social/feed').catch(() => null),
    serverApiFetch<{users: UserProfile[]}>('/api/social/users').catch(() => ({users: []})),
  ]);

  const [videoSnap, userSnap] = fsResults;
  const {followingSet} = await getViewerContext(viewerUid, false);
  for (const fid of serverFeed?.overlays?.followingUserIds || []) {
    followingSet.add(fid);
  }

  const likedSet = await getLikedVideoIdSet(
    videoSnap.docs.map((d) => d.id),
    viewerUid
  );

  const fsVideos = videoSnap.docs.map((d) => mapVideoDoc(d.id, d.data(), likedSet, followingSet));
  let videos = applyServerFeedOverlays(fsVideos, serverFeed).sort(
    (a, b) => b.views_count + b.likes_count * 5 - (a.views_count + a.likes_count * 5)
  );

  const fsCreators = userSnap.docs.map((d) =>
    mapUserDoc(d.id, d.data(), 'user', undefined, followingSet.has(d.id))
  );
  const seenCreators = new Set(fsCreators.map((c) => c.uid));
  const combinedCreators = [...fsCreators];
  for (const sc of serverUsersRes.users || []) {
    if (!seenCreators.has(sc.uid)) {
      combinedCreators.push(sc);
      seenCreators.add(sc.uid);
    }
  }
  let creators = combinedCreators.sort((a, b) => b.followers_count - a.followers_count);

  const tagCounts = new Map<string, number>();
  for (const v of videos) {
    for (const t of v.hashtag_list) {
      tagCounts.set(t, (tagCounts.get(t) ?? 0) + 1);
    }
  }
  const hashtags = Array.from(tagCounts.entries())
    .map(([tag, count]) => ({tag, count}))
    .sort((a, b) => b.count - a.count)
    .slice(0, 12);

  const q = queryStr.trim().toLowerCase();
  if (q) {
    videos = videos.filter(
      (v) =>
        v.title.toLowerCase().includes(q) ||
        v.description.toLowerCase().includes(q) ||
        v.hashtags.toLowerCase().includes(q) ||
        v.creator_username.toLowerCase().includes(q) ||
        v.creator_display_name.toLowerCase().includes(q)
    );
    creators = creators.filter(
      (c) =>
        c.username.toLowerCase().includes(q) ||
        c.display_name.toLowerCase().includes(q) ||
        c.bio.toLowerCase().includes(q)
    );
  }

  videos = await hydrateVideoPlaybackUrls(videos);
  return {videos, creators, hashtags};
}

export async function fetchWatchHistory(uid: string): Promise<VideoItem[]> {
  if (!auth.currentUser || isServerUserUid(uid)) {
    const res = await serverApiFetch<{
      entries: Array<{video_id: string; watched_at: string}>;
      serverVideos: VideoItem[];
    }>('/api/social/history');
    const serverById = new Map(res.serverVideos.map((v) => [v.id, v]));
    const items = await Promise.all(
      res.entries.map(async (entry) => {
        const srv = serverById.get(entry.video_id);
        if (srv) return srv;
        try {
          const vSnap = await getDoc(doc(db, 'videos', entry.video_id));
          if (!vSnap.exists() || vSnap.data().status !== 'approved') return null;
          const vid = mapVideoDoc(vSnap.id, vSnap.data(), new Set(), new Set());
          vid.watched_at = entry.watched_at;
          return vid;
        } catch {
          return null;
        }
      })
    );
    return hydrateVideoPlaybackUrls(items.filter((v): v is VideoItem => v !== null));
  }

  let snap;
  try {
    snap = await getDocs(collection(db, 'users', uid, 'watchHistory'));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `users/${uid}/watchHistory`);
  }

  const entries = snap.docs
    .map((d) => ({videoId: d.id, watchedAt: tsToIso(d.data().watchedAt)}))
    .sort((a, b) => b.watchedAt.localeCompare(a.watchedAt))
    .slice(0, 50);

  const {followingSet} = await getViewerContext(uid);
  const likedSet = await getLikedVideoIdSet(
    entries.map((e) => e.videoId),
    uid
  );

  const items = await Promise.all(
    entries.map(async (entry) => {
      try {
        const vSnap = await getDoc(doc(db, 'videos', entry.videoId));
        if (!vSnap.exists() || vSnap.data().status !== 'approved') return null;
        const vid = mapVideoDoc(vSnap.id, vSnap.data(), likedSet, followingSet);
        vid.watched_at = entry.watchedAt;
        return vid;
      } catch {
        return null;
      }
    })
  );
  return items.filter((v): v is VideoItem => v !== null);
}

export async function clearWatchHistory(uid: string): Promise<void> {
  if (!auth.currentUser || isServerUserUid(uid)) {
    await serverApiFetch('/api/social/history', {method: 'DELETE'});
    return;
  }
  const snap = await getDocs(collection(db, 'users', uid, 'watchHistory'));
  if (snap.empty) return;
  const batch = writeBatch(db);
  snap.forEach((d) => batch.delete(d.ref));
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `users/${uid}/watchHistory`);
  }
}

export async function fetchLikedVideos(uid: string): Promise<VideoItem[]> {
  if (!auth.currentUser || isServerUserUid(uid)) {
    const res = await serverApiFetch<{likedVideoIds: string[]; serverVideos: VideoItem[]}>(
      '/api/social/liked'
    );
    const serverById = new Map(res.serverVideos.map((v) => [v.id, v]));
    const items = await Promise.all(
      res.likedVideoIds.map(async (vid) => {
        const srv = serverById.get(vid);
        if (srv) return srv;
        try {
          const vSnap = await getDoc(doc(db, 'videos', vid));
          if (!vSnap.exists() || vSnap.data().status !== 'approved') return null;
          return mapVideoDoc(vSnap.id, vSnap.data(), new Set(res.likedVideoIds), new Set());
        } catch {
          return null;
        }
      })
    );
    return hydrateVideoPlaybackUrls(items.filter((v): v is VideoItem => v !== null));
  }

  const {followingSet} = await getViewerContext(uid);

  try {
    const snap = await getDocs(
      query(collectionGroup(db, 'likes'), where('userId', '==', uid), limit(50))
    );
    const videoIds = snap.docs.map((d) => String(d.data().videoId || ''));
    const likedSet = new Set(videoIds);

    const items = await Promise.all(
      videoIds.map(async (vid) => {
        if (!vid) return null;
        try {
          const vSnap = await getDoc(doc(db, 'videos', vid));
          if (!vSnap.exists() || vSnap.data().status !== 'approved') return null;
          return mapVideoDoc(vSnap.id, vSnap.data(), likedSet, followingSet);
        } catch {
          return null;
        }
      })
    );
    return items.filter((v): v is VideoItem => v !== null);
  } catch {
    // Fallback when collectionGroup single-field index for likes.userId is not yet enabled
    const vSnap = await getDocs(
      query(collection(db, 'videos'), where('status', '==', 'approved'), limit(60))
    );
    const likedSet = await getLikedVideoIdSet(
      vSnap.docs.map((d) => d.id),
      uid
    );
    return vSnap.docs
      .filter((d) => likedSet.has(d.id))
      .map((d) => mapVideoDoc(d.id, d.data(), likedSet, followingSet));
  }
}

// ==================== NOTIFICATIONS ====================

export function subscribeNotifications(
  uid: string,
  onData: (items: NotificationItem[], unreadCount: number) => void,
  onError: (err: Error) => void
): Unsubscribe {
  if (!auth.currentUser || isServerUserUid(uid)) {
    let active = true;
    const load = async () => {
      try {
        const res = await serverApiFetch<{items: NotificationItem[]; unreadCount: number}>(
          '/api/social/notifications'
        );
        if (active) onData(res.items, res.unreadCount);
      } catch (err) {
        if (active) {
          onError(err instanceof Error ? err : new Error('Failed to load notifications.'));
        }
      }
    };
    void load();
    const timer = setInterval(() => {
      void load();
    }, 15000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }

  const q = query(collection(db, 'users', uid, 'notifications'), limit(60));
  return onSnapshot(
    q,
    (snap) => {
      const list: NotificationItem[] = snap.docs
        .map((d) => {
          const data = d.data();
          return {
            id: d.id,
            user_id: String(data.userId || uid),
            actor_id: data.actorId ? String(data.actorId) : null,
            actor_username: data.actorUsername ? String(data.actorUsername) : undefined,
            actor_display_name: data.actorDisplayName ? String(data.actorDisplayName) : undefined,
            actor_avatar_url: data.actorAvatarUrl ? String(data.actorAvatarUrl) : undefined,
            type: (data.type as NotificationType) || 'system',
            video_id: data.videoId ? String(data.videoId) : null,
            video_title: data.videoTitle ? String(data.videoTitle) : undefined,
            video_thumbnail_url: data.videoThumbnailUrl ? String(data.videoThumbnailUrl) : undefined,
            message: String(data.message || ''),
            is_read: Boolean(data.isRead),
            created_at: tsToIso(data.createdAt),
          };
        })
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
      const unread = list.filter((n) => !n.is_read).length;
      onData(list, unread);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, `users/${uid}/notifications`);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error('Failed to load notifications.'));
      }
    }
  );
}

export async function markNotificationRead(uid: string, notifId: string): Promise<void> {
  if (!auth.currentUser || isServerUserUid(uid)) {
    await serverApiFetch(`/api/social/notifications/${encodeURIComponent(notifId)}/read`, {
      method: 'POST',
    });
    return;
  }
  try {
    await updateDoc(doc(db, 'users', uid, 'notifications', notifId), {isRead: true});
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${uid}/notifications/${notifId}`);
  }
}

export async function markAllNotificationsRead(uid: string, unreadIds: string[]): Promise<void> {
  if (unreadIds.length === 0) return;
  if (!auth.currentUser || isServerUserUid(uid)) {
    await serverApiFetch('/api/social/notifications/read-all', {method: 'POST'});
    return;
  }
  const batch = writeBatch(db);
  for (const id of unreadIds) {
    batch.update(doc(db, 'users', uid, 'notifications', id), {isRead: true});
  }
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${uid}/notifications`);
  }
}

// ==================== REPORTS & ADMIN MODERATION ====================

export async function submitVideoReport(
  video: VideoItem,
  reporter: UserProfile,
  reason: string,
  details: string
): Promise<void> {
  if (!auth.currentUser || isServerUserUid(reporter.uid) || video.id.startsWith('vid_')) {
    await serverApiFetch('/api/social/reports', {
      method: 'POST',
      body: JSON.stringify({
        videoId: video.id,
        videoTitle: video.title,
        videoUrl: video.video_url,
        videoThumbnailUrl: video.thumbnail_url,
        creatorUsername: video.creator_username,
        reason,
        details,
      }),
    });
    return;
  }

  const reportRef = doc(collection(db, 'reports'));
  try {
    await setDoc(reportRef, {
      reporterId: reporter.uid,
      reporterUsername: reporter.username,
      videoId: video.id,
      videoTitle: video.title.slice(0, 100),
      videoUrl: video.video_url.slice(0, 1000),
      videoThumbnailUrl: video.thumbnail_url.slice(0, 1000),
      creatorUsername: video.creator_username,
      reason: reason.trim().slice(0, 100),
      details: details.trim().slice(0, 500),
      status: 'open',
      resolvedBy: null,
      createdAt: serverTimestamp(),
      resolvedAt: null,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `reports/${reportRef.id}`);
  }

  // Flag approved video for admin review
  if (video.status === 'approved') {
    await updateDoc(doc(db, 'videos', video.id), {
      status: 'flagged',
      moderationNote: `Flagged via user report: ${reason.slice(0, 80)}`,
      updatedAt: serverTimestamp(),
    }).catch(() => {});
  }
}

export async function fetchAdminOverview(): Promise<{
  stats: AdminStats;
  videos: VideoItem[];
  reports: ReportItem[];
  users: UserProfile[];
  autoModerateUploads: boolean;
}> {
  let videoSnap;
  let reportSnap;
  let userSnap;
  let settingSnap;

  try {
    [videoSnap, reportSnap, userSnap, settingSnap] = await Promise.all([
      getDocs(query(collection(db, 'videos'), limit(100))),
      getDocs(query(collection(db, 'reports'), limit(100))),
      getDocs(query(collection(db, 'users'), limit(100))),
      getDoc(doc(db, 'appSettings', 'moderation')),
    ]);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'admin-overview');
  }

  const emptySet = new Set<string>();
  const videos = videoSnap.docs
    .map((d) => mapVideoDoc(d.id, d.data(), emptySet, emptySet))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));

  const videoStatusMap = new Map(videos.map((v) => [v.id, v.status]));
  const reports: ReportItem[] = reportSnap.docs
    .map((d) => {
      const data = d.data();
      const vid = String(data.videoId || '');
      return {
        id: d.id,
        reporter_id: String(data.reporterId || ''),
        reporter_username: String(data.reporterUsername || ''),
        video_id: vid,
        video_title: String(data.videoTitle || ''),
        video_url: String(data.videoUrl || ''),
        video_thumbnail_url: String(data.videoThumbnailUrl || ''),
        video_status: videoStatusMap.get(vid) || 'approved',
        creator_username: String(data.creatorUsername || ''),
        reason: String(data.reason || ''),
        details: String(data.details || ''),
        status: (data.status as ReportItem['status']) || 'open',
        resolved_by: data.resolvedBy ? String(data.resolvedBy) : null,
        created_at: tsToIso(data.createdAt),
        resolved_at: data.resolvedAt ? tsToIso(data.resolvedAt) : null,
      };
    })
    .sort((a, b) => b.created_at.localeCompare(a.created_at));

  const users = await Promise.all(
    userSnap.docs.map(async (d) => {
      const isAdm = await checkIsAdmin(d.id, null, false);
      return mapUserDoc(d.id, d.data(), isAdm ? 'admin' : 'user');
    })
  );

  const stats: AdminStats = {
    total_users: users.length,
    total_videos: videos.length,
    pending_videos: videos.filter((v) => v.status === 'pending').length,
    flagged_videos: videos.filter((v) => v.status === 'flagged').length,
    open_reports: reports.filter((r) => r.status === 'open').length,
    total_likes: videos.reduce((acc, v) => acc + v.likes_count, 0),
    total_comments: videos.reduce((acc, v) => acc + v.comments_count, 0),
    total_views: videos.reduce((acc, v) => acc + v.views_count, 0),
  };

  return {
    stats,
    videos,
    reports,
    users,
    autoModerateUploads: Boolean(settingSnap.exists() && settingSnap.data().autoModerateUploads),
  };
}

export async function setAutoModerateUploads(enabled: boolean): Promise<void> {
  try {
    await setDoc(doc(db, 'appSettings', 'moderation'), {
      autoModerateUploads: enabled,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'appSettings/moderation');
  }
}

export async function approveAllPendingVideos(): Promise<number> {
  let pendingSnap;
  try {
    pendingSnap = await getDocs(
      query(collection(db, 'videos'), where('status', '==', 'pending'), limit(100))
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'videos');
  }
  if (pendingSnap.empty) return 0;

  const batch = writeBatch(db);
  for (const d of pendingSnap.docs) {
    batch.update(d.ref, {
      status: 'approved',
      moderationNote: '',
      updatedAt: serverTimestamp(),
    });
  }
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'videos');
  }
  return pendingSnap.size;
}

export async function moderateVideoByAdmin(
  video: VideoItem,
  nextStatus: VideoStatus,
  adminUser: UserProfile,
  note = ''
): Promise<void> {
  try {
    await updateDoc(doc(db, 'videos', video.id), {
      status: nextStatus,
      moderationNote: note.slice(0, 240),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `videos/${video.id}`);
  }

  const label =
    nextStatus === 'approved'
      ? 'approved and published'
      : nextStatus === 'removed'
      ? 'removed by moderation'
      : 'flagged for review';
  await createNotificationDoc({
    recipientId: video.user_id,
    actor: adminUser,
    type: 'moderation',
    video,
    message: `Your video "${video.title.slice(0, 45)}" was ${label}.`,
  });
}

export async function resolveReportByAdmin(
  report: ReportItem,
  decision: 'resolved' | 'dismissed',
  removeVideo: boolean,
  adminUser: UserProfile
): Promise<void> {
  try {
    await updateDoc(doc(db, 'reports', report.id), {
      status: decision,
      resolvedBy: adminUser.uid,
      resolvedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `reports/${report.id}`);
  }

  if (removeVideo) {
    const vSnap = await getDoc(doc(db, 'videos', report.video_id)).catch(() => null);
    if (vSnap?.exists()) {
      await updateDoc(vSnap.ref, {
        status: 'removed',
        moderationNote: 'Removed following report review',
        updatedAt: serverTimestamp(),
      });
      await createNotificationDoc({
        recipientId: String(vSnap.data().userId || ''),
        actor: adminUser,
        type: 'moderation',
        video: {
          id: report.video_id,
          title: report.video_title,
          thumbnail_url: report.video_thumbnail_url,
        },
        message: `Your video "${report.video_title.slice(0, 45)}" was removed following a community report review.`,
      });
    }
  }
}

export async function toggleUserBanByAdmin(userId: string, ban: boolean): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', userId), {
      isBanned: ban,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${userId}`);
  }
}

// ==================== DIRECT MESSAGING (FOLLOW-GATED CHAT) ====================

function buildCanonicalDmThreadId(uidA: string, uidB: string): string {
  const [p1, p2] = [uidA, uidB].sort();
  return `dm_${p1}__${p2}`;
}

function mapFirestoreDmThread(
  viewerUid: string,
  data: DocumentData
): ChatThreadSummary {
  const p1Id = String(data.participant1Id || '');
  const p2Id = String(data.participant2Id || '');
  const partnerIsP2 = p1Id === viewerUid;
  const partnerUid = partnerIsP2 ? p2Id : p1Id;
  const unread = partnerIsP2
    ? Number(data.unread1Count || 0)
    : Number(data.unread2Count || 0);

  return {
    thread_id: String(data.threadId || buildCanonicalDmThreadId(p1Id, p2Id)),
    partner: {
      uid: partnerUid,
      username: String(
        partnerIsP2 ? data.participant2Username || 'creator' : data.participant1Username || 'creator'
      ),
      display_name: String(
        partnerIsP2
          ? data.participant2DisplayName || 'Creator'
          : data.participant1DisplayName || 'Creator'
      ),
      avatar_url: String(
        partnerIsP2 ? data.participant2AvatarUrl || '' : data.participant1AvatarUrl || ''
      ),
    },
    last_message: String(data.lastMessage || ''),
    last_message_at: tsToIso(data.lastMessageAt),
    last_sender_id: String(data.lastSenderId || ''),
    unread_count: unread,
    can_message: true,
  };
}

function mapFirestoreDmMessage(id: string, data: DocumentData): DirectMessage {
  return {
    id,
    thread_id: String(data.threadId || ''),
    sender_id: String(data.senderId || ''),
    recipient_id: String(data.recipientId || ''),
    content: String(data.content || ''),
    is_read: Boolean(data.isRead),
    created_at: tsToIso(data.createdAt),
  };
}

async function fetchFirestoreFollowingPartners(viewerUid: string): Promise<ChatPartnerInfo[]> {
  try {
    const fSnap = await getDocs(
      query(collection(db, 'follows'), where('followerId', '==', viewerUid), limit(60))
    );
    const ids = [
      ...new Set(
        fSnap.docs
          .map((d) => String(d.data().followingId || ''))
          .filter((id) => Boolean(id) && id !== viewerUid)
      ),
    ];
    const profiles = await Promise.all(
      ids.map(async (fUid) => {
        try {
          const uSnap = await getDoc(doc(db, 'users', fUid));
          if (!uSnap.exists()) return null;
          const d = uSnap.data();
          const uname = String(d.username || 'creator');
          return {
            uid: fUid,
            username: uname,
            display_name: String(d.displayName || uname),
            avatar_url: String(d.avatarUrl || ''),
            is_following: true,
          } as ChatPartnerInfo;
        } catch {
          return null;
        }
      })
    );
    return profiles.filter((p): p is ChatPartnerInfo => p !== null);
  } catch {
    return [];
  }
}

export async function fetchFollowedUserIds(viewerUid?: string): Promise<string[]> {
  if (!viewerUid) return [];
  const {followingSet} = await getViewerContext(viewerUid);
  return [...followingSet];
}

export async function fetchChatThreads(viewerUid?: string): Promise<{
  threads: ChatThreadSummary[];
  followingPartners: ChatPartnerInfo[];
  unreadMessagesCount: number;
}> {
  if (auth.currentUser && (!viewerUid || auth.currentUser.uid === viewerUid)) {
    const uid = auth.currentUser.uid;
    const [q1Snap, q2Snap, fsFollowing, serverRes] = await Promise.all([
      getDocs(query(collection(db, 'dmThreads'), where('participant1Id', '==', uid), limit(60))).catch(
        () => null
      ),
      getDocs(query(collection(db, 'dmThreads'), where('participant2Id', '==', uid), limit(60))).catch(
        () => null
      ),
      fetchFirestoreFollowingPartners(uid),
      serverApiFetch<{
        threads: ChatThreadSummary[];
        followingPartners: ChatPartnerInfo[];
        unreadMessagesCount: number;
      }>('/api/social/messages/threads').catch(() => null),
    ]);

    const threadMap = new Map<string, ChatThreadSummary>();
    const fsFollowingSet = new Set(fsFollowing.map((p) => p.uid));

    for (const snap of [q1Snap, q2Snap]) {
      if (!snap) continue;
      for (const d of snap.docs) {
        const mapped = mapFirestoreDmThread(uid, d.data());
        mapped.partner.is_following = fsFollowingSet.has(mapped.partner.uid);
        threadMap.set(mapped.thread_id, mapped);
      }
    }

    if (serverRes) {
      for (const st of serverRes.threads || []) {
        if (!threadMap.has(st.thread_id)) {
          threadMap.set(st.thread_id, st);
        }
      }
    }

    const partnerMap = new Map<string, ChatPartnerInfo>();
    for (const fp of fsFollowing) {
      partnerMap.set(fp.uid, fp);
    }
    if (serverRes) {
      for (const sp of serverRes.followingPartners || []) {
        if (!partnerMap.has(sp.uid)) {
          partnerMap.set(sp.uid, sp);
        }
      }
    }

    const threads = [...threadMap.values()].sort((a, b) =>
      b.last_message_at.localeCompare(a.last_message_at)
    );
    const unreadMessagesCount = threads.reduce((acc, t) => acc + t.unread_count, 0);

    return {
      threads,
      followingPartners: [...partnerMap.values()],
      unreadMessagesCount,
    };
  }

  const followedIds = await fetchFollowedUserIds(viewerUid);
  const queryStr =
    followedIds.length > 0 ? `?followingIds=${encodeURIComponent(followedIds.join(','))}` : '';
  return serverApiFetch<{
    threads: ChatThreadSummary[];
    followingPartners: ChatPartnerInfo[];
    unreadMessagesCount: number;
  }>(`/api/social/messages/threads${queryStr}`);
}

export function subscribeChatThreads(
  viewerUid: string,
  onUpdate: () => void
): Unsubscribe {
  if (!auth.currentUser || isServerUserUid(viewerUid) || auth.currentUser.uid !== viewerUid) {
    return () => {};
  }
  const q1 = query(collection(db, 'dmThreads'), where('participant1Id', '==', viewerUid), limit(60));
  const q2 = query(collection(db, 'dmThreads'), where('participant2Id', '==', viewerUid), limit(60));
  const qFollow = query(collection(db, 'follows'), where('followerId', '==', viewerUid), limit(60));

  const u1 = onSnapshot(q1, () => onUpdate(), () => {});
  const u2 = onSnapshot(q2, () => onUpdate(), () => {});
  const u3 = onSnapshot(qFollow, () => onUpdate(), () => {});
  return () => {
    u1();
    u2();
    u3();
  };
}

export async function fetchChatMessages(partnerUid: string): Promise<{
  partner: ChatPartnerInfo;
  canMessage: boolean;
  messages: DirectMessage[];
}> {
  if (auth.currentUser && !isServerUserUid(partnerUid)) {
    const uid = auth.currentUser.uid;
    const threadId = buildCanonicalDmThreadId(uid, partnerUid);

    const [partnerSnap, followSnap, threadSnap, sentSnap, recvSnap] = await Promise.all([
      getDoc(doc(db, 'users', partnerUid)).catch(() => null),
      getDoc(doc(db, 'follows', `${uid}_${partnerUid}`)).catch(() => null),
      getDoc(doc(db, 'dmThreads', threadId)).catch(() => null),
      getDocs(
        query(
          collection(db, 'dmThreads', threadId, 'messages'),
          where('senderId', '==', uid),
          limit(500)
        )
      ).catch(() => null),
      getDocs(
        query(
          collection(db, 'dmThreads', threadId, 'messages'),
          where('recipientId', '==', uid),
          limit(500)
        )
      ).catch(() => null),
    ]);

    const pData = partnerSnap?.exists() ? partnerSnap.data() : null;
    const isFollowing = Boolean(followSnap?.exists());
    const threadExists = Boolean(threadSnap?.exists());
    const partner: ChatPartnerInfo = pData
      ? {
          uid: partnerUid,
          username: String(pData.username || 'creator'),
          display_name: String(pData.displayName || pData.username || 'Creator'),
          avatar_url: String(pData.avatarUrl || ''),
          is_following: isFollowing,
        }
      : {
          uid: partnerUid,
          username: 'creator',
          display_name: 'Creator',
          avatar_url: '',
          is_following: isFollowing,
        };

    const msgMap = new Map<string, DirectMessage>();
    const unreadIncomingIds: string[] = [];

    for (const snap of [sentSnap, recvSnap]) {
      if (!snap) continue;
      for (const d of snap.docs) {
        const mapped = mapFirestoreDmMessage(d.id, d.data());
        msgMap.set(mapped.id, mapped);
        if (mapped.recipient_id === uid && !mapped.is_read) {
          unreadIncomingIds.push(mapped.id);
        }
      }
    }

    if (unreadIncomingIds.length > 0 && threadSnap?.exists()) {
      await markFirestoreThreadReadInternal(uid, threadId, threadSnap.data(), unreadIncomingIds).catch(
        () => {}
      );
      for (const id of unreadIncomingIds) {
        const m = msgMap.get(id);
        if (m) m.is_read = true;
      }
    }

    const messages = [...msgMap.values()].sort((a, b) =>
      a.created_at.localeCompare(b.created_at)
    );

    return {
      partner,
      canMessage: uid !== partnerUid,
      messages,
    };
  }

  return serverApiFetch<{
    partner: ChatPartnerInfo;
    canMessage: boolean;
    messages: DirectMessage[];
  }>(`/api/social/messages/${encodeURIComponent(partnerUid)}`);
}

export function subscribeChatThreadMessages(
  viewerUid: string,
  partnerUid: string,
  onMessagesChange: () => void
): Unsubscribe {
  if (!auth.currentUser || isServerUserUid(viewerUid) || isServerUserUid(partnerUid)) {
    return () => {};
  }
  const threadId = buildCanonicalDmThreadId(viewerUid, partnerUid);
  const qSent = query(
    collection(db, 'dmThreads', threadId, 'messages'),
    where('senderId', '==', viewerUid),
    limit(500)
  );
  const qRecv = query(
    collection(db, 'dmThreads', threadId, 'messages'),
    where('recipientId', '==', viewerUid),
    limit(500)
  );

  const u1 = onSnapshot(qSent, () => onMessagesChange(), () => {});
  const u2 = onSnapshot(qRecv, () => onMessagesChange(), () => {});
  return () => {
    u1();
    u2();
  };
}

async function markFirestoreThreadReadInternal(
  viewerUid: string,
  threadId: string,
  threadData: DocumentData,
  unreadMsgIds: string[]
): Promise<void> {
  const p1Id = String(threadData.participant1Id || '');
  const p2Id = String(threadData.participant2Id || '');
  const currentU1 = Number(threadData.unread1Count || 0);
  const currentU2 = Number(threadData.unread2Count || 0);

  const batch = writeBatch(db);
  for (const msgId of unreadMsgIds.slice(0, 100)) {
    batch.update(doc(db, 'dmThreads', threadId, 'messages', msgId), {isRead: true});
  }

  const nextU1 = viewerUid === p1Id ? 0 : currentU1;
  const nextU2 = viewerUid === p2Id ? 0 : currentU2;
  if ((viewerUid === p1Id && currentU1 > 0) || (viewerUid === p2Id && currentU2 > 0)) {
    batch.update(doc(db, 'dmThreads', threadId), {
      unread1Count: nextU1,
      unread2Count: nextU2,
      updatedAt: serverTimestamp(),
    });
  }

  await batch.commit();
}

export async function sendDirectMessage(
  partnerUid: string,
  content: string
): Promise<DirectMessage> {
  const clean = content.trim().slice(0, 1000);
  if (!clean) {
    throw new Error('Message cannot be empty.');
  }

  if (auth.currentUser && !isServerUserUid(partnerUid)) {
    const uid = auth.currentUser.uid;
    if (uid === partnerUid) {
      throw new Error('Invalid chat recipient.');
    }
    const threadId = buildCanonicalDmThreadId(uid, partnerUid);
    const [p1Id, p2Id] = [uid, partnerUid].sort();

    const [selfSnap, partnerSnap, threadSnap] = await Promise.all([
      getDoc(doc(db, 'users', uid)),
      getDoc(doc(db, 'users', partnerUid)),
      getDoc(doc(db, 'dmThreads', threadId)).catch(() => null),
    ]);

    if (!partnerSnap.exists()) {
      throw new Error('Recipient user not found.');
    }

    let selfData = selfSnap.exists() ? selfSnap.data() : null;
    if (!selfData && auth.currentUser) {
      const ensured = await ensureUserProfile(auth.currentUser);
      selfData = {
        username: ensured.username,
        displayName: ensured.display_name,
        avatarUrl: ensured.avatar_url,
      };
    }

    const threadExists = Boolean(threadSnap?.exists());
    const resolvedSelfData = selfData || {};
    const partnerData = partnerSnap.data() || {};
    const p1Data = p1Id === uid ? resolvedSelfData : partnerData;
    const p2Data = p2Id === uid ? resolvedSelfData : partnerData;

    const p1Username = String(p1Data.username || 'creator').slice(0, 24) || 'creator';
    const p1DisplayName =
      String(p1Data.displayName || p1Username).slice(0, 50) || p1Username;
    const p1AvatarUrl = String(p1Data.avatarUrl || '').slice(0, 1000);

    const p2Username = String(p2Data.username || 'creator').slice(0, 24) || 'creator';
    const p2DisplayName =
      String(p2Data.displayName || p2Username).slice(0, 50) || p2Username;
    const p2AvatarUrl = String(p2Data.avatarUrl || '').slice(0, 1000);

    const threadRef = doc(db, 'dmThreads', threadId);
    const msgRef = doc(collection(db, 'dmThreads', threadId, 'messages'));
    const batch = writeBatch(db);

    if (!threadExists) {
      batch.set(threadRef, {
        threadId,
        participant1Id: p1Id,
        participant2Id: p2Id,
        participant1Username: p1Username,
        participant1DisplayName: p1DisplayName,
        participant1AvatarUrl: p1AvatarUrl,
        participant2Username: p2Username,
        participant2DisplayName: p2DisplayName,
        participant2AvatarUrl: p2AvatarUrl,
        lastMessage: clean,
        lastSenderId: uid,
        lastMessageAt: serverTimestamp(),
        unread1Count: p1Id === uid ? 0 : 1,
        unread2Count: p2Id === uid ? 0 : 1,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const prev = threadSnap!.data() || {};
      const nextU1 =
        p1Id === partnerUid ? Number(prev.unread1Count || 0) + 1 : Number(prev.unread1Count || 0);
      const nextU2 =
        p2Id === partnerUid ? Number(prev.unread2Count || 0) + 1 : Number(prev.unread2Count || 0);
      batch.update(threadRef, {
        lastMessage: clean,
        lastSenderId: uid,
        lastMessageAt: serverTimestamp(),
        unread1Count: nextU1,
        unread2Count: nextU2,
        updatedAt: serverTimestamp(),
      });
    }

    batch.set(msgRef, {
      threadId,
      senderId: uid,
      recipientId: partnerUid,
      content: clean,
      isRead: false,
      createdAt: serverTimestamp(),
    });

    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `dmThreads/${threadId}/messages/${msgRef.id}`);
    }

    return {
      id: msgRef.id,
      thread_id: threadId,
      sender_id: uid,
      recipient_id: partnerUid,
      content: clean,
      is_read: false,
      created_at: new Date().toISOString(),
    };
  }

  const res = await serverApiFetch<{message: DirectMessage}>(
    `/api/social/messages/${encodeURIComponent(partnerUid)}`,
    {
      method: 'POST',
      body: JSON.stringify({content: clean}),
    }
  );
  return res.message;
}

export async function markChatThreadRead(partnerUid: string): Promise<void> {
  if (auth.currentUser && !isServerUserUid(partnerUid)) {
    const uid = auth.currentUser.uid;
    const threadId = buildCanonicalDmThreadId(uid, partnerUid);
    const [threadSnap, recvSnap] = await Promise.all([
      getDoc(doc(db, 'dmThreads', threadId)).catch(() => null),
      getDocs(
        query(
          collection(db, 'dmThreads', threadId, 'messages'),
          where('recipientId', '==', uid),
          limit(150)
        )
      ).catch(() => null),
    ]);
    if (!threadSnap?.exists() || !recvSnap) return;
    const unreadIds = recvSnap.docs
      .filter((d) => !d.data().isRead)
      .map((d) => d.id);
    if (unreadIds.length === 0) return;
    await markFirestoreThreadReadInternal(uid, threadId, threadSnap.data(), unreadIds).catch(
      () => {}
    );
    return;
  }

  await serverApiFetch(`/api/social/messages/${encodeURIComponent(partnerUid)}/read`, {
    method: 'POST',
  });
}
