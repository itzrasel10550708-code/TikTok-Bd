import {CheckCircle2, Film, Loader2, Play, Upload, X} from 'lucide-react';
import {useEffect, useRef, useState, type ChangeEvent, type FormEvent} from 'react';
import {uploadVideoToFirebase, type VideoUploadProgress} from '../lib/firebaseService';
import {checkSupabaseStorageStatus, type SupabaseStorageStatus} from '../lib/supabaseStorage';
import type {UserProfile, VideoItem} from '../types';

interface UploadViewProps {
  currentUser: UserProfile | null;
  onRequireAuth: () => void;
  onUploaded: (video: VideoItem) => void;
  onOpenVideo?: (video: VideoItem) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function UploadView({
  currentUser,
  onRequireAuth,
  onUploaded,
  onOpenVideo,
}: UploadViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cancelUploadRef = useRef<(() => void) | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [hashtags, setHashtags] = useState('#bangladesh #dhaka');
  const [uploading, setUploading] = useState(false);
  const [uploadState, setUploadState] = useState<VideoUploadProgress>({
    percent: 0,
    bytesTransferred: 0,
    totalBytes: 0,
    stage: '',
  });
  const [error, setError] = useState('');
  const [successVideo, setSuccessVideo] = useState<VideoItem | null>(null);
  const [storageStatus, setStorageStatus] = useState<SupabaseStorageStatus | null>(null);
  const [checkingStorage, setCheckingStorage] = useState(false);

  async function refreshStorageStatus() {
    setCheckingStorage(true);
    try {
      const next = await checkSupabaseStorageStatus();
      setStorageStatus(next);
    } catch {
      // Non-fatal check
    } finally {
      setCheckingStorage(false);
    }
  }

  useEffect(() => {
    void refreshStorageStatus();
  }, []);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  function handleFileSelect(selected: File | null) {
    setError('');
    setSuccessVideo(null);
    if (!selected) return;
    if (selected.size <= 0) {
      setError('Selected file is empty (0 bytes).');
      return;
    }
    if (selected.size > 50 * 1024 * 1024) {
      setError('Video exceeds 50MB maximum upload limit (Supabase Free Plan limit).');
      return;
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setFile(selected);
    setPreviewUrl(URL.createObjectURL(selected));
    if (!title) {
      const baseName = selected.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
      setTitle(baseName.slice(0, 80));
    }
  }

  function onInputChange(e: ChangeEvent<HTMLInputElement>) {
    handleFileSelect(e.target.files?.[0] ?? null);
  }

  function clearSelected() {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setFile(null);
    setPreviewUrl('');
    setUploadState({percent: 0, bytesTransferred: 0, totalBytes: 0, stage: ''});
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    if (!file) {
      setError('Please select a short video file first.');
      return;
    }
    if (!title.trim()) {
      setError('Please enter a title for your video.');
      return;
    }

    setUploading(true);
    setError('');
    setSuccessVideo(null);
    setUploadState({
      percent: 0,
      bytesTransferred: 0,
      totalBytes: file.size,
      stage: 'Starting upload...',
    });

    try {
      const created = await uploadVideoToFirebase(
        currentUser,
        file,
        {title, description, hashtags},
        (info) => setUploadState(info),
        (cancelFn) => {
          cancelUploadRef.current = cancelFn;
        }
      );

      setSuccessVideo(created);
      clearSelected();
      setTitle('');
      setDescription('');
      onUploaded(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      cancelUploadRef.current = null;
      setUploading(false);
    }
  }

  if (!currentUser) {
    return (
      <div className="h-full flex items-center justify-center px-6 pb-20 lg:pb-6">
        <div className="max-w-md w-full p-7 rounded-3xl bg-slate-50 dark:bg-[#13161F] border border-slate-200 dark:border-slate-800 text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-rose-500/10 text-rose-500 flex items-center justify-center mx-auto">
            <Film className="w-7 h-7" />
          </div>
          <h2 className="text-xl font-bold">Sign in to Upload Short Videos</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Sign in with Google or email to upload videos directly to Supabase Storage and share them on TikTok BD.
          </p>
          <button
            type="button"
            onClick={onRequireAuth}
            className="w-full h-12 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-semibold text-sm transition-colors"
          >
            Sign In / Register
          </button>
        </div>
      </div>
    );
  }

  if (currentUser.is_banned) {
    return (
      <div className="h-full flex items-center justify-center px-6 pb-20 lg:pb-6">
        <div className="max-w-md w-full p-7 rounded-3xl bg-slate-50 dark:bg-[#13161F] border border-slate-200 dark:border-slate-800 text-center space-y-3">
          <h2 className="text-xl font-bold text-rose-600 dark:text-rose-400">Account Suspended</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Your account has been suspended by moderation and cannot publish new videos at this time.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-6 lg:px-8 py-6 pb-24 lg:pb-8 max-w-4xl mx-auto">
      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight">Upload Short Video</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
          Share MP4, WebM, or MOV clips up to 50MB via Supabase Storage.
        </p>
      </div>

      {storageStatus &&
        (!storageStatus.configured ||
          (storageStatus.buckets && (!storageStatus.buckets.videos || !storageStatus.buckets.images)) ||
          storageStatus.error) && (
          <div className="mb-6 p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-200 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="font-semibold">Supabase Storage setup required before uploading</p>
              <button
                type="button"
                disabled={checkingStorage}
                onClick={() => void refreshStorageStatus()}
                className="px-2.5 py-1 rounded-lg border border-amber-300 dark:border-amber-700 font-semibold hover:bg-amber-100 dark:hover:bg-amber-900/40 disabled:opacity-50"
              >
                {checkingStorage ? 'Checking...' : 'Recheck'}
              </button>
            </div>
            {storageStatus.error ? (
              <p className="leading-relaxed">{storageStatus.error}</p>
            ) : (
              <p>
                Run <code className="font-mono-nums">supabase_storage.sql</code> in Supabase SQL Editor to create the{' '}
                <code className="font-mono-nums">videos</code>
                {storageStatus.buckets && !storageStatus.buckets.videos ? ' (missing)' : ''} and{' '}
                <code className="font-mono-nums">images</code>
                {storageStatus.buckets && !storageStatus.buckets.images ? ' (missing)' : ''} buckets.
              </p>
            )}
          </div>
        )}

      {successVideo && (
        <div className="mb-6 p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <div>
                <p className="text-sm font-semibold text-emerald-900 dark:text-emerald-200">
                  {successVideo.status === 'pending'
                    ? 'Uploaded! Waiting for moderation approval.'
                    : 'Video uploaded and published to TikTok BD!'}
                </p>
                <p className="text-xs text-emerald-700 dark:text-emerald-300">
                  "{successVideo.title}" is live on Supabase Storage.
                </p>
              </div>
            </div>
            {onOpenVideo && successVideo.status === 'approved' && (
              <button
                type="button"
                onClick={() => onOpenVideo(successVideo)}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Play className="w-3.5 h-3.5 fill-white" />
                Watch in Feed
              </button>
            )}
          </div>
          <video
            src={successVideo.video_url}
            controls
            playsInline
            className="w-40 aspect-[9/16] rounded-xl bg-black border border-emerald-200 dark:border-emerald-800 object-cover"
          />
        </div>
      )}

      {error && (
        <div className="mb-6 p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-sm text-rose-700 dark:text-rose-300 break-words leading-relaxed">
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="grid grid-cols-1 md:grid-cols-[280px_minmax(0,1fr)] gap-6">
        <div className="space-y-3">
          <input
            ref={fileInputRef}
            type="file"
            accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov,.m4v"
            onChange={onInputChange}
            className="hidden"
          />

          {previewUrl ? (
            <div className="relative aspect-[9/16] rounded-2xl overflow-hidden bg-black border border-slate-200 dark:border-slate-800">
              <video src={previewUrl} controls playsInline className="w-full h-full object-cover" />
              <button
                type="button"
                disabled={uploading}
                onClick={clearSelected}
                aria-label="Remove selected video"
                className="absolute top-3 right-3 w-10 h-10 rounded-full bg-black/70 text-white flex items-center justify-center hover:bg-black disabled:opacity-40"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                handleFileSelect(e.dataTransfer.files?.[0] ?? null);
              }}
              className="w-full aspect-[9/16] rounded-2xl border-2 border-dashed border-slate-300 dark:border-slate-700 hover:border-rose-500 dark:hover:border-rose-500 bg-slate-50 dark:bg-[#13161F] flex flex-col items-center justify-center p-6 text-center gap-3 transition-colors"
            >
              <div className="w-12 h-12 rounded-2xl bg-rose-500/10 text-rose-500 flex items-center justify-center">
                <Upload className="w-6 h-6" />
              </div>
              <div>
                <p className="text-sm font-bold">Select video from device</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  MP4, WebM, or MOV · Vertical 9:16 recommended
                </p>
              </div>
              <span className="px-4 py-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold">
                Choose File
              </span>
            </button>
          )}
        </div>

        <div className="p-5 sm:p-6 rounded-2xl bg-slate-50 dark:bg-[#13161F] border border-slate-200 dark:border-slate-800 space-y-5 self-start">
          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
              Video Title *
            </label>
            <input
              type="text"
              required
              maxLength={100}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Give your short video a clear title"
              className="w-full h-11 px-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
              Caption & Story
            </label>
            <textarea
              rows={4}
              maxLength={400}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Tell viewers where this was filmed or what is happening..."
              className="w-full p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
              Hashtags
            </label>
            <input
              type="text"
              value={hashtags}
              onChange={(e) => setHashtags(e.target.value)}
              placeholder="#dhaka #bangladesh #cricket #food"
              className="w-full h-11 px-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500"
            />
          </div>

          {uploading && (
            <div className="space-y-2 p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <div className="flex items-center justify-between gap-2 text-xs font-medium">
                <span className="truncate">{uploadState.stage || 'Uploading...'}</span>
                <span className="font-mono-nums shrink-0">{uploadState.percent}%</span>
              </div>
              <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-rose-600 transition-all duration-150"
                  style={{width: `${uploadState.percent}%`}}
                />
              </div>
              <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 font-mono-nums">
                <span>
                  {formatBytes(uploadState.bytesTransferred)} / {formatBytes(uploadState.totalBytes)}
                </span>
                <button
                  type="button"
                  onClick={() => cancelUploadRef.current?.()}
                  className="text-rose-600 dark:text-rose-400 font-semibold hover:underline"
                >
                  Cancel upload
                </button>
              </div>
            </div>
          )}

          <div className="flex items-center gap-3 pt-1">
            {file && (
              <button
                type="button"
                disabled={uploading}
                onClick={clearSelected}
                className="h-12 px-5 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-semibold disabled:opacity-50"
              >
                Reset
              </button>
            )}
            <button
              type="submit"
              disabled={uploading || !file}
              className="flex-1 h-12 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
            >
              {uploading && <Loader2 className="w-4 h-4 animate-spin" />}
              {uploading ? `Uploading (${uploadState.percent}%)...` : 'Publish Video'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
