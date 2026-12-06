import type {SupabaseClient} from '@supabase/supabase-js';
import crypto from 'crypto';
import express, {type NextFunction, type Request, type Response} from 'express';
import {
  buildDmThreadId,
  resolveSocialStore,
  type DbDirectMessageRow,
  type DbUserRow,
  type DbVideoRow,
  type SocialDataStore,
} from './socialStore.ts';

export interface FirebaseRuntimeConfig {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId?: string;
}

type ChatEventDispatcher = (uid: string, event: unknown) => void;
let chatEventDispatcher: ChatEventDispatcher | null = null;

export function registerChatEventDispatcher(fn: ChatEventDispatcher): void {
  chatEventDispatcher = fn;
}

function emitChatEvent(uid: string, event: unknown): void {
  if (chatEventDispatcher) {
    chatEventDispatcher(uid, event);
  }
}

export const SESSION_COOKIE_NAME = 'tiktokbd_session';
const SESSION_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;

let fallbackRandomSecret: string | null = null;
function getSessionSecret(): string {
  const explicit = (process.env.SESSION_SECRET || '').trim();
  if (explicit) return explicit;
  const svcKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (svcKey) {
    return crypto
      .createHmac('sha256', svcKey)
      .update('tiktokbd-session-signing-v1')
      .digest('hex');
  }
  if (!fallbackRandomSecret) {
    fallbackRandomSecret = crypto.randomBytes(32).toString('hex');
  }
  return fallbackRandomSecret;
}

export interface ServerAuthedUser {
  uid: string;
  email: string;
  username: string;
  displayName: string;
  avatarUrl: string;
  authSource: 'firebase' | 'server';
}

export interface AuthedMediaRequest extends Request {
  firebaseUser?: {
    uid: string;
    email: string;
  };
  authedUser?: ServerAuthedUser;
}

function isSafeHttpUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim().slice(0, 1000);
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return trimmed;
    }
  } catch {
    if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
      return trimmed;
    }
  }
  return '';
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const actualBuf = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

function signSessionToken(uid: string): string {
  const exp = Math.floor(Date.now() / 1000) + SESSION_MAX_AGE_SECONDS;
  const payload = Buffer.from(JSON.stringify({uid, exp}), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifySessionToken(token: string): {uid: string} | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  if (!payload || !sig) return null;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(payload)
    .digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      uid?: unknown;
      exp?: unknown;
    };
    if (
      typeof parsed.uid !== 'string' ||
      !/^[a-zA-Z0-9_-]{3,128}$/.test(parsed.uid) ||
      typeof parsed.exp !== 'number' ||
      parsed.exp < Math.floor(Date.now() / 1000)
    ) {
      return null;
    }
    return {uid: parsed.uid};
  } catch {
    return null;
  }
}

function parseCookiesFromHeader(header: string | undefined): Record<string, string> {
  if (!header) return {};
  const result: Record<string, string> = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

function parseCookies(req: Request): Record<string, string> {
  return parseCookiesFromHeader(req.headers.cookie);
}

export async function verifyServerCookieHeader(
  cookieHeader: string | undefined,
  getSupabaseAdmin: () => SupabaseClient | null
): Promise<string | null> {
  const cookies = parseCookiesFromHeader(cookieHeader);
  const token = cookies[SESSION_COOKIE_NAME];
  if (!token) return null;
  const verified = verifySessionToken(token);
  if (!verified) return null;
  const store = await resolveSocialStore(getSupabaseAdmin);
  const row = await store.getUserByUid(verified.uid);
  if (!row || row.is_banned) return null;
  return row.uid;
}

function isHttpsRequest(req: Request): boolean {
  const proto = (req.get('x-forwarded-proto') || '').split(',')[0].trim().toLowerCase();
  if (proto === 'https' || req.secure) return true;
  const host = (req.get('host') || '').toLowerCase();
  return !host.startsWith('localhost') && !host.startsWith('127.0.0.1');
}

function setSessionCookie(req: Request, res: Response, token: string): void {
  const securityFlags = isHttpsRequest(req)
    ? 'HttpOnly; Secure; SameSite=None; Partitioned'
    : 'HttpOnly; SameSite=Lax';
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; ${securityFlags}; Max-Age=${SESSION_MAX_AGE_SECONDS}`
  );
}

function clearSessionCookie(req: Request, res: Response): void {
  const securityFlags = isHttpsRequest(req)
    ? 'HttpOnly; Secure; SameSite=None; Partitioned'
    : 'HttpOnly; SameSite=Lax';
  res.setHeader('Set-Cookie', `${SESSION_COOKIE_NAME}=; Path=/; ${securityFlags}; Max-Age=0`);
}

function hasValidCsrfCheck(req: Request): boolean {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    return true;
  }
  if (req.get('x-requested-with') === 'TikTokBD') {
    return true;
  }
  const origin = req.get('origin');
  const host = req.get('x-forwarded-host') || req.get('host');
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      if (originHost === host) return true;
    } catch {
      return false;
    }
  }
  return false;
}

async function mapUserProfileRow(store: SocialDataStore, row: DbUserRow, viewerUid?: string) {
  const stats = await store.getUserStats(row.uid, viewerUid);
  return {
    id: row.uid,
    uid: row.uid,
    email:
      viewerUid === row.uid && !row.email.endsWith('@local.tiktokbd')
        ? row.email
        : undefined,
    username: row.username,
    display_name: row.display_name,
    bio: row.bio,
    avatar_url: row.avatar_url,
    role: 'user' as const,
    is_banned: Boolean(row.is_banned),
    followers_count: stats.followersCount,
    following_count: stats.followingCount,
    likes_received_count: stats.likesReceivedCount,
    videos_count: stats.videosCount,
    is_following: stats.isFollowing,
    created_at: row.created_at,
  };
}

async function mapVideoRow(store: SocialDataStore, row: DbVideoRow, viewerUid?: string) {
  let tagList: string[] = [];
  try {
    const parsed = JSON.parse(row.hashtags_json);
    if (Array.isArray(parsed)) {
      tagList = parsed.filter((t): t is string => typeof t === 'string');
    }
  } catch {
    tagList = [];
  }
  const stats = await store.getVideoStats(row.id, row.user_id, viewerUid);
  return {
    id: row.id,
    user_id: row.user_id,
    title: row.title,
    description: row.description,
    hashtags: tagList.join(' '),
    hashtag_list: tagList,
    video_url: row.video_url,
    storage_path: row.storage_path,
    thumbnail_url: row.thumbnail_url,
    views_count: Number(row.views_count || 0),
    shares_count: Number(row.shares_count || 0),
    likes_count: stats.likesCount,
    comments_count: stats.commentsCount,
    status: row.status as 'approved' | 'pending' | 'flagged' | 'removed',
    moderation_note: row.moderation_note || '',
    created_at: row.created_at,
    updated_at: row.updated_at,
    creator_username: row.creator_username || 'creator',
    creator_display_name: row.creator_display_name || 'Creator',
    creator_avatar_url: row.creator_avatar_url || '',
    is_liked: stats.isLiked,
    is_following_creator: stats.isFollowingCreator,
  };
}

async function createServerNotification(
  store: SocialDataStore,
  params: {
    recipientId: string;
    actor: {uid: string; username: string; displayName: string; avatarUrl: string} | null;
    type: 'like' | 'comment' | 'reply' | 'follow' | 'moderation' | 'system';
    videoId?: string | null;
    videoTitle?: string;
    videoThumbnailUrl?: string;
    message: string;
  }
): Promise<void> {
  if (params.actor && params.actor.uid === params.recipientId) return;
  await store.createNotification({
    id: `ntf_${crypto.randomBytes(8).toString('hex')}`,
    user_id: params.recipientId,
    actor_id: params.actor ? params.actor.uid : null,
    actor_username: params.actor ? params.actor.username.slice(0, 24) : '',
    actor_display_name: params.actor ? params.actor.displayName.slice(0, 50) : '',
    actor_avatar_url: params.actor ? params.actor.avatarUrl.slice(0, 1000) : '',
    type: params.type,
    video_id: params.videoId || null,
    video_title: (params.videoTitle || '').slice(0, 100),
    video_thumbnail_url: (params.videoThumbnailUrl || '').slice(0, 1000),
    message: params.message.slice(0, 300),
    is_read: 0,
    created_at: new Date().toISOString(),
  });
}

export function createUnifiedAuthMiddleware(
  firebaseApiKey: string,
  getSupabaseAdmin: () => SupabaseClient | null
) {
  async function resolveUser(req: AuthedMediaRequest): Promise<{
    user: ServerAuthedUser | null;
    errorStatus?: number;
    errorMessage?: string;
  }> {
    const authHeader = req.headers.authorization || '';
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (bearer) {
      try {
        const lookupRes = await fetch(
          `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(
            firebaseApiKey
          )}`,
          {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({idToken: bearer}),
          }
        );
        const data = (await lookupRes.json()) as {
          users?: Array<{
            localId?: string;
            email?: string;
            displayName?: string;
            photoUrl?: string;
            disabled?: boolean;
          }>;
          error?: {message?: string};
        };
        if (!lookupRes.ok || !data.users || data.users.length === 0) {
          return {
            user: null,
            errorStatus: 401,
            errorMessage: `Invalid Firebase Auth session (${
              data.error?.message || 'UNAUTHORIZED'
            }). Please sign in again.`,
          };
        }
        const fbUser = data.users[0];
        if (fbUser.disabled) {
          return {
            user: null,
            errorStatus: 403,
            errorMessage: 'Your Firebase account has been disabled.',
          };
        }
        if (!fbUser.localId || !/^[a-zA-Z0-9_-]{1,128}$/.test(fbUser.localId)) {
          return {
            user: null,
            errorStatus: 401,
            errorMessage: 'Invalid user identifier.',
          };
        }
        const fallbackUsername = (fbUser.email || fbUser.localId)
          .split('@')[0]
          .toLowerCase()
          .replace(/[^a-z0-9_]/g, '_')
          .slice(0, 24);
        return {
          user: {
            uid: fbUser.localId,
            email: fbUser.email || '',
            username: fallbackUsername || 'creator',
            displayName: (fbUser.displayName || fallbackUsername || 'Creator').slice(0, 50),
            avatarUrl: (fbUser.photoUrl || '').slice(0, 1000),
            authSource: 'firebase',
          },
        };
      } catch (err) {
        return {
          user: null,
          errorStatus: 500,
          errorMessage: `Could not verify Firebase session: ${
            err instanceof Error ? err.message : 'Token verification failed'
          }`,
        };
      }
    }

    const cookies = parseCookies(req);
    const cookieToken = cookies[SESSION_COOKIE_NAME];
    if (!cookieToken) {
      return {user: null};
    }

    if (!hasValidCsrfCheck(req)) {
      return {
        user: null,
        errorStatus: 403,
        errorMessage: 'Missing required CSRF protection header or matching Origin.',
      };
    }

    const verified = verifySessionToken(cookieToken);
    if (!verified) {
      return {user: null};
    }
    const store = await resolveSocialStore(getSupabaseAdmin);
    const row = await store.getUserByUid(verified.uid);
    if (!row) {
      return {user: null};
    }
    if (row.is_banned) {
      return {
        user: null,
        errorStatus: 403,
        errorMessage: 'This account has been suspended.',
      };
    }
    return {
      user: {
        uid: row.uid,
        email: row.email,
        username: row.username,
        displayName: row.display_name,
        avatarUrl: row.avatar_url,
        authSource: 'server',
      },
    };
  }

  async function requireAuthenticatedUser(
    req: AuthedMediaRequest,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const resolved = await resolveUser(req);
      if (resolved.errorStatus) {
        res.status(resolved.errorStatus).json({error: resolved.errorMessage});
        return;
      }
      if (!resolved.user) {
        res.status(401).json({error: 'Please sign in first to continue.'});
        return;
      }
      req.authedUser = resolved.user;
      req.firebaseUser = {uid: resolved.user.uid, email: resolved.user.email};
      next();
    } catch (err) {
      res.status(503).json({
        error: err instanceof Error ? err.message : 'Authentication service unavailable.',
      });
    }
  }

  async function optionalAuthenticatedUser(
    req: AuthedMediaRequest,
    _res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const resolved = await resolveUser(req);
      if (resolved.user) {
        req.authedUser = resolved.user;
        req.firebaseUser = {uid: resolved.user.uid, email: resolved.user.email};
      }
    } catch {
      // Optional auth should never fail public reads
    }
    next();
  }

  return {requireAuthenticatedUser, optionalAuthenticatedUser};
}

export function createAuthAndSocialRouter(
  firebaseConfigOrKey: string | FirebaseRuntimeConfig,
  getSupabaseAdmin: () => SupabaseClient | null
): express.Router {
  const firebaseCfg: FirebaseRuntimeConfig =
    typeof firebaseConfigOrKey === 'string'
      ? {projectId: '', apiKey: firebaseConfigOrKey, firestoreDatabaseId: '(default)'}
      : {
          projectId: firebaseConfigOrKey.projectId,
          apiKey: firebaseConfigOrKey.apiKey,
          firestoreDatabaseId: firebaseConfigOrKey.firestoreDatabaseId || '(default)',
        };
  const router = express.Router();
  const {requireAuthenticatedUser, optionalAuthenticatedUser} = createUnifiedAuthMiddleware(
    firebaseCfg.apiKey,
    getSupabaseAdmin
  );

  async function getStoreOrError(res: Response): Promise<SocialDataStore | null> {
    try {
      return await resolveSocialStore(getSupabaseAdmin);
    } catch (err) {
      res.status(503).json({
        error: err instanceof Error ? err.message : 'Database storage is unavailable.',
      });
      return null;
    }
  }

  // ==================== AUTH ROUTES ====================

  router.get('/auth/check-username', async (req, res) => {
    const raw = typeof req.query.username === 'string' ? req.query.username.trim().toLowerCase() : '';
    if (!/^[a-z0-9_]{3,24}$/.test(raw)) {
      res.json({available: false});
      return;
    }
    try {
      const store = await resolveSocialStore(getSupabaseAdmin);
      const available = await store.isUsernameAvailable(raw);
      res.json({available});
    } catch {
      res.json({available: true});
    }
  });

  function sanitizeServerUsername(raw: string): string {
    const cleaned = raw
      .trim()
      .toLowerCase()
      .replace(/^@/, '')
      .replace(/[^a-z0-9_]/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 20);
    if (cleaned.length >= 3) return cleaned;
    return `creator_${crypto.randomBytes(2).toString('hex')}`;
  }

  async function findUniqueServerUsername(store: SocialDataStore, seed: string): Promise<string> {
    const base = sanitizeServerUsername(seed);
    if (await store.isUsernameAvailable(base)) return base;
    for (let i = 0; i < 6; i++) {
      const candidate = `${base.slice(0, 18)}_${crypto.randomBytes(2).toString('hex')}`;
      if (await store.isUsernameAvailable(candidate)) return candidate;
    }
    return `creator_${crypto.randomBytes(4).toString('hex')}`;
  }

  router.post('/auth/quick-start', async (req, res) => {
    if (!hasValidCsrfCheck(req)) {
      res.status(403).json({error: 'Invalid request origin.'});
      return;
    }
    const store = await getStoreOrError(res);
    if (!store) return;

    const body = (req.body || {}) as {displayName?: unknown};
    const rawName = typeof body.displayName === 'string' ? body.displayName.trim() : '';
    const seed = rawName || `creator_${crypto.randomBytes(3).toString('hex')}`;
    const username = await findUniqueServerUsername(store, seed);
    const displayName = (rawName || `Creator ${username.slice(-4)}`).slice(0, 50);
    const uid = `srv_${crypto.randomBytes(10).toString('hex')}`;
    const now = new Date().toISOString();

    const userRow: DbUserRow = {
      uid,
      email: `${username}@local.tiktokbd`,
      username,
      display_name: displayName,
      bio: 'Creator on TikTok BD',
      avatar_url: '',
      password_hash: hashPassword(crypto.randomBytes(24).toString('hex')),
      is_banned: 0,
      created_at: now,
      updated_at: now,
    };

    const created = await store.createUser(userRow);
    if (!created.ok) {
      res.status(500).json({error: 'Could not create quick account. Please try again.'});
      return;
    }

    await createServerNotification(store, {
      recipientId: uid,
      actor: null,
      type: 'system',
      message: `Welcome to TikTok BD, @${username}! You can customize your name anytime in Profile.`,
    });

    const token = signSessionToken(uid);
    setSessionCookie(req, res, token);

    res.status(201).json({user: await mapUserProfileRow(store, userRow, uid)});
  });

  router.post('/auth/register', async (req, res) => {
    if (!hasValidCsrfCheck(req)) {
      res.status(403).json({error: 'Invalid request origin.'});
      return;
    }
    const store = await getStoreOrError(res);
    if (!store) return;

    const body = req.body as {
      identifier?: unknown;
      email?: unknown;
      username?: unknown;
      displayName?: unknown;
      password?: unknown;
    };

    const rawIdentifier =
      typeof body.identifier === 'string'
        ? body.identifier.trim()
        : typeof body.email === 'string'
        ? body.email.trim()
        : '';
    const rawEmail = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const rawUsername = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
    const displayNameRaw = typeof body.displayName === 'string' ? body.displayName.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    const emailCandidate =
      rawEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)
        ? rawEmail
        : /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawIdentifier.toLowerCase())
        ? rawIdentifier.toLowerCase()
        : '';

    const explicitUsername = rawUsername || (!emailCandidate ? rawIdentifier.replace(/^@/, '').toLowerCase() : '');

    if (!emailCandidate && !explicitUsername) {
      res.status(400).json({error: 'Please enter a username or email address.'});
      return;
    }
    if (emailCandidate && (emailCandidate.length > 200 || emailCandidate.endsWith('@local.tiktokbd'))) {
      res.status(400).json({error: 'Please enter a valid personal email address.'});
      return;
    }
    if (password && (password.length < 4 || password.length > 128)) {
      res.status(400).json({error: 'Password must be at least 4 characters (or leave blank for instant account).'});
      return;
    }

    let username = '';
    if (explicitUsername) {
      const cleaned = explicitUsername
        .replace(/[^a-z0-9_]/g, '_')
        .replace(/_+/g, '_')
        .replace(/^_+|_+$/g, '');
      if (!/^[a-z0-9_]{3,24}$/.test(cleaned)) {
        res.status(400).json({
          error: 'Username must be at least 3 letters or numbers (e.g. rasel_bd).',
        });
        return;
      }
      username = cleaned;
    } else {
      username = await findUniqueServerUsername(store, emailCandidate.split('@')[0] || 'creator');
    }

    const email = emailCandidate || `${username}@local.tiktokbd`;
    const uid = `srv_${crypto.randomBytes(10).toString('hex')}`;
    const displayName = (displayNameRaw || username).slice(0, 50) || username;
    const now = new Date().toISOString();
    const secretForHash = password || crypto.randomBytes(24).toString('hex');
    const userRow: DbUserRow = {
      uid,
      email,
      username,
      display_name: displayName,
      bio: 'Creator on TikTok BD',
      avatar_url: '',
      password_hash: hashPassword(secretForHash),
      is_banned: 0,
      created_at: now,
      updated_at: now,
    };

    const created = await store.createUser(userRow);
    if (!created.ok) {
      if (created.conflict === 'email') {
        res.status(409).json({
          error: 'An account with this email already exists. Try signing in instead.',
        });
      } else {
        res.status(409).json({error: 'This username is already taken. Try signing in or pick another.'});
      }
      return;
    }

    await createServerNotification(store, {
      recipientId: uid,
      actor: null,
      type: 'system',
      message: `Welcome to TikTok BD, @${username}! Upload your first short video or explore creators.`,
    });

    const token = signSessionToken(uid);
    setSessionCookie(req, res, token);

    res.status(201).json({user: await mapUserProfileRow(store, userRow, uid)});
  });

  router.post('/auth/continue-email', async (req, res) => {
    if (!hasValidCsrfCheck(req)) {
      res.status(403).json({error: 'Invalid request origin.'});
      return;
    }
    const store = await getStoreOrError(res);
    if (!store) return;

    const body = req.body as {email?: unknown; identifier?: unknown; password?: unknown};
    const rawEmail =
      typeof body.email === 'string'
        ? body.email
        : typeof body.identifier === 'string'
        ? body.identifier
        : '';
    const email = rawEmail.trim().toLowerCase();
    const password = typeof body.password === 'string' ? body.password : '';

    if (
      !email ||
      email.length > 200 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      email.endsWith('@local.tiktokbd')
    ) {
      res.status(400).json({error: 'Please enter a valid personal email address.'});
      return;
    }
    if (password && (password.length < 4 || password.length > 128)) {
      res.status(400).json({error: 'Password must be at least 4 characters (or leave blank for instant account).'});
      return;
    }

    const existing = await store.getUserByIdentifier(email);
    if (existing) {
      if (!password) {
        res.status(401).json({
          error: 'This email already has an account. Tap Continue with Gmail / Google above or enter your password.',
        });
        return;
      }
      if (!verifyPassword(password, existing.password_hash)) {
        res.status(401).json({error: 'Incorrect password for this email.'});
        return;
      }
      if (existing.is_banned) {
        res.status(403).json({error: 'This account has been suspended.'});
        return;
      }
      const token = signSessionToken(existing.uid);
      setSessionCookie(req, res, token);
      res.json({user: await mapUserProfileRow(store, existing, existing.uid), created: false});
      return;
    }

    const username = await findUniqueServerUsername(store, email.split('@')[0] || 'creator');
    const displayName = (email.split('@')[0] || username).trim().slice(0, 50) || username;
    const uid = `srv_${crypto.randomBytes(10).toString('hex')}`;
    const now = new Date().toISOString();
    const secretForHash = password || crypto.randomBytes(24).toString('hex');
    const userRow: DbUserRow = {
      uid,
      email,
      username,
      display_name: displayName,
      bio: 'Creator on TikTok BD',
      avatar_url: '',
      password_hash: hashPassword(secretForHash),
      is_banned: 0,
      created_at: now,
      updated_at: now,
    };

    const created = await store.createUser(userRow);
    if (!created.ok) {
      res.status(409).json({error: 'An account with this email already exists. Try again.'});
      return;
    }

    await createServerNotification(store, {
      recipientId: uid,
      actor: null,
      type: 'system',
      message: `Welcome to TikTok BD, @${username}! Your account was created automatically.`,
    });

    const token = signSessionToken(uid);
    setSessionCookie(req, res, token);
    res.status(201).json({user: await mapUserProfileRow(store, userRow, uid), created: true});
  });

  router.post('/auth/login', async (req, res) => {
    if (!hasValidCsrfCheck(req)) {
      res.status(403).json({error: 'Invalid request origin.'});
      return;
    }
    const store = await getStoreOrError(res);
    if (!store) return;

    const body = req.body as {identifier?: unknown; email?: unknown; password?: unknown};
    const rawIdentifier =
      typeof body.identifier === 'string'
        ? body.identifier
        : typeof body.email === 'string'
        ? body.email
        : '';
    const identifier = rawIdentifier.trim().toLowerCase().replace(/^@/, '');
    const password = typeof body.password === 'string' ? body.password : '';

    if (!identifier || !password) {
      res.status(400).json({error: 'Email/username and password are required.'});
      return;
    }

    const row = await store.getUserByIdentifier(identifier);
    if (!row || !verifyPassword(password, row.password_hash)) {
      res.status(401).json({error: 'Invalid email or password.'});
      return;
    }
    if (row.is_banned) {
      res.status(403).json({error: 'This account has been suspended.'});
      return;
    }

    const token = signSessionToken(row.uid);
    setSessionCookie(req, res, token);
    res.json({user: await mapUserProfileRow(store, row, row.uid)});
  });

  router.post('/auth/logout', (req, res) => {
    if (!hasValidCsrfCheck(req)) {
      res.status(403).json({error: 'Invalid request origin.'});
      return;
    }
    clearSessionCookie(req, res);
    res.json({ok: true});
  });

  router.get('/auth/me', async (req, res) => {
    const cookies = parseCookies(req);
    const cookieToken = cookies[SESSION_COOKIE_NAME];
    if (!cookieToken) {
      res.json({user: null});
      return;
    }
    const verified = verifySessionToken(cookieToken);
    if (!verified) {
      clearSessionCookie(req, res);
      res.json({user: null});
      return;
    }
    try {
      const store = await resolveSocialStore(getSupabaseAdmin);
      const row = await store.getUserByUid(verified.uid);
      if (!row || row.is_banned) {
        clearSessionCookie(req, res);
        res.json({user: null});
        return;
      }
      res.json({user: await mapUserProfileRow(store, row, row.uid)});
    } catch {
      res.json({user: null});
    }
  });

  router.patch('/auth/profile', requireAuthenticatedUser, async (req: AuthedMediaRequest, res) => {
    const user = req.authedUser!;
    if (user.authSource !== 'server') {
      res.status(400).json({error: 'Firebase profiles are updated directly in Firestore.'});
      return;
    }
    const store = await getStoreOrError(res);
    if (!store) return;

    const currentRow = await store.getUserByUid(user.uid);
    if (!currentRow) {
      res.status(404).json({error: 'Profile not found.'});
      return;
    }

    const body = req.body as {
      displayName?: unknown;
      username?: unknown;
      bio?: unknown;
      avatarUrl?: unknown;
    };
    const nextUsername =
      typeof body.username === 'string'
        ? body.username.trim().toLowerCase()
        : currentRow.username;
    if (!/^[a-z0-9_]{3,24}$/.test(nextUsername)) {
      res.status(400).json({
        error: 'Username must be 3-24 lowercase letters, numbers, or underscores.',
      });
      return;
    }

    const nextDisplayName =
      typeof body.displayName === 'string' && body.displayName.trim()
        ? body.displayName.trim().slice(0, 50)
        : currentRow.display_name;
    const nextBio = typeof body.bio === 'string' ? body.bio.trim().slice(0, 220) : currentRow.bio;
    const nextAvatarUrl =
      typeof body.avatarUrl === 'string' ? isSafeHttpUrl(body.avatarUrl) : currentRow.avatar_url;

    const result = await store.updateUserProfile(user.uid, {
      username: nextUsername,
      displayName: nextDisplayName,
      bio: nextBio,
      avatarUrl: nextAvatarUrl,
      updatedAt: new Date().toISOString(),
    });

    if (!result.ok) {
      if (result.conflict === 'username') {
        res.status(409).json({error: 'This username is already taken.'});
      } else {
        res.status(404).json({error: 'Profile not found.'});
      }
      return;
    }

    res.json({user: await mapUserProfileRow(store, result.user, user.uid)});
  });

  // ==================== SOCIAL FEED & VIDEOS ====================

  router.get('/social/feed', optionalAuthenticatedUser, async (req: AuthedMediaRequest, res) => {
    try {
      const store = await resolveSocialStore(getSupabaseAdmin);
      const viewerUid = req.authedUser?.uid;
      const rows = await store.listApprovedVideos();
      const [videos, overlays] = await Promise.all([
        Promise.all(rows.map((r) => mapVideoRow(store, r, viewerUid))),
        store.getFeedOverlays(viewerUid),
      ]);
      res.json({videos, overlays});
    } catch {
      res.json({
        videos: [],
        overlays: {
          extraLikes: {},
          extraComments: {},
          extraStats: {},
          likedVideoIds: [],
          followingUserIds: [],
        },
      });
    }
  });

  router.get('/social/videos/:videoId', optionalAuthenticatedUser, async (req: AuthedMediaRequest, res) => {
    const store = await getStoreOrError(res);
    if (!store) return;
    const videoId = String(req.params.videoId || '');
    const row = await store.getVideoById(videoId);
    if (
      !row ||
      row.status === 'removed' ||
      (row.status !== 'approved' && row.user_id !== req.authedUser?.uid)
    ) {
      res.status(404).json({error: 'Video not found.'});
      return;
    }
    res.json({video: await mapVideoRow(store, row, req.authedUser?.uid)});
  });

  router.post('/social/videos', requireAuthenticatedUser, async (req: AuthedMediaRequest, res) => {
    const store = await getStoreOrError(res);
    if (!store) return;

    const authed = req.authedUser!;
    const body = req.body as {
      id?: unknown;
      title?: unknown;
      description?: unknown;
      hashtags?: unknown;
      videoUrl?: unknown;
      storagePath?: unknown;
      thumbnailUrl?: unknown;
    };

    const id =
      typeof body.id === 'string' && /^[a-zA-Z0-9_-]{3,80}$/.test(body.id)
        ? body.id
        : `vid_${crypto.randomBytes(10).toString('hex')}`;
    const title = typeof body.title === 'string' ? body.title.trim().slice(0, 100) : '';
    if (!title) {
      res.status(400).json({error: 'Video title is required.'});
      return;
    }
    const videoUrl = isSafeHttpUrl(body.videoUrl);
    if (!videoUrl) {
      res.status(400).json({error: 'Valid video URL is required.'});
      return;
    }
    const storagePath =
      typeof body.storagePath === 'string' ? body.storagePath.trim().slice(0, 300) : '';
    const thumbnailUrl = isSafeHttpUrl(body.thumbnailUrl);
    const description =
      typeof body.description === 'string' ? body.description.trim().slice(0, 400) : '';
    const hashtagsList = Array.isArray(body.hashtags)
      ? body.hashtags
          .filter((t): t is string => typeof t === 'string')
          .map((t) => t.trim().slice(0, 40))
          .filter(Boolean)
          .slice(0, 8)
      : [];

    const now = new Date().toISOString();
    const created = await store.createVideo({
      id,
      user_id: authed.uid,
      title,
      description,
      hashtags_json: JSON.stringify(hashtagsList),
      video_url: videoUrl,
      storage_path: storagePath,
      thumbnail_url: thumbnailUrl,
      views_count: 0,
      shares_count: 0,
      status: 'approved',
      moderation_note: '',
      created_at: now,
      updated_at: now,
    });

    res.status(201).json({video: await mapVideoRow(store, created, authed.uid)});
  });

  router.patch('/social/videos/:videoId', requireAuthenticatedUser, async (req: AuthedMediaRequest, res) => {
    const store = await getStoreOrError(res);
    if (!store) return;

    const authed = req.authedUser!;
    const videoId = String(req.params.videoId || '');
    const existing = await store.getVideoById(videoId);
    if (!existing) {
      res.status(404).json({error: 'Video not found.'});
      return;
    }
    if (existing.user_id !== authed.uid) {
      res.status(403).json({error: 'You can only edit your own videos.'});
      return;
    }

    const body = req.body as {title?: unknown; description?: unknown; hashtags?: unknown};
    const title = typeof body.title === 'string' ? body.title.trim().slice(0, 100) : existing.title;
    if (!title) {
      res.status(400).json({error: 'Title cannot be empty.'});
      return;
    }
    const description =
      typeof body.description === 'string'
        ? body.description.trim().slice(0, 400)
        : existing.description;
    const hashtagsList = Array.isArray(body.hashtags)
      ? body.hashtags
          .filter((t): t is string => typeof t === 'string')
          .map((t) => t.trim().slice(0, 40))
          .filter(Boolean)
          .slice(0, 8)
      : JSON.parse(existing.hashtags_json);

    await store.updateVideo(videoId, {
      title,
      description,
      hashtagsJson: JSON.stringify(hashtagsList),
      updatedAt: new Date().toISOString(),
    });
    res.json({ok: true});
  });

  router.delete(
    '/social/videos/:videoId',
    requireAuthenticatedUser,
    async (req: AuthedMediaRequest, res) => {
      const store = await getStoreOrError(res);
      if (!store) return;

      const authed = req.authedUser!;
      const videoId = String(req.params.videoId || '');
      const existing = await store.getVideoById(videoId);
      if (!existing) {
        res.status(404).json({error: 'Video not found.'});
        return;
      }
      if (existing.user_id !== authed.uid) {
        res.status(403).json({error: 'You can only delete your own videos.'});
        return;
      }

      await store.deleteVideo(videoId);
      res.json({
        deleted: true,
        storagePath: existing.storage_path,
        userId: existing.user_id,
      });
    }
  );

  // ==================== LIKES, COMMENTS, VIEWS, SHARES ====================

  router.post(
    '/social/videos/:videoId/like',
    requireAuthenticatedUser,
    async (req: AuthedMediaRequest, res) => {
      const store = await getStoreOrError(res);
      if (!store) return;

      const authed = req.authedUser!;
      const videoId = String(req.params.videoId || '');
      if (!/^[a-zA-Z0-9_.-]{1,128}$/.test(videoId)) {
        res.status(400).json({error: 'Invalid video ID.'});
        return;
      }
      const {liked, count, videoOwner} = await store.toggleLike(videoId, authed.uid);
      if (liked && videoOwner) {
        await createServerNotification(store, {
          recipientId: videoOwner.user_id,
          actor: authed,
          type: 'like',
          videoId,
          videoTitle: videoOwner.title,
          videoThumbnailUrl: videoOwner.thumbnail_url,
          message: `@${authed.username} liked your video "${videoOwner.title.slice(0, 45)}".`,
        });
      }
      res.json({liked, serverLikesCount: count});
    }
  );

  router.get('/social/videos/:videoId/comments', async (req, res) => {
    try {
      const store = await resolveSocialStore(getSupabaseAdmin);
      const videoId = String(req.params.videoId || '');
      const comments = await store.listComments(videoId);
      res.json({comments});
    } catch {
      res.json({comments: []});
    }
  });

  router.post(
    '/social/videos/:videoId/comments',
    requireAuthenticatedUser,
    async (req: AuthedMediaRequest, res) => {
      const store = await getStoreOrError(res);
      if (!store) return;

      const authed = req.authedUser!;
      const videoId = String(req.params.videoId || '');
      if (!/^[a-zA-Z0-9_.-]{1,128}$/.test(videoId)) {
        res.status(400).json({error: 'Invalid video ID.'});
        return;
      }
      const body = req.body as {
        content?: unknown;
        parentId?: unknown;
        parentUserId?: unknown;
        actorUsername?: unknown;
        actorDisplayName?: unknown;
        actorAvatarUrl?: unknown;
      };
      const content = typeof body.content === 'string' ? body.content.trim().slice(0, 500) : '';
      if (!content) {
        res.status(400).json({error: 'Comment cannot be empty.'});
        return;
      }
      const parentId =
        typeof body.parentId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(body.parentId)
          ? body.parentId
          : null;

      const username =
        authed.authSource === 'server'
          ? authed.username
          : typeof body.actorUsername === 'string' && /^[a-z0-9_]{3,24}$/.test(body.actorUsername)
          ? body.actorUsername
          : authed.username;
      const displayName =
        authed.authSource === 'server'
          ? authed.displayName
          : typeof body.actorDisplayName === 'string' && body.actorDisplayName.trim()
          ? body.actorDisplayName.trim().slice(0, 50)
          : authed.displayName;
      const avatarUrl =
        authed.authSource === 'server'
          ? authed.avatarUrl
          : isSafeHttpUrl(body.actorAvatarUrl) || authed.avatarUrl;

      const commentId = `cmt_${crypto.randomBytes(8).toString('hex')}`;
      const now = new Date().toISOString();

      await store.addComment({
        id: commentId,
        video_id: videoId,
        user_id: authed.uid,
        username,
        display_name: displayName,
        avatar_url: avatarUrl,
        parent_id: parentId,
        content,
        created_at: now,
      });

      const vid = await store.getVideoById(videoId);
      if (parentId && typeof body.parentUserId === 'string') {
        await createServerNotification(store, {
          recipientId: body.parentUserId,
          actor: {uid: authed.uid, username, displayName, avatarUrl},
          type: 'reply',
          videoId,
          videoTitle: vid?.title || '',
          videoThumbnailUrl: vid?.thumbnail_url || '',
          message: `@${username} replied: "${content.slice(0, 60)}"`,
        });
      }
      if (vid && (!parentId || body.parentUserId !== vid.user_id)) {
        await createServerNotification(store, {
          recipientId: vid.user_id,
          actor: {uid: authed.uid, username, displayName, avatarUrl},
          type: 'comment',
          videoId,
          videoTitle: vid.title,
          videoThumbnailUrl: vid.thumbnail_url,
          message: `@${username} commented on "${vid.title.slice(0, 40)}": "${content.slice(0, 50)}"`,
        });
      }

      res.status(201).json({id: commentId});
    }
  );

  router.delete(
    '/social/videos/:videoId/comments/:commentId',
    requireAuthenticatedUser,
    async (req: AuthedMediaRequest, res) => {
      const store = await getStoreOrError(res);
      if (!store) return;

      const authed = req.authedUser!;
      const videoId = String(req.params.videoId || '');
      const commentId = String(req.params.commentId || '');
      const cmt = await store.getCommentById(videoId, commentId);
      if (!cmt) {
        res.status(404).json({error: 'Comment not found.'});
        return;
      }
      const vid = await store.getVideoById(videoId);
      if (cmt.user_id !== authed.uid && vid?.user_id !== authed.uid) {
        res.status(403).json({error: 'You can only delete your own comments.'});
        return;
      }
      await store.deleteComment(commentId, videoId);
      res.json({deleted: true});
    }
  );

  router.post(
    '/social/videos/:videoId/view',
    requireAuthenticatedUser,
    async (req: AuthedMediaRequest, res) => {
      const store = await getStoreOrError(res);
      if (!store) return;
      const videoId = String(req.params.videoId || '');
      if (!/^[a-zA-Z0-9_.-]{1,128}$/.test(videoId)) {
        res.status(400).json({error: 'Invalid video ID.'});
        return;
      }
      await store.recordView(videoId, req.authedUser!.uid);
      res.json({ok: true});
    }
  );

  router.post(
    '/social/videos/:videoId/share',
    optionalAuthenticatedUser,
    async (req: AuthedMediaRequest, res) => {
      if (!hasValidCsrfCheck(req)) {
        res.status(403).json({error: 'Invalid request origin.'});
        return;
      }
      const store = await getStoreOrError(res);
      if (!store) return;
      const videoId = String(req.params.videoId || '');
      if (!/^[a-zA-Z0-9_.-]{1,128}$/.test(videoId)) {
        res.status(400).json({error: 'Invalid video ID.'});
        return;
      }
      await store.recordShare(videoId);
      res.json({ok: true});
    }
  );

  // ==================== PROFILES, FOLLOWS, HISTORY, NOTIFICATIONS ====================

  router.get('/social/users', optionalAuthenticatedUser, async (req: AuthedMediaRequest, res) => {
    try {
      const store = await resolveSocialStore(getSupabaseAdmin);
      const viewerUid = req.authedUser?.uid;
      const rows = await store.listUsers();
      const users = await Promise.all(rows.map((r) => mapUserProfileRow(store, r, viewerUid)));
      res.json({users});
    } catch {
      res.json({users: []});
    }
  });

  router.get(
    '/social/following-ids',
    optionalAuthenticatedUser,
    async (req: AuthedMediaRequest, res) => {
      if (!req.authedUser) {
        res.json({followingUserIds: []});
        return;
      }
      try {
        const store = await resolveSocialStore(getSupabaseAdmin);
        const followingUserIds = await store.listFollowingUids(req.authedUser.uid);
        res.json({followingUserIds});
      } catch {
        res.json({followingUserIds: []});
      }
    }
  );

  router.get(
    '/social/users/by-username/:username',
    optionalAuthenticatedUser,
    async (req: AuthedMediaRequest, res) => {
      const store = await getStoreOrError(res);
      if (!store) return;

      const clean = String(req.params.username || '').trim().toLowerCase();
      const userRow = await store.getUserByUsername(clean);
      if (!userRow) {
        res.status(404).json({error: 'Creator profile not found.'});
        return;
      }
      const viewerUid = req.authedUser?.uid;
      const isOwn = viewerUid === userRow.uid;
      const videoRows = await store.listVideosByUser(userRow.uid, isOwn);
      const [user, videos] = await Promise.all([
        mapUserProfileRow(store, userRow, viewerUid),
        Promise.all(videoRows.map((v) => mapVideoRow(store, v, viewerUid))),
      ]);
      res.json({user, videos});
    }
  );

  router.post(
    '/social/users/:targetUid/follow',
    requireAuthenticatedUser,
    async (req: AuthedMediaRequest, res) => {
      const store = await getStoreOrError(res);
      if (!store) return;

      const authed = req.authedUser!;
      const targetUid = String(req.params.targetUid || '');
      if (!targetUid || targetUid === authed.uid) {
        res.status(400).json({error: 'You cannot follow yourself.'});
        return;
      }
      const result = await store.toggleFollow(authed.uid, targetUid);
      if (result.following) {
        await createServerNotification(store, {
          recipientId: targetUid,
          actor: authed,
          type: 'follow',
          message: `@${authed.username} started following you.`,
        });
      }
      res.json(result);
    }
  );

  router.get(
    '/social/users/:targetUid/connections',
    optionalAuthenticatedUser,
    async (req: AuthedMediaRequest, res) => {
      const store = await getStoreOrError(res);
      if (!store) return;
      const targetUid = String(req.params.targetUid || '');
      const type = req.query.type === 'following' ? 'following' : 'followers';
      const viewerUid = req.authedUser?.uid;
      const rows = await store.listConnections(targetUid, type);
      const users = await Promise.all(rows.map((r) => mapUserProfileRow(store, r, viewerUid)));
      res.json({users});
    }
  );

  router.get('/social/liked', requireAuthenticatedUser, async (req: AuthedMediaRequest, res) => {
    const store = await getStoreOrError(res);
    if (!store) return;
    const uid = req.authedUser!.uid;
    const data = await store.getLikedVideos(uid);
    const serverVideos = await Promise.all(data.serverVideos.map((v) => mapVideoRow(store, v, uid)));
    res.json({likedVideoIds: data.likedVideoIds, serverVideos});
  });

  router.get('/social/history', requireAuthenticatedUser, async (req: AuthedMediaRequest, res) => {
    const store = await getStoreOrError(res);
    if (!store) return;
    const uid = req.authedUser!.uid;
    const data = await store.getWatchHistory(uid);
    const serverVideos = await Promise.all(
      data.serverVideos.map(async (v) => ({...(await mapVideoRow(store, v, uid)), watched_at: v.watched_at}))
    );
    res.json({entries: data.entries, serverVideos});
  });

  router.delete('/social/history', requireAuthenticatedUser, async (req: AuthedMediaRequest, res) => {
    const store = await getStoreOrError(res);
    if (!store) return;
    await store.clearWatchHistory(req.authedUser!.uid);
    res.json({ok: true});
  });

  router.get('/social/notifications', requireAuthenticatedUser, async (req: AuthedMediaRequest, res) => {
    const store = await getStoreOrError(res);
    if (!store) return;
    const rows = await store.listNotifications(req.authedUser!.uid);
    const items = rows.map((r) => ({
      id: r.id,
      user_id: r.user_id,
      actor_id: r.actor_id,
      actor_username: r.actor_username || undefined,
      actor_display_name: r.actor_display_name || undefined,
      actor_avatar_url: r.actor_avatar_url || undefined,
      type: r.type,
      video_id: r.video_id,
      video_title: r.video_title || undefined,
      video_thumbnail_url: r.video_thumbnail_url || undefined,
      message: r.message,
      is_read: Boolean(r.is_read),
      created_at: r.created_at,
    }));
    res.json({items, unreadCount: items.filter((n) => !n.is_read).length});
  });

  router.post(
    '/social/notifications/read-all',
    requireAuthenticatedUser,
    async (req: AuthedMediaRequest, res) => {
      const store = await getStoreOrError(res);
      if (!store) return;
      await store.markAllNotificationsRead(req.authedUser!.uid);
      res.json({ok: true});
    }
  );

  router.post(
    '/social/notifications/:id/read',
    requireAuthenticatedUser,
    async (req: AuthedMediaRequest, res) => {
      const store = await getStoreOrError(res);
      if (!store) return;
      await store.markNotificationRead(req.authedUser!.uid, String(req.params.id || ''));
      res.json({ok: true});
    }
  );

  router.post('/social/reports', requireAuthenticatedUser, async (req: AuthedMediaRequest, res) => {
    const store = await getStoreOrError(res);
    if (!store) return;
    const authed = req.authedUser!;
    const body = req.body as {
      videoId?: unknown;
      videoTitle?: unknown;
      videoUrl?: unknown;
      videoThumbnailUrl?: unknown;
      creatorUsername?: unknown;
      reason?: unknown;
      details?: unknown;
    };
    const videoId = typeof body.videoId === 'string' ? body.videoId.slice(0, 128) : '';
    const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 100) : '';
    if (!videoId || !reason) {
      res.status(400).json({error: 'Video ID and reason are required.'});
      return;
    }
    await store.createReport({
      id: `rep_${crypto.randomBytes(8).toString('hex')}`,
      reporterId: authed.uid,
      reporterUsername: authed.username,
      videoId,
      videoTitle: typeof body.videoTitle === 'string' ? body.videoTitle.slice(0, 100) : '',
      videoUrl: isSafeHttpUrl(body.videoUrl),
      videoThumbnailUrl: isSafeHttpUrl(body.videoThumbnailUrl),
      creatorUsername: typeof body.creatorUsername === 'string' ? body.creatorUsername.slice(0, 24) : '',
      reason,
      details: typeof body.details === 'string' ? body.details.trim().slice(0, 500) : '',
      createdAt: new Date().toISOString(),
    });
    res.status(201).json({ok: true});
  });

  // ==================== FOLLOW-GATED DIRECT MESSAGING ====================

  async function checkFirestoreFollowDoc(followerUid: string, targetUid: string): Promise<boolean> {
    if (!firebaseCfg.projectId || (followerUid.startsWith('srv_') && targetUid.startsWith('srv_'))) {
      return false;
    }
    try {
      const dbId = encodeURIComponent(firebaseCfg.firestoreDatabaseId || '(default)');
      const followDocId = encodeURIComponent(`${followerUid}_${targetUid}`);
      const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        firebaseCfg.projectId
      )}/databases/${dbId}/documents/follows/${followDocId}?key=${encodeURIComponent(
        firebaseCfg.apiKey
      )}`;
      const r = await fetch(url);
      return r.ok;
    } catch {
      return false;
    }
  }

  async function resolvePartnerProfile(
    store: SocialDataStore,
    uid: string
  ): Promise<{uid: string; username: string; display_name: string; avatar_url: string} | null> {
    const localUser = await store.getUserByUid(uid);
    if (localUser) {
      return {
        uid: localUser.uid,
        username: localUser.username,
        display_name: localUser.display_name,
        avatar_url: localUser.avatar_url,
      };
    }
    if (!firebaseCfg.projectId || uid.startsWith('srv_')) return null;
    try {
      const dbId = encodeURIComponent(firebaseCfg.firestoreDatabaseId || '(default)');
      const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        firebaseCfg.projectId
      )}/databases/${dbId}/documents/users/${encodeURIComponent(uid)}?key=${encodeURIComponent(
        firebaseCfg.apiKey
      )}`;
      const r = await fetch(url);
      if (!r.ok) return null;
      const docJson = (await r.json()) as {
        fields?: Record<string, {stringValue?: string}>;
      };
      const fields = docJson.fields || {};
      const username = fields.username?.stringValue || 'creator';
      return {
        uid,
        username,
        display_name: fields.displayName?.stringValue || username,
        avatar_url: fields.avatarUrl?.stringValue || '',
      };
    } catch {
      return null;
    }
  }

  async function isFollowingAuthoritative(
    store: SocialDataStore,
    followerUid: string,
    targetUid: string
  ): Promise<boolean> {
    if (await store.isFollowingInStore(followerUid, targetUid)) return true;
    return checkFirestoreFollowDoc(followerUid, targetUid);
  }

  async function canUsersChat(
    store: SocialDataStore,
    senderUid: string,
    recipientUid: string
  ): Promise<boolean> {
    if (!senderUid || !recipientUid || senderUid === recipientUid) return false;
    const recipient = await resolvePartnerProfile(store, recipientUid);
    return Boolean(recipient);
  }

  function mapDmRow(r: DbDirectMessageRow) {
    return {
      id: r.id,
      thread_id: r.thread_id,
      sender_id: r.sender_id,
      recipient_id: r.recipient_id,
      content: r.content,
      is_read: Boolean(r.is_read),
      created_at: r.created_at,
    };
  }

  router.get('/social/messages/threads', requireAuthenticatedUser, async (req: AuthedMediaRequest, res) => {
    const store = await getStoreOrError(res);
    if (!store) return;

    const uid = req.authedUser!.uid;
    const extraFollowingRaw =
      typeof req.query.followingIds === 'string' ? req.query.followingIds : '';
    const extraFollowingIds = extraFollowingRaw
      .split(',')
      .map((s) => s.trim())
      .filter((s) => /^[a-zA-Z0-9_-]{1,128}$/.test(s) && s !== uid)
      .slice(0, 50);

    const [allMsgs, storeFollowingIds] = await Promise.all([
      store.listUserDirectMessages(uid),
      store.listFollowingUids(uid),
    ]);

    const threadMap = new Map<
      string,
      {
        threadId: string;
        partnerUid: string;
        lastMsg: DbDirectMessageRow;
        unreadCount: number;
      }
    >();

    for (const m of allMsgs) {
      const partnerUid = m.sender_id === uid ? m.recipient_id : m.sender_id;
      const existing = threadMap.get(m.thread_id);
      const isUnread = m.recipient_id === uid && !m.is_read ? 1 : 0;
      if (!existing) {
        threadMap.set(m.thread_id, {
          threadId: m.thread_id,
          partnerUid,
          lastMsg: m,
          unreadCount: isUnread,
        });
      } else {
        existing.unreadCount += isUnread;
        if (m.created_at > existing.lastMsg.created_at) {
          existing.lastMsg = m;
        }
      }
    }

    const combinedFollowingIds = [...new Set([...storeFollowingIds, ...extraFollowingIds])];
    const partnerCache = new Map<
      string,
      {uid: string; username: string; display_name: string; avatar_url: string}
    >();

    async function getPartnerCached(pUid: string, fallback?: DbDirectMessageRow) {
      if (partnerCache.has(pUid)) return partnerCache.get(pUid)!;
      const resolved = await resolvePartnerProfile(store!, pUid);
      if (resolved) {
        partnerCache.set(pUid, resolved);
        return resolved;
      }
      const fromMsg =
        fallback && fallback.sender_id === pUid
          ? {
              uid: pUid,
              username: fallback.sender_username || 'creator',
              display_name: fallback.sender_display_name || 'Creator',
              avatar_url: fallback.sender_avatar_url || '',
            }
          : fallback && fallback.recipient_id === pUid
          ? {
              uid: pUid,
              username: fallback.recipient_username || 'creator',
              display_name: fallback.recipient_display_name || 'Creator',
              avatar_url: fallback.recipient_avatar_url || '',
            }
          : {uid: pUid, username: 'creator', display_name: 'Creator', avatar_url: ''};
      partnerCache.set(pUid, fromMsg);
      return fromMsg;
    }

    const threads = await Promise.all(
      [...threadMap.values()]
        .sort((a, b) => b.lastMsg.created_at.localeCompare(a.lastMsg.created_at))
        .map(async (entry) => {
          const partner = await getPartnerCached(entry.partnerUid, entry.lastMsg);
          return {
            thread_id: entry.threadId,
            partner: {
              ...partner,
              is_following: combinedFollowingIds.includes(entry.partnerUid),
            },
            last_message: entry.lastMsg.content,
            last_message_at: entry.lastMsg.created_at,
            last_sender_id: entry.lastMsg.sender_id,
            unread_count: entry.unreadCount,
            can_message: true,
          };
        })
    );

    const followingPartners = (
      await Promise.all(
        combinedFollowingIds.map(async (fUid) => {
          const isRealFollow = await isFollowingAuthoritative(store, uid, fUid);
          if (!isRealFollow) return null;
          const profile = await getPartnerCached(fUid);
          return {...profile, is_following: true};
        })
      )
    ).filter((p): p is NonNullable<typeof p> => p !== null);

    const unreadMessagesCount = threads.reduce((acc, t) => acc + t.unread_count, 0);
    res.json({threads, followingPartners, unreadMessagesCount});
  });

  router.get('/social/messages/:partnerUid', requireAuthenticatedUser, async (req: AuthedMediaRequest, res) => {
    const store = await getStoreOrError(res);
    if (!store) return;

    const uid = req.authedUser!.uid;
    const partnerUid = String(req.params.partnerUid || '');
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(partnerUid) || partnerUid === uid) {
      res.status(400).json({error: 'Invalid chat recipient.'});
      return;
    }

    const threadId = buildDmThreadId(uid, partnerUid);
    const [partner, canMsg, msgs, markedCount] = await Promise.all([
      resolvePartnerProfile(store, partnerUid),
      canUsersChat(store, uid, partnerUid),
      store.listThreadMessages(threadId),
      store.markThreadMessagesRead(threadId, uid),
    ]);

    if (markedCount > 0) {
      emitChatEvent(partnerUid, {
        type: 'messages:read',
        threadId,
        readerUid: uid,
      });
    }

    const isFollowing = await isFollowingAuthoritative(store, uid, partnerUid);
    res.json({
      partner: partner
        ? {...partner, is_following: isFollowing}
        : {uid: partnerUid, username: 'creator', display_name: 'Creator', avatar_url: '', is_following: isFollowing},
      canMessage: canMsg,
      messages: msgs.map(mapDmRow),
    });
  });

  router.post('/social/messages/:partnerUid', requireAuthenticatedUser, async (req: AuthedMediaRequest, res) => {
    const store = await getStoreOrError(res);
    if (!store) return;

    const authed = req.authedUser!;
    const partnerUid = String(req.params.partnerUid || '');
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(partnerUid) || partnerUid === authed.uid) {
      res.status(400).json({error: 'Invalid chat recipient.'});
      return;
    }

    const body = req.body as {content?: unknown};
    const content = typeof body.content === 'string' ? body.content.trim().slice(0, 1000) : '';
    if (!content) {
      res.status(400).json({error: 'Message cannot be empty.'});
      return;
    }

    const allowed = await canUsersChat(store, authed.uid, partnerUid);
    if (!allowed) {
      res.status(403).json({
        error: 'Follow this creator first to send a message.',
      });
      return;
    }

    const [senderProfile, recipientProfile] = await Promise.all([
      resolvePartnerProfile(store, authed.uid),
      resolvePartnerProfile(store, partnerUid),
    ]);

    if (!recipientProfile) {
      res.status(404).json({error: 'Recipient user not found.'});
      return;
    }

    const senderInfo = senderProfile || {
      uid: authed.uid,
      username: authed.username,
      display_name: authed.displayName,
      avatar_url: authed.avatarUrl,
    };

    const threadId = buildDmThreadId(authed.uid, partnerUid);
    const now = new Date().toISOString();
    const row: DbDirectMessageRow = {
      id: `msg_${crypto.randomBytes(8).toString('hex')}`,
      thread_id: threadId,
      sender_id: authed.uid,
      recipient_id: partnerUid,
      sender_username: senderInfo.username,
      sender_display_name: senderInfo.display_name,
      sender_avatar_url: senderInfo.avatar_url,
      recipient_username: recipientProfile.username,
      recipient_display_name: recipientProfile.display_name,
      recipient_avatar_url: recipientProfile.avatar_url,
      content,
      is_read: 0,
      created_at: now,
    };

    await store.sendDirectMessage(row);
    const mapped = mapDmRow(row);

    emitChatEvent(partnerUid, {
      type: 'message:new',
      message: mapped,
      sender: senderInfo,
    });
    emitChatEvent(authed.uid, {
      type: 'message:new',
      message: mapped,
      sender: senderInfo,
    });

    res.status(201).json({message: mapped});
  });

  router.post(
    '/social/messages/:partnerUid/read',
    requireAuthenticatedUser,
    async (req: AuthedMediaRequest, res) => {
      const store = await getStoreOrError(res);
      if (!store) return;

      const uid = req.authedUser!.uid;
      const partnerUid = String(req.params.partnerUid || '');
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(partnerUid) || partnerUid === uid) {
        res.status(400).json({error: 'Invalid chat recipient.'});
        return;
      }

      const threadId = buildDmThreadId(uid, partnerUid);
      const marked = await store.markThreadMessagesRead(threadId, uid);
      if (marked > 0) {
        emitChatEvent(partnerUid, {
          type: 'messages:read',
          threadId,
          readerUid: uid,
        });
      }
      res.json({ok: true, marked});
    }
  );

  return router;
}
