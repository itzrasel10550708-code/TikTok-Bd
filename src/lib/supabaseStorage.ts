import {auth} from './firebase';

export interface SupabaseStorageStatus {
  configured: boolean;
  mode?: 'service_role' | 'anon' | 'unconfigured';
  missing: string[];
  buckets: {videos: boolean; images: boolean} | null;
  maxVideoMb: number;
  maxImageMb: number;
  error?: string;
}

export interface SupabaseUploadProgress {
  percent: number;
  bytesTransferred: number;
  totalBytes: number;
}

interface SignedUploadResponse {
  useServerUpload?: boolean;
  bucket: 'videos' | 'images';
  path: string;
  signedUrl?: string;
  token?: string;
  publicUrl?: string;
}

export async function checkSupabaseStorageStatus(): Promise<SupabaseStorageStatus> {
  const res = await fetch('/api/storage/status');
  if (!res.ok) {
    throw new Error(`Storage status check failed (HTTP ${res.status}).`);
  }
  return (await res.json()) as SupabaseStorageStatus;
}

async function getOptionalFirebaseIdToken(): Promise<string | null> {
  const user = auth.currentUser;
  if (!user) return null;
  return user.getIdToken();
}

export async function uploadFileToSupabase(params: {
  kind: 'video' | 'thumbnail' | 'avatar';
  file: Blob;
  fileName: string;
  contentType: string;
  videoId?: string;
  onProgress?: (progress: SupabaseUploadProgress) => void;
  onCancelReady?: (cancel: () => void) => void;
}): Promise<{bucket: 'videos' | 'images'; path: string; publicUrl: string}> {
  const idToken = await getOptionalFirebaseIdToken();
  const signHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'TikTokBD',
  };
  if (idToken) {
    signHeaders.Authorization = `Bearer ${idToken}`;
  }

  const signRes = await fetch('/api/storage/sign-upload', {
    method: 'POST',
    credentials: 'include',
    headers: signHeaders,
    body: JSON.stringify({
      kind: params.kind,
      fileName: params.fileName,
      contentType: params.contentType,
      fileSize: params.file.size,
      videoId: params.videoId,
    }),
  });

  const signPayload = (await signRes.json().catch(() => ({}))) as Partial<SignedUploadResponse> & {
    error?: string;
  };
  if (!signRes.ok || !signPayload.bucket || !signPayload.path) {
    throw new Error(
      signPayload.error || `Failed to prepare Supabase upload (HTTP ${signRes.status}).`
    );
  }

  // Mode B: Server-side upload handler using SUPABASE_URL + SUPABASE_ANON_KEY
  if (signPayload.useServerUpload) {
    const formData = new FormData();
    formData.append('kind', params.kind);
    formData.append('contentType', params.contentType);
    if (params.videoId) {
      formData.append('videoId', params.videoId);
    }
    const uploadBlob = new File([params.file], params.fileName, {type: params.contentType});
    formData.append('file', uploadBlob);

    return new Promise<{bucket: 'videos' | 'images'; path: string; publicUrl: string}>(
      (resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', '/api/storage/upload', true);
        xhr.withCredentials = true;
        xhr.setRequestHeader('X-Requested-With', 'TikTokBD');
        if (idToken) {
          xhr.setRequestHeader('Authorization', `Bearer ${idToken}`);
        }

        params.onCancelReady?.(() => {
          xhr.abort();
        });

        xhr.upload.onprogress = (event) => {
          const total = event.lengthComputable && event.total > 0 ? event.total : params.file.size;
          const loaded = Math.min(event.loaded, total);
          const pct = total > 0 ? Math.round((loaded / total) * 100) : 0;
          params.onProgress?.({
            percent: pct,
            bytesTransferred: loaded,
            totalBytes: total,
          });
        };

        xhr.onload = () => {
          let body: {bucket?: 'videos' | 'images'; path?: string; publicUrl?: string; error?: string} =
            {};
          try {
            body = JSON.parse(xhr.responseText || '{}');
          } catch {
            // Non-JSON response
          }
          if (xhr.status >= 200 && xhr.status < 300 && body.bucket && body.path && body.publicUrl) {
            params.onProgress?.({
              percent: 100,
              bytesTransferred: params.file.size,
              totalBytes: params.file.size,
            });
            resolve({
              bucket: body.bucket,
              path: body.path,
              publicUrl: body.publicUrl,
            });
            return;
          }
          if (xhr.status === 413) {
            reject(
              new Error(
                'Video file is too large for server upload proxy (HTTP 413). Keep clips under ~30MB or configure SUPABASE_SERVICE_ROLE_KEY on the server for direct 50MB signed uploads.'
              )
            );
            return;
          }
          reject(new Error(body.error || `Upload failed (HTTP ${xhr.status}).`));
        };

        xhr.onerror = () => {
          reject(new Error('Network error while uploading file to server.'));
        };

        xhr.onabort = () => {
          reject(new Error('Upload canceled.'));
        };

        xhr.send(formData);
      }
    );
  }

  // Mode A: Direct signed-URL upload to Supabase Storage
  if (!signPayload.signedUrl || !signPayload.publicUrl) {
    throw new Error('Missing signed upload URL from server.');
  }

  const formData = new FormData();
  formData.append('cacheControl', '3600');
  const uploadBlob = new File([params.file], params.fileName, {type: params.contentType});
  formData.append('', uploadBlob);

  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', signPayload.signedUrl!, true);
    xhr.setRequestHeader('x-upsert', params.kind === 'thumbnail' ? 'true' : 'false');

    params.onCancelReady?.(() => {
      xhr.abort();
    });

    xhr.upload.onprogress = (event) => {
      const total = event.lengthComputable && event.total > 0 ? event.total : params.file.size;
      const loaded = Math.min(event.loaded, total);
      const pct = total > 0 ? Math.round((loaded / total) * 100) : 0;
      params.onProgress?.({
        percent: pct,
        bytesTransferred: loaded,
        totalBytes: total,
      });
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        params.onProgress?.({
          percent: 100,
          bytesTransferred: params.file.size,
          totalBytes: params.file.size,
        });
        resolve();
        return;
      }

      let serverMsg = `HTTP ${xhr.status}`;
      try {
        const parsed = JSON.parse(xhr.responseText) as {error?: string; message?: string};
        if (parsed.message || parsed.error) {
          serverMsg = `${parsed.error ? `[${parsed.error}] ` : ''}${parsed.message || ''} (HTTP ${xhr.status})`;
        }
      } catch {
        if (xhr.responseText) serverMsg = `${xhr.responseText.slice(0, 180)} (HTTP ${xhr.status})`;
      }
      reject(new Error(`Supabase Storage rejected the upload: ${serverMsg}`));
    };

    xhr.onerror = () => {
      reject(
        new Error(
          'Network or CORS error while uploading directly to Supabase Storage. Verify SUPABASE_URL and your Supabase project status.'
        )
      );
    };

    xhr.onabort = () => {
      reject(new Error('Upload canceled.'));
    };

    xhr.send(formData);
  });

  return {
    bucket: signPayload.bucket,
    path: signPayload.path,
    publicUrl: signPayload.publicUrl,
  };
}

export async function deleteFromSupabaseStorage(
  bucket: 'videos' | 'images',
  objectPath: string
): Promise<void> {
  const idToken = await getOptionalFirebaseIdToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'TikTokBD',
  };
  if (idToken) {
    headers.Authorization = `Bearer ${idToken}`;
  }
  await fetch('/api/storage/object', {
    method: 'DELETE',
    credentials: 'include',
    headers,
    body: JSON.stringify({bucket, path: objectPath}),
  });
}

export interface BucketVideoEntry {
  path: string;
  name: string;
  userId: string;
  videoId: string;
  publicUrl: string;
  thumbnailUrl?: string;
  createdAt: string;
  size: number;
}

export async function fetchBucketVideos(): Promise<BucketVideoEntry[]> {
  try {
    const res = await fetch('/api/storage/videos');
    if (!res.ok) return [];
    const data = (await res.json()) as {videos?: BucketVideoEntry[]};
    return Array.isArray(data.videos) ? data.videos : [];
  } catch {
    return [];
  }
}

export async function resolvePlaybackUrls(
  items: Array<{
    id: string;
    userId: string;
    storagePath: string;
    videoUrl: string;
    thumbnailUrl: string;
  }>
): Promise<{
  resolved: Record<string, {videoUrl: string; thumbnailUrl: string; storagePath: string}>;
  bucketVideos: BucketVideoEntry[];
}> {
  try {
    const res = await fetch('/api/storage/resolve-playback', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({items}),
    });
    if (!res.ok) {
      return {resolved: {}, bucketVideos: []};
    }
    const data = (await res.json()) as {
      resolved?: Record<string, {videoUrl: string; thumbnailUrl: string; storagePath: string}>;
      bucketVideos?: BucketVideoEntry[];
    };
    return {
      resolved: data.resolved || {},
      bucketVideos: Array.isArray(data.bucketVideos) ? data.bucketVideos : [],
    };
  } catch {
    return {resolved: {}, bucketVideos: []};
  }
}
