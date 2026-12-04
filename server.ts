import 'dotenv/config';
import {createClient, type SupabaseClient} from '@supabase/supabase-js';
import dns from 'dns';
import express, {type NextFunction, type Request, type Response} from 'express';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import {fileURLToPath} from 'url';

dns.setDefaultResultOrder('ipv4first');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;
const MAX_VIDEO_BYTES = 50 * 1024 * 1024; // 50MB Supabase Free Plan limit
const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5MB thumbnails & avatars

interface FirebaseConfigFile {
  projectId: string;
  apiKey: string;
}

function loadFirebaseConfig(): FirebaseConfigFile {
  const cfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
  const raw = fs.readFileSync(cfgPath, 'utf8');
  return JSON.parse(raw) as FirebaseConfigFile;
}

const firebaseConfig = loadFirebaseConfig();

function normalizeEnvValue(raw: string | undefined, expectedKeyPrefixes: string[] = []): string {
  if (!raw) return '';
  let val = raw.trim();
  if (
    (val.startsWith('"') && val.endsWith('"')) ||
    (val.startsWith("'") && val.endsWith("'"))
  ) {
    val = val.slice(1, -1).trim();
  }
  for (const prefix of expectedKeyPrefixes) {
    if (val.startsWith(`${prefix}=`)) {
      val = val.slice(prefix.length + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1).trim();
      }
      break;
    }
  }
  if (
    !val ||
    /^(MY|YOUR)_[A-Z0-9_]+$/i.test(val) ||
    /^(none|null|undefined|false|empty|placeholder)$/i.test(val)
  ) {
    return '';
  }
  return val;
}

function sanitizeApiKey(raw: string): string {
  if (!raw) return '';
  let val = raw.replace(/^Bearer\s+/i, '').replace(/[\r\n\t\s]+/g, '');
  if (!val || !/^[\x21-\x7e]+$/.test(val)) {
    return '';
  }
  return val;
}

function looksLikeJwt(val: string): boolean {
  return /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(val);
}

function looksLikeSupabaseKey(val: string): boolean {
  return (
    looksLikeJwt(val) ||
    val.startsWith('sb_publishable_') ||
    val.startsWith('sb_secret_')
  );
}

function decodeJwtRole(token: string): 'anon' | 'service_role' | null {
  if (!looksLikeJwt(token)) return null;
  try {
    const payloadSegment = token.split('.')[1];
    const json = Buffer.from(payloadSegment, 'base64url').toString('utf8');
    const parsed = JSON.parse(json) as {role?: unknown};
    if (parsed.role === 'service_role') return 'service_role';
    if (parsed.role === 'anon') return 'anon';
    return null;
  } catch {
    return null;
  }
}

function looksLikeUrlValue(val: string): boolean {
  return (
    /^https?:\/\//i.test(val) ||
    /\.supabase\.(co|in|red)(\/|$)/i.test(val)
  );
}

const supabaseFetch: typeof fetch = async (input, init) => {
  try {
    return await fetch(input, init);
  } catch (err) {
    const errObj = err as {
      message?: string;
      cause?: {code?: string; errno?: number | string; message?: string};
    };
    const code = errObj?.cause?.code;
    if (code === 'ENOTFOUND') {
      throw new Error(
        'DNS lookup failed [ENOTFOUND]: the SUPABASE_URL host could not be resolved. Verify SUPABASE_URL is your exact https://<project-ref>.supabase.co Project URL.'
      );
    }
    if (code === 'ETIMEDOUT' || code === 'ECONNREFUSED' || code === 'ENETUNREACH') {
      throw new Error(
        `Could not connect to Supabase Storage [${code}]. Verify your Supabase project is active (not paused) and SUPABASE_URL is correct.`
      );
    }
    const suffix = code ? ` [${code}]` : '';
    throw new Error(`Network connection to Supabase Storage failed${suffix}.`);
  }
};

type SupabaseMode = 'service_role' | 'anon' | 'unconfigured';

function getSupabaseServerClient(): {
  client: SupabaseClient | null;
  mode: SupabaseMode;
  missing: string[];
  invalidUrl?: string;
} {
  let url = normalizeEnvValue(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL, [
    'SUPABASE_URL',
    'VITE_SUPABASE_URL',
    'NEXT_PUBLIC_SUPABASE_URL',
  ]);
  const rawServiceRoleKey = sanitizeApiKey(
    normalizeEnvValue(process.env.SUPABASE_SERVICE_ROLE_KEY, ['SUPABASE_SERVICE_ROLE_KEY'])
  );
  const rawAnonKey = sanitizeApiKey(
    normalizeEnvValue(
      process.env.SUPABASE_ANON_KEY ||
        process.env.VITE_SUPABASE_ANON_KEY ||
        process.env.SUPABASE_PUBLISHABLE_KEY ||
        process.env.VITE_SUPABASE_PUBLISHABLE_KEY,
      [
        'SUPABASE_ANON_KEY',
        'VITE_SUPABASE_ANON_KEY',
        'NEXT_PUBLIC_SUPABASE_ANON_KEY',
        'SUPABASE_PUBLISHABLE_KEY',
        'VITE_SUPABASE_PUBLISHABLE_KEY',
      ]
    )
  );

  if (url && looksLikeSupabaseKey(url)) {
    return {
      client: null,
      mode: 'unconfigured',
      missing: [],
      invalidUrl:
        'SUPABASE_URL currently contains a Supabase API key instead of your Project URL. Set SUPABASE_URL to https://<project-ref>.supabase.co (from Supabase Project Settings -> API) and place your API key in SUPABASE_ANON_KEY.',
    };
  }

  if ((rawServiceRoleKey && looksLikeUrlValue(rawServiceRoleKey)) || (rawAnonKey && looksLikeUrlValue(rawAnonKey))) {
    return {
      client: null,
      mode: 'unconfigured',
      missing: [],
      invalidUrl:
        'SUPABASE_ANON_KEY or SUPABASE_SERVICE_ROLE_KEY currently contains a URL instead of a Supabase API key. Set SUPABASE_URL to https://<project-ref>.supabase.co and place your key in SUPABASE_ANON_KEY.',
    };
  }

  // Ensure a key placed in SUPABASE_SERVICE_ROLE_KEY is truly privileged before choosing service_role mode
  const serviceKeyRole = decodeJwtRole(rawServiceRoleKey);
  const isActuallyServiceRole =
    Boolean(rawServiceRoleKey) &&
    (rawServiceRoleKey.startsWith('sb_secret_') || serviceKeyRole === 'service_role');

  const serviceRoleKey = isActuallyServiceRole ? rawServiceRoleKey : '';
  const anonKey =
    rawAnonKey ||
    (rawServiceRoleKey &&
    (rawServiceRoleKey.startsWith('sb_publishable_') || serviceKeyRole === 'anon')
      ? rawServiceRoleKey
      : '');

  const keyToUse = serviceRoleKey || anonKey;
  const mode: SupabaseMode = serviceRoleKey
    ? 'service_role'
    : anonKey
    ? 'anon'
    : 'unconfigured';

  const missing: string[] = [];
  if (!url) missing.push('SUPABASE_URL');
  if (!keyToUse) missing.push('SUPABASE_ANON_KEY');

  if (missing.length > 0) {
    return {client: null, mode: 'unconfigured', missing};
  }

  // Support bare Supabase project ref (e.g. "abcdefghijklmnopqrst")
  if (/^[a-z0-9]{15,32}$/i.test(url)) {
    url = `https://${url.toLowerCase()}.supabase.co`;
  } else if (!url.startsWith('http://') && !url.startsWith('https://') && url.includes('.')) {
    url = `https://${url}`;
  }

  // Convert accidental Supabase dashboard URL to API URL
  const dashboardMatch = url.match(/^https?:\/\/supabase\.com\/dashboard\/project\/([a-z0-9]{15,32})/i);
  if (dashboardMatch) {
    url = `https://${dashboardMatch[1].toLowerCase()}.supabase.co`;
  }

  if (url.includes('<') || url.includes('>')) {
    return {
      client: null,
      mode: 'unconfigured',
      missing: [],
      invalidUrl:
        'SUPABASE_URL contains placeholder angle brackets (< >). Paste your real Project URL from Supabase Dashboard -> Project Settings -> API.',
    };
  }

  if (/\s/.test(url)) {
    return {
      client: null,
      mode: 'unconfigured',
      missing: [],
      invalidUrl:
        'SUPABASE_URL contains spaces or line breaks. Paste only the single https://<project-ref>.supabase.co URL.',
    };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url);
  } catch {
    return {
      client: null,
      mode: 'unconfigured',
      missing: [],
      invalidUrl:
        'SUPABASE_URL must be a valid https://<project-ref>.supabase.co URL from Supabase Project Settings -> API.',
    };
  }

  if (
    parsedUrl.protocol !== 'https:' ||
    parsedUrl.hostname === 'localhost' ||
    parsedUrl.hostname === 'supabase.com' ||
    parsedUrl.hostname === 'www.supabase.com'
  ) {
    return {
      client: null,
      mode: 'unconfigured',
      missing: [],
      invalidUrl:
        'SUPABASE_URL must point to your hosted https://<project-ref>.supabase.co project API URL.',
    };
  }

  const client = createClient(parsedUrl.origin, keyToUse, {
    auth: {persistSession: false, autoRefreshToken: false},
    global: {fetch: supabaseFetch},
  });
  return {client, mode, missing: []};
}

interface AuthedRequest extends Request {
  firebaseUser?: {
    uid: string;
    email: string;
  };
}

async function requireVerifiedFirebaseUser(
  req: AuthedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) {
    res.status(401).json({error: 'Missing Firebase Authentication token.'});
    return;
  }

  try {
    const lookupRes = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseConfig.apiKey)}`,
      {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({idToken: token}),
      }
    );
    const data = (await lookupRes.json()) as {
      users?: Array<{
        localId?: string;
        email?: string;
        emailVerified?: boolean;
        disabled?: boolean;
      }>;
      error?: {message?: string};
    };

    if (!lookupRes.ok || !data.users || data.users.length === 0) {
      res.status(401).json({
        error: `Invalid Firebase Auth session (${data.error?.message || 'UNAUTHORIZED'}). Please sign in again.`,
      });
      return;
    }

    const fbUser = data.users[0];
    if (fbUser.disabled) {
      res.status(403).json({error: 'Your Firebase account has been disabled.'});
      return;
    }
    if (!fbUser.emailVerified) {
      res.status(403).json({error: 'Please verify your email address before uploading media.'});
      return;
    }
    if (!fbUser.localId || !/^[a-zA-Z0-9_-]{1,128}$/.test(fbUser.localId)) {
      res.status(401).json({error: 'Invalid user identifier.'});
      return;
    }

    req.firebaseUser = {
      uid: fbUser.localId,
      email: fbUser.email || '',
    };
    next();
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Token verification failed';
    res.status(500).json({error: `Could not verify Firebase session: ${msg}`});
  }
}

function sanitizeFilename(name: string, fallback: string): string {
  const cleaned = name.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/\.+/g, '.').slice(-60);
  if (!cleaned || cleaned === '.' || cleaned.startsWith('.')) return fallback;
  return cleaned;
}

const ALLOWED_VIDEO_MIMES = new Set([
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/x-m4v',
  'video/ogg',
]);

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);

function buildValidatedTarget(params: {
  uid: string;
  kind: unknown;
  fileName: unknown;
  contentType: unknown;
  fileSize: unknown;
  videoId?: unknown;
}):
  | {ok: true; bucket: 'videos' | 'images'; objectPath: string; contentType: string; upsert: boolean}
  | {ok: false; status: number; error: string} {
  const {uid, kind, fileName, contentType, fileSize, videoId} = params;

  if (kind !== 'video' && kind !== 'thumbnail' && kind !== 'avatar') {
    return {ok: false, status: 400, error: 'Invalid upload kind.'};
  }
  if (typeof fileName !== 'string' || typeof contentType !== 'string' || typeof fileSize !== 'number') {
    return {ok: false, status: 400, error: 'Invalid file metadata.'};
  }

  const rawMime = contentType.trim().toLowerCase();
  const cleanMime = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
  if (kind === 'video') {
    if (!ALLOWED_VIDEO_MIMES.has(cleanMime)) {
      return {
        ok: false,
        status: 400,
        error: `Unsupported video format (${cleanMime}). Please upload MP4, WebM, MOV, or OGG.`,
      };
    }
    if (!Number.isFinite(fileSize) || fileSize <= 0 || fileSize > MAX_VIDEO_BYTES) {
      return {
        ok: false,
        status: 400,
        error: 'Video must be between 1 byte and 50MB (Supabase Free Plan limit).',
      };
    }
    const safeVid =
      typeof videoId === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(videoId)
        ? videoId
        : `${Date.now()}`;
    const safeName = sanitizeFilename(fileName, 'video.mp4');
    return {
      ok: true,
      bucket: 'videos',
      objectPath: `${uid}/${safeVid}_${safeName}`,
      contentType: cleanMime,
      upsert: false,
    };
  }

  if (!ALLOWED_IMAGE_MIMES.has(cleanMime)) {
    return {
      ok: false,
      status: 400,
      error: `Unsupported image format (${cleanMime}). Please use JPEG, PNG, or WebP.`,
    };
  }
  if (!Number.isFinite(fileSize) || fileSize <= 0 || fileSize > MAX_IMAGE_BYTES) {
    return {ok: false, status: 400, error: 'Image must be between 1 byte and 5MB.'};
  }

  if (kind === 'thumbnail') {
    const safeVid =
      typeof videoId === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(videoId)
        ? videoId
        : `${Date.now()}`;
    return {
      ok: true,
      bucket: 'images',
      objectPath: `thumbnails/${uid}/${safeVid}.jpg`,
      contentType: cleanMime,
      upsert: true,
    };
  }

  const ext = cleanMime === 'image/png' ? 'png' : cleanMime === 'image/webp' ? 'webp' : 'jpg';
  return {
    ok: true,
    bucket: 'images',
    objectPath: `avatars/${uid}/avatar_${Date.now()}.${ext}`,
    contentType: cleanMime,
    upsert: false,
  };
}

const uploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: {fileSize: MAX_VIDEO_BYTES},
});

async function checkBucketExists(
  client: SupabaseClient,
  bucket: 'videos' | 'images'
): Promise<{exists: boolean; error?: string}> {
  const {error} = await client.storage.from(bucket).list('', {limit: 1});
  if (!error) return {exists: true};
  const msg = (error.message || '').toLowerCase();
  if (msg.includes('not found') || msg.includes('does not exist') || msg.includes('bucket')) {
    return {exists: false};
  }
  if (msg.includes('row-level security') || msg.includes('permission')) {
    return {exists: true};
  }
  return {exists: false, error: error.message};
}

const VIDEO_FILE_EXT_RE = /\.(mp4|webm|mov|m4v|ogv|ogg)$/i;

function isSafeStoragePath(p: string): boolean {
  return Boolean(p) && !p.includes('..') && !p.startsWith('/') && !p.includes('\\');
}

function extractPathFromSupabaseUrl(rawUrl: string, bucket: 'videos' | 'images'): string {
  if (!rawUrl) return '';
  try {
    const parsed = new URL(rawUrl);
    const marker = `/storage/v1/object/public/${bucket}/`;
    const idx = parsed.pathname.indexOf(marker);
    if (idx >= 0) {
      return decodeURIComponent(parsed.pathname.slice(idx + marker.length));
    }
    const signMarker = `/storage/v1/object/sign/${bucket}/`;
    const signIdx = parsed.pathname.indexOf(signMarker);
    if (signIdx >= 0) {
      return decodeURIComponent(parsed.pathname.slice(signIdx + signMarker.length));
    }
  } catch {
    // Not a URL
  }
  return '';
}

async function resolveObjectPlaybackUrl(
  client: SupabaseClient,
  mode: SupabaseMode,
  bucket: 'videos' | 'images',
  objectPath: string,
  bucketIsPublic: boolean
): Promise<string> {
  const cleanPath = objectPath.replace(/^\/+/, '').replace(new RegExp(`^${bucket}/`), '');
  if (!isSafeStoragePath(cleanPath)) return '';
  if (!bucketIsPublic && mode === 'service_role') {
    const {data, error} = await client.storage.from(bucket).createSignedUrl(cleanPath, 3600);
    if (!error && data?.signedUrl) {
      return data.signedUrl;
    }
  }
  const {data} = client.storage.from(bucket).getPublicUrl(cleanPath);
  return data.publicUrl;
}

async function ensureBucketsPublicIfPossible(
  client: SupabaseClient,
  mode: SupabaseMode
): Promise<{videosPublic: boolean; imagesPublic: boolean; videosExists: boolean; imagesExists: boolean}> {
  if (mode === 'service_role') {
    const {data: bucketList} = await client.storage.listBuckets();
    const videosBucket = (bucketList || []).find((b) => b.name === 'videos');
    const imagesBucket = (bucketList || []).find((b) => b.name === 'images');
    let videosPublic = Boolean(videosBucket?.public);
    let imagesPublic = Boolean(imagesBucket?.public);

    if (videosBucket && !videosPublic) {
      const {error} = await client.storage.updateBucket('videos', {
        public: true,
        fileSizeLimit: MAX_VIDEO_BYTES,
        allowedMimeTypes: ['video/mp4', 'video/webm', 'video/quicktime', 'video/x-m4v', 'video/ogg'],
      });
      if (!error) videosPublic = true;
    }
    if (imagesBucket && !imagesPublic) {
      const {error} = await client.storage.updateBucket('images', {
        public: true,
        fileSizeLimit: MAX_IMAGE_BYTES,
        allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
      });
      if (!error) imagesPublic = true;
    }

    return {
      videosPublic,
      imagesPublic,
      videosExists: Boolean(videosBucket),
      imagesExists: Boolean(imagesBucket),
    };
  }

  const [vRes, iRes] = await Promise.all([
    checkBucketExists(client, 'videos'),
    checkBucketExists(client, 'images'),
  ]);
  return {
    videosPublic: vRes.exists,
    imagesPublic: iRes.exists,
    videosExists: vRes.exists,
    imagesExists: iRes.exists,
  };
}

interface BucketVideoObject {
  path: string;
  name: string;
  userId: string;
  videoId: string;
  publicUrl: string;
  createdAt: string;
  size: number;
}

async function listBucketVideoObjects(
  client: SupabaseClient,
  mode: SupabaseMode,
  videosPublic: boolean
): Promise<BucketVideoObject[]> {
  const {data: rootEntries, error} = await client.storage
    .from('videos')
    .list('', {limit: 100, sortBy: {column: 'created_at', order: 'desc'}});
  if (error || !rootEntries) return [];

  const results: BucketVideoObject[] = [];
  const folderNames: string[] = [];

  for (const entry of rootEntries) {
    if (!entry.name || entry.name === '.emptyFolderPlaceholder') continue;
    // Files in Supabase list() have an id and metadata; folders typically have id === null
    if (entry.id && VIDEO_FILE_EXT_RE.test(entry.name)) {
      const publicUrl = await resolveObjectPlaybackUrl(
        client,
        mode,
        'videos',
        entry.name,
        videosPublic
      );
      if (publicUrl) {
        results.push({
          path: entry.name,
          name: entry.name,
          userId: '',
          videoId: entry.name.replace(/\.[^.]+$/, ''),
          publicUrl,
          createdAt: entry.created_at || entry.updated_at || new Date().toISOString(),
          size: Number((entry.metadata as {size?: number} | null)?.size || 0),
        });
      }
    } else if (!entry.id || !entry.name.includes('.')) {
      folderNames.push(entry.name);
    }
  }

  await Promise.all(
    folderNames.slice(0, 30).map(async (folder) => {
      const {data: children, error: childErr} = await client.storage
        .from('videos')
        .list(folder, {limit: 50, sortBy: {column: 'created_at', order: 'desc'}});
      if (childErr || !children) return;
      for (const item of children) {
        if (!item.name || item.name === '.emptyFolderPlaceholder') continue;
        if (!VIDEO_FILE_EXT_RE.test(item.name)) continue;
        const fullPath = `${folder}/${item.name}`;
        const publicUrl = await resolveObjectPlaybackUrl(
          client,
          mode,
          'videos',
          fullPath,
          videosPublic
        );
        if (!publicUrl) continue;
        const sepIdx = item.name.indexOf('_');
        const extractedVideoId = sepIdx > 0 ? item.name.slice(0, sepIdx) : item.name;
        results.push({
          path: fullPath,
          name: item.name,
          userId: folder,
          videoId: extractedVideoId,
          publicUrl,
          createdAt: item.created_at || item.updated_at || new Date().toISOString(),
          size: Number((item.metadata as {size?: number} | null)?.size || 0),
        });
      }
    })
  );

  return results.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

async function startServer() {
  const app = express();
  app.use(express.json({limit: '128kb'}));

  // Public non-secret Supabase Storage readiness endpoint
  app.get('/api/storage/status', async (_req, res) => {
    const {client, mode, missing, invalidUrl} = getSupabaseServerClient();
    if (invalidUrl) {
      res.json({
        configured: false,
        mode: 'unconfigured',
        missing: [],
        buckets: null,
        maxVideoMb: 50,
        maxImageMb: 5,
        error: invalidUrl,
      });
      return;
    }
    if (!client) {
      res.json({
        configured: false,
        mode: 'unconfigured',
        missing,
        buckets: null,
        maxVideoMb: 50,
        maxImageMb: 5,
        error: `Missing environment variables: ${missing.join(', ')}`,
      });
      return;
    }

    try {
      if (mode === 'service_role') {
        const {data: bucketList, error} = await client.storage.listBuckets();
        if (error) {
          res.json({
            configured: true,
            mode,
            missing: [],
            buckets: null,
            maxVideoMb: 50,
            maxImageMb: 5,
            error: `Supabase Storage API error: ${error.message}`,
          });
          return;
        }
        const videosBucket = (bucketList || []).find((b) => b.name === 'videos');
        const imagesBucket = (bucketList || []).find((b) => b.name === 'images');
        let videosPublic = Boolean(videosBucket?.public);
        let imagesPublic = Boolean(imagesBucket?.public);

        if (videosBucket && !videosPublic) {
          const {error: upErr} = await client.storage.updateBucket('videos', {
            public: true,
            fileSizeLimit: MAX_VIDEO_BYTES,
            allowedMimeTypes: ['video/mp4', 'video/webm', 'video/quicktime', 'video/x-m4v', 'video/ogg'],
          });
          if (!upErr) videosPublic = true;
        }
        if (imagesBucket && !imagesPublic) {
          const {error: upErr} = await client.storage.updateBucket('images', {
            public: true,
            fileSizeLimit: MAX_IMAGE_BYTES,
            allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
          });
          if (!upErr) imagesPublic = true;
        }

        res.json({
          configured: true,
          mode,
          missing: [],
          buckets: {
            videos: Boolean(videosBucket),
            images: Boolean(imagesBucket),
          },
          publicBuckets: {
            videos: videosPublic,
            images: imagesPublic,
          },
          maxVideoMb: 50,
          maxImageMb: 5,
        });
        return;
      }

      const [videosRes, imagesRes] = await Promise.all([
        checkBucketExists(client, 'videos'),
        checkBucketExists(client, 'images'),
      ]);
      const probeError = videosRes.error || imagesRes.error;
      if (probeError) {
        res.json({
          configured: true,
          mode,
          missing: [],
          buckets: null,
          maxVideoMb: 50,
          maxImageMb: 5,
          error: `Supabase connection error: ${probeError}`,
        });
        return;
      }
      res.json({
        configured: true,
        mode,
        missing: [],
        buckets: {
          videos: videosRes.exists,
          images: imagesRes.exists,
        },
        maxVideoMb: 50,
        maxImageMb: 5,
      });
    } catch (err) {
      res.json({
        configured: true,
        mode,
        missing: [],
        buckets: null,
        maxVideoMb: 50,
        maxImageMb: 5,
        error: err instanceof Error ? err.message : 'Failed to inspect Supabase buckets.',
      });
    }
  });

  // Fetch uploaded videos from the Supabase "videos" storage bucket with verified playback URLs
  app.get('/api/storage/videos', async (_req, res) => {
    const {client, mode, invalidUrl} = getSupabaseServerClient();
    if (invalidUrl || !client) {
      res.json({videos: [], bucketsReady: false});
      return;
    }

    try {
      const bucketInfo = await ensureBucketsPublicIfPossible(client, mode);
      if (!bucketInfo.videosExists) {
        res.json({videos: [], bucketsReady: false});
        return;
      }

      const bucketVideos = await listBucketVideoObjects(client, mode, bucketInfo.videosPublic);
      const enriched = await Promise.all(
        bucketVideos.map(async (item) => {
          const thumbPath =
            item.userId && item.videoId ? `thumbnails/${item.userId}/${item.videoId}.jpg` : '';
          const thumbnailUrl = thumbPath
            ? await resolveObjectPlaybackUrl(
                client,
                mode,
                'images',
                thumbPath,
                bucketInfo.imagesPublic
              )
            : '';
          return {
            ...item,
            thumbnailUrl,
          };
        })
      );

      res.json({
        bucketsReady: true,
        videosPublic: bucketInfo.videosPublic,
        videos: enriched,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to list videos from Supabase Storage.',
        videos: [],
      });
    }
  });

  // Verify & repair playback/thumbnail URLs for Firestore video records against active Supabase Storage
  app.post('/api/storage/resolve-playback', async (req, res) => {
    const {client, mode, invalidUrl} = getSupabaseServerClient();
    if (invalidUrl || !client) {
      res.json({resolved: {}, bucketVideos: []});
      return;
    }

    const body = req.body as {
      items?: Array<{
        id?: unknown;
        userId?: unknown;
        storagePath?: unknown;
        videoUrl?: unknown;
        thumbnailUrl?: unknown;
      }>;
    };

    const items = Array.isArray(body?.items) ? body.items.slice(0, 60) : [];

    try {
      const bucketInfo = await ensureBucketsPublicIfPossible(client, mode);
      const bucketVideos = bucketInfo.videosExists
        ? await listBucketVideoObjects(client, mode, bucketInfo.videosPublic)
        : [];

      const byPath = new Map<string, BucketVideoObject>();
      const byVideoId = new Map<string, BucketVideoObject>();
      for (const bv of bucketVideos) {
        byPath.set(bv.path, bv);
        if (bv.videoId) byVideoId.set(bv.videoId, bv);
      }

      const resolved: Record<string, {videoUrl: string; thumbnailUrl: string; storagePath: string}> = {};

      for (const raw of items) {
        const id = typeof raw.id === 'string' ? raw.id : '';
        if (!id) continue;
        const userId = typeof raw.userId === 'string' ? raw.userId : '';
        const rawPath =
          typeof raw.storagePath === 'string'
            ? raw.storagePath.replace(/^\/+/, '').replace(/^videos\//, '')
            : '';
        const rawVideoUrl = typeof raw.videoUrl === 'string' ? raw.videoUrl : '';
        const rawThumbUrl = typeof raw.thumbnailUrl === 'string' ? raw.thumbnailUrl : '';

        const extractedVideoPath = rawPath || extractPathFromSupabaseUrl(rawVideoUrl, 'videos');
        const matched =
          (extractedVideoPath && byPath.get(extractedVideoPath)) || byVideoId.get(id) || null;

        let finalVideoUrl = rawVideoUrl;
        let finalPath = extractedVideoPath;

        if (matched) {
          finalVideoUrl = matched.publicUrl;
          finalPath = matched.path;
        } else if (extractedVideoPath && isSafeStoragePath(extractedVideoPath) && bucketInfo.videosExists) {
          const generated = await resolveObjectPlaybackUrl(
            client,
            mode,
            'videos',
            extractedVideoPath,
            bucketInfo.videosPublic
          );
          if (generated) {
            finalVideoUrl = generated;
          }
        }

        let finalThumbUrl = rawThumbUrl;
        const extractedThumbPath =
          extractPathFromSupabaseUrl(rawThumbUrl, 'images') ||
          (userId ? `thumbnails/${userId}/${id}.jpg` : '');
        if (
          rawThumbUrl &&
          extractedThumbPath &&
          isSafeStoragePath(extractedThumbPath) &&
          bucketInfo.imagesExists
        ) {
          const generatedThumb = await resolveObjectPlaybackUrl(
            client,
            mode,
            'images',
            extractedThumbPath,
            bucketInfo.imagesPublic
          );
          if (generatedThumb) {
            finalThumbUrl = generatedThumb;
          }
        }

        resolved[id] = {
          videoUrl: finalVideoUrl,
          thumbnailUrl: finalThumbUrl,
          storagePath: finalPath,
        };
      }

      res.json({
        resolved,
        bucketVideos,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to resolve playback URLs.',
        resolved: {},
        bucketVideos: [],
      });
    }
  });

  // Mode A: Issue short-lived signed upload URL when SUPABASE_SERVICE_ROLE_KEY is set on server
  app.post('/api/storage/sign-upload', requireVerifiedFirebaseUser, async (req: AuthedRequest, res) => {
    const {client, mode, missing, invalidUrl} = getSupabaseServerClient();
    if (invalidUrl || !client) {
      res.status(503).json({
        error:
          invalidUrl ||
          `Supabase Storage is not configured on the server yet. Add ${missing.join(' and ')} to AI Studio Settings → Secrets.`,
      });
      return;
    }

    const uid = req.firebaseUser!.uid;
    const body = req.body as {
      kind?: unknown;
      fileName?: unknown;
      contentType?: unknown;
      fileSize?: unknown;
      videoId?: unknown;
    };

    const validated = buildValidatedTarget({
      uid,
      kind: body.kind,
      fileName: body.fileName,
      contentType: body.contentType,
      fileSize: body.fileSize,
      videoId: body.videoId,
    });
    if (!validated.ok) {
      res.status(validated.status).json({error: validated.error});
      return;
    }

    if (mode !== 'service_role') {
      // Tell client to use server-side authenticated upload endpoint (/api/storage/upload)
      res.json({
        useServerUpload: true,
        bucket: validated.bucket,
        path: validated.objectPath,
      });
      return;
    }

    try {
      const {data, error} = await client.storage
        .from(validated.bucket)
        .createSignedUploadUrl(validated.objectPath, {upsert: validated.upsert});

      if (error || !data) {
        const errMsg = error?.message || 'Could not create Supabase signed upload URL.';
        const bucketHint = errMsg.toLowerCase().includes('not found')
          ? ` Make sure the "${validated.bucket}" bucket exists in Supabase Storage (run supabase_storage.sql in Supabase SQL Editor).`
          : '';
        res.status(400).json({error: `${errMsg}${bucketHint}`});
        return;
      }

      const {data: pub} = client.storage.from(validated.bucket).getPublicUrl(validated.objectPath);
      res.json({
        useServerUpload: false,
        bucket: validated.bucket,
        path: data.path,
        signedUrl: data.signedUrl,
        token: data.token,
        publicUrl: pub.publicUrl,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to create signed upload URL.',
      });
    }
  });

  // Mode B: Secure server-side upload handler using SUPABASE_URL + SUPABASE_ANON_KEY (publishable key)
  app.post(
    '/api/storage/upload',
    requireVerifiedFirebaseUser,
    (req, res, next) => {
      uploadMiddleware.single('file')(req, res, (err) => {
        if (err) {
          res.status(400).json({error: err instanceof Error ? err.message : 'Invalid multipart upload.'});
          return;
        }
        next();
      });
    },
    async (req: AuthedRequest, res) => {
      const {client, missing, invalidUrl} = getSupabaseServerClient();
      if (invalidUrl || !client) {
        res.status(503).json({
          error:
            invalidUrl ||
            `Supabase Storage is not configured yet. Add ${missing.join(' and ')} to AI Studio Settings → Secrets.`,
        });
        return;
      }

      const file = req.file;
      if (!file) {
        res.status(400).json({error: 'Missing uploaded file.'});
        return;
      }

      const uid = req.firebaseUser!.uid;
      const body = req.body as {kind?: unknown; contentType?: unknown; videoId?: unknown};
      const mime =
        typeof body.contentType === 'string' && body.contentType.trim()
          ? body.contentType.trim()
          : file.mimetype;

      const validated = buildValidatedTarget({
        uid,
        kind: body.kind,
        fileName: file.originalname || 'upload.bin',
        contentType: mime,
        fileSize: file.size,
        videoId: body.videoId,
      });
      if (!validated.ok) {
        res.status(validated.status).json({error: validated.error});
        return;
      }

      try {
        const {data, error} = await client.storage
          .from(validated.bucket)
          .upload(validated.objectPath, file.buffer, {
            contentType: validated.contentType,
            cacheControl: '3600',
            upsert: validated.upsert,
          });

        if (error || !data) {
          const errMsg = error?.message || 'Supabase Storage rejected the upload.';
          const hint = errMsg.toLowerCase().includes('row-level security')
            ? ' Run supabase_storage.sql in Supabase SQL Editor to add the upload policy.'
            : errMsg.toLowerCase().includes('not found')
            ? ` Bucket "${validated.bucket}" does not exist. Run supabase_storage.sql in Supabase SQL Editor.`
            : '';
          res.status(400).json({error: `${errMsg}${hint}`});
          return;
        }

        const {data: pub} = client.storage.from(validated.bucket).getPublicUrl(data.path);
        res.json({
          bucket: validated.bucket,
          path: data.path,
          publicUrl: pub.publicUrl,
        });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Server upload to Supabase Storage failed.',
        });
      }
    }
  );

  // Delete an owned object from Supabase Storage (requires server service_role key if set)
  app.delete('/api/storage/object', requireVerifiedFirebaseUser, async (req: AuthedRequest, res) => {
    const {client, mode} = getSupabaseServerClient();
    if (!client) {
      res.status(503).json({error: 'Supabase Storage is not configured.'});
      return;
    }

    const uid = req.firebaseUser!.uid;
    const {bucket, path: objectPath} = req.body as {bucket?: unknown; path?: unknown};

    if ((bucket !== 'videos' && bucket !== 'images') || typeof objectPath !== 'string') {
      res.status(400).json({error: 'Invalid bucket or object path.'});
      return;
    }

    const normalized = objectPath.replace(/^\/+/, '');
    if (normalized.includes('..')) {
      res.status(400).json({error: 'Invalid path.'});
      return;
    }

    const isOwnerPath =
      bucket === 'videos'
        ? normalized.startsWith(`${uid}/`)
        : normalized.startsWith(`thumbnails/${uid}/`) || normalized.startsWith(`avatars/${uid}/`);

    if (!isOwnerPath) {
      res.status(403).json({error: 'You can only delete your own storage files.'});
      return;
    }

    if (mode !== 'service_role') {
      res.json({deleted: false, skipped: true});
      return;
    }

    try {
      const {error} = await client.storage.from(bucket).remove([normalized]);
      if (error) {
        res.status(400).json({error: error.message});
        return;
      }
      res.json({deleted: true});
    } catch (err) {
      res.status(500).json({error: err instanceof Error ? err.message : 'Delete failed.'});
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {middlewareMode: true},
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`TikTok BD server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
