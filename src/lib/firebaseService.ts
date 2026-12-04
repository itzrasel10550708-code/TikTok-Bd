import {
  createUserWithEmailAndPassword,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signInWithPopup,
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
  CommentItem,
  CommentReply,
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
  const base = sanitizeUsernameSeed(preferred);
  let candidate = base;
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
  let pendingUsername: string | null = null;
  try {
    pendingUsername = localStorage.getItem(`tiktokbd_pending_username_${uid}`);
  } catch {
    // Ignore storage access errors
  }
  const seed =
    preferredUsername ||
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
  const displayName = (preferredDisplayName || fbUser.displayName || username).trim().slice(0, 50) || username;
  const avatarUrl = (fbUser.photoURL || '').slice(0, 1000);
  const email = (fbUser.email || '').slice(0, 200);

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

export async function loginWithGoogle(): Promise<UserProfile> {
  const cred = await signInWithPopup(auth, googleProvider);
  return ensureUserProfile(cred.user);
}

export async function loginWithEmailPassword(email: string, password: string): Promise<UserProfile> {
  const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
  if (!cred.user.emailVerified) {
    await sendEmailVerification(cred.user).catch(() => {});
    await signOut(auth);
    throw new Error(
      'Please verify your email address first. A fresh verification link was sent to your inbox.'
    );
  }
  return ensureUserProfile(cred.user);
}

export async function registerWithEmailPassword(
  email: string,
  username: string,
  displayName: string,
  password: string
): Promise<{needsVerification: boolean; profile?: UserProfile}> {
  const cleanUsername = username.trim().toLowerCase();
  if (!/^[a-z0-9_]{3,24}$/.test(cleanUsername)) {
    throw new Error('Username must be 3-24 characters using lowercase letters, numbers, or underscores.');
  }
  const unameSnap = await getDoc(doc(db, 'usernames', cleanUsername));
  if (unameSnap.exists()) {
    throw new Error('This username is already taken.');
  }

  const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
  await updateProfile(cred.user, {displayName: (displayName || cleanUsername).trim().slice(0, 50)});
  if (!cred.user.emailVerified) {
    try {
      localStorage.setItem(`tiktokbd_pending_username_${cred.user.uid}`, cleanUsername);
    } catch {
      // Ignore storage errors
    }
    await sendEmailVerification(cred.user);
    await signOut(auth);
    return {needsVerification: true};
  }
  const profile = await ensureUserProfile(cred.user, cleanUsername, displayName);
  return {needsVerification: false, profile};
}

export async function logoutUser(): Promise<void> {
  await signOut(auth);
}

// ==================== USER PROFILES & FOLLOWS ====================

async function getViewerContext(viewerUid?: string): Promise<{
  followingSet: Set<string>;
}> {
  const followingSet = new Set<string>();
  if (!viewerUid) return {followingSet};
  try {
    const q = query(collection(db, 'follows'), where('followerId', '==', viewerUid));
    const snap = await getDocs(q);
    snap.forEach((d) => {
      const fId = d.data().followingId;
      if (typeof fId === 'string') followingSet.add(fId);
    });
  } catch {
    // Ignore if unauthenticated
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
    throw new Error('Creator profile not found.');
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
    const fSnap = await getDoc(doc(db, 'follows', `${viewerUid}_${uid}`)).catch(() => null);
    isFollowing = Boolean(fSnap?.exists());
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
    const claimSnap = await getDoc(doc(db, 'usernames', nextUsername));
    if (claimSnap.exists()) {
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
  if (!auth.currentUser || auth.currentUser.uid !== user.uid) {
    throw new Error('You must be signed in before uploading a video.');
  }
  if (!auth.currentUser.emailVerified) {
    throw new Error('Your email must be verified before uploading.');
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
  const videoId = videoDocRef.id;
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
    stage: 'Saving video record to Cloud Firestore...',
  });

  // Check moderation setting
  let initialStatus: 'approved' | 'pending' = 'approved';
  try {
    const settingSnap = await getDoc(doc(db, 'appSettings', 'moderation'));
    if (settingSnap.exists() && settingSnap.data().autoModerateUploads === true) {
      initialStatus = 'pending';
    }
  } catch {
    // Default approved
  }

  const tagList = normalizeHashtagsArray(metadata.hashtags);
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

  if (initialStatus === 'pending') {
    await createNotificationDoc({
      recipientId: user.uid,
      actor: null,
      type: 'moderation',
      video: {id: videoId, title: cleanTitle, thumbnail_url: thumbnailUrl},
      message: `Your video "${cleanTitle.slice(0, 60)}" was uploaded and is awaiting moderation approval.`,
    });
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

export async function fetchFeedVideos(
  tab: 'foryou' | 'following',
  viewerUid?: string
): Promise<VideoItem[]> {
  if (tab === 'following' && !viewerUid) {
    return [];
  }

  let snap;
  try {
    snap = await getDocs(
      query(collection(db, 'videos'), where('status', '==', 'approved'), limit(60))
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'videos');
  }

  const {followingSet} = await getViewerContext(viewerUid);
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
  const mapped = docs.map((d) => mapVideoDoc(d.id, d.data, likedSet, followingSet));
  return hydrateVideoPlaybackUrls(mapped, tab === 'foryou');
}

export async function fetchVideoById(videoId: string, viewerUid?: string): Promise<VideoItem> {
  let snap;
  try {
    snap = await getDoc(doc(db, 'videos', videoId));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `videos/${videoId}`);
  }
  if (!snap.exists()) {
    throw new Error('Video not found.');
  }
  const {followingSet} = await getViewerContext(viewerUid);
  const likedSet = await getLikedVideoIdSet([videoId], viewerUid);
  const [hydrated] = await hydrateVideoPlaybackUrls([
    mapVideoDoc(snap.id, snap.data(), likedSet, followingSet),
  ]);
  return hydrated;
}

export async function editOwnVideo(
  videoId: string,
  updates: {title: string; description: string; hashtags: string}
): Promise<void> {
  const cleanTitle = updates.title.trim().slice(0, 100);
  if (!cleanTitle) throw new Error('Title cannot be empty.');
  try {
    await updateDoc(doc(db, 'videos', videoId), {
      title: cleanTitle,
      description: updates.description.trim().slice(0, 400),
      hashtags: normalizeHashtagsArray(updates.hashtags),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `videos/${videoId}`);
  }
}

export async function deleteOwnVideo(video: Pick<VideoItem, 'id' | 'storage_path' | 'user_id'>): Promise<void> {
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
  if (!viewerUid || !auth.currentUser?.emailVerified) return;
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
  if (!viewerUid || !auth.currentUser?.emailVerified) return;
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
  let snap;
  try {
    snap = await getDocs(collection(db, 'videos', videoId, 'comments'));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `videos/${videoId}/comments`);
  }

  const flat: CommentReply[] = snap.docs
    .map((d) => {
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
    .sort((a, b) => a.created_at.localeCompare(b.created_at));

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
  let videoSnap;
  let userSnap;
  try {
    [videoSnap, userSnap] = await Promise.all([
      getDocs(query(collection(db, 'videos'), where('status', '==', 'approved'), limit(60))),
      getDocs(query(collection(db, 'users'), where('isBanned', '==', false), limit(40))),
    ]);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'discover');
  }

  const {followingSet} = await getViewerContext(viewerUid);
  const likedSet = await getLikedVideoIdSet(
    videoSnap.docs.map((d) => d.id),
    viewerUid
  );

  let videos = videoSnap.docs
    .map((d) => mapVideoDoc(d.id, d.data(), likedSet, followingSet))
    .sort((a, b) => b.views_count + b.likes_count * 5 - (a.views_count + a.likes_count * 5));

  let creators = userSnap.docs
    .map((d) => mapUserDoc(d.id, d.data(), 'user', undefined, followingSet.has(d.id)))
    .sort((a, b) => b.followers_count - a.followers_count);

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
  try {
    await updateDoc(doc(db, 'users', uid, 'notifications', notifId), {isRead: true});
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${uid}/notifications/${notifId}`);
  }
}

export async function markAllNotificationsRead(uid: string, unreadIds: string[]): Promise<void> {
  if (unreadIds.length === 0) return;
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
