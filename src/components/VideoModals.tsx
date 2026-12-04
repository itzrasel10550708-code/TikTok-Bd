import {Check, Copy, Flag, Loader2, Share2, X} from 'lucide-react';
import {useState, type FormEvent} from 'react';
import {
  editOwnVideo,
  recordVideoShare,
  submitVideoReport,
} from '../lib/firebaseService';
import type {UserProfile, VideoItem} from '../types';

const REPORT_REASONS = [
  'Spam or misleading content',
  'Harassment or hate speech',
  'Violence or dangerous acts',
  'Nudity or sexual content',
  'Copyright infringement',
  'Other inappropriate content',
];

export function ReportModal({
  video,
  currentUser,
  onClose,
  onSubmitted,
}: {
  video: VideoItem | null;
  currentUser: UserProfile | null;
  onClose: () => void;
  onSubmitted: () => void;
}) {
  const [reason, setReason] = useState(REPORT_REASONS[0]);
  const [details, setDetails] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  if (!video) return null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!video || !currentUser) return;
    setLoading(true);
    setError('');
    try {
      await submitVideoReport(video, currentUser, reason, details);
      onSubmitted();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to submit report.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full sm:max-w-md bg-white dark:bg-[#13161F] text-slate-900 dark:text-slate-100 rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Flag className="w-4 h-4 text-rose-500" />
            <h3 className="text-base font-bold">Report Video</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close report modal"
            className="min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Reporting <span className="font-semibold text-slate-800 dark:text-slate-200">"{video.title}"</span> by @{video.creator_username}
          </p>

          {error && (
            <div className="px-3.5 py-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-300 text-xs">
              {error}
            </div>
          )}

          <div className="space-y-2">
            {REPORT_REASONS.map((r) => (
              <label
                key={r}
                className={`flex items-center gap-3 px-3.5 py-2.5 rounded-xl border cursor-pointer transition-colors ${
                  reason === r
                    ? 'border-rose-500 bg-rose-50/50 dark:bg-rose-950/20'
                    : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900'
                }`}
              >
                <input
                  type="radio"
                  name="report-reason"
                  checked={reason === r}
                  onChange={() => setReason(r)}
                  className="accent-rose-600"
                />
                <span className="text-sm">{r}</span>
              </label>
            ))}
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">
              Additional context (optional)
            </label>
            <textarea
              rows={2}
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              maxLength={400}
              placeholder="Explain what violates community guidelines..."
              className="w-full p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full h-11 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-semibold text-sm flex items-center justify-center gap-2 disabled:opacity-60"
          >
            {loading && <Loader2 className="w-4 h-4 animate-spin" />}
            Submit Report
          </button>
        </form>
      </div>
    </div>
  );
}

export function ShareModal({
  video,
  viewerUid,
  onClose,
  onShared,
}: {
  video: VideoItem | null;
  viewerUid?: string;
  onClose: () => void;
  onShared: (videoId: string, sharesCount: number) => void;
}) {
  const [copied, setCopied] = useState(false);

  if (!video) return null;

  const shareUrl = `${window.location.origin}/?video=${encodeURIComponent(video.id)}`;

  async function recordShare() {
    if (!video) return;
    await recordVideoShare(video.id, viewerUid);
    onShared(video.id, video.shares_count + 1);
  }

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      await recordShare();
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback
    }
  }

  async function handleNativeShare() {
    if (!video) return;
    if (navigator.share) {
      try {
        await navigator.share({
          title: `${video.title} — TikTok BD`,
          text: `Watch @${video.creator_username} on TikTok BD`,
          url: shareUrl,
        });
        await recordShare();
        onClose();
      } catch {
        // Cancelled
      }
    } else {
      await handleCopy();
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full sm:max-w-md bg-white dark:bg-[#13161F] text-slate-900 dark:text-slate-100 rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Share2 className="w-4 h-4 text-emerald-500" />
            <h3 className="text-base font-bold">Share Video</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close share modal"
            className="min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          <p className="text-sm font-medium line-clamp-1">{video.title}</p>
          <div className="flex items-center gap-2">
            <input
              type="text"
              readOnly
              value={shareUrl}
              className="flex-1 h-11 px-3.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono-nums text-slate-600 dark:text-slate-300"
            />
            <button
              type="button"
              onClick={handleCopy}
              className="h-11 px-4 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-semibold text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
              {copied ? 'Copied' : 'Copy Link'}
            </button>
          </div>
          <button
            type="button"
            onClick={handleNativeShare}
            className="w-full h-11 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors"
          >
            <Share2 className="w-4 h-4" />
            Share via Device
          </button>
        </div>
      </div>
    </div>
  );
}

export function EditVideoModal({
  video,
  onClose,
  onSaved,
}: {
  video: VideoItem | null;
  onClose: () => void;
  onSaved: (updated: VideoItem) => void;
}) {
  const [title, setTitle] = useState(video?.title || '');
  const [description, setDescription] = useState(video?.description || '');
  const [hashtags, setHashtags] = useState(video?.hashtags || '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  if (!video) return null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!video) return;
    setSaving(true);
    setError('');
    try {
      await editOwnVideo(video.id, {title, description, hashtags});
      const tagsList = hashtags
        .split(/[\s,]+/)
        .filter(Boolean)
        .map((t) => (t.startsWith('#') ? t.toLowerCase() : `#${t.toLowerCase()}`))
        .slice(0, 8);
      onSaved({
        ...video,
        title: title.trim(),
        description: description.trim(),
        hashtags: tagsList.join(' '),
        hashtag_list: tagsList,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update video.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full sm:max-w-md bg-white dark:bg-[#13161F] text-slate-900 dark:text-slate-100 rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <h3 className="text-base font-bold">Edit Video Details</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close edit modal"
            className="min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {error && (
            <div className="px-3.5 py-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-300 text-xs">
              {error}
            </div>
          )}
          <div>
            <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">
              Title
            </label>
            <input
              type="text"
              required
              maxLength={100}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full h-11 px-3.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">
              Description
            </label>
            <textarea
              rows={3}
              maxLength={400}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">
              Hashtags
            </label>
            <input
              type="text"
              value={hashtags}
              onChange={(e) => setHashtags(e.target.value)}
              placeholder="#dhaka #bangladesh #travel"
              className="w-full h-11 px-3.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500"
            />
          </div>
          <div className="flex items-center gap-3 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 h-11 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-semibold"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="flex-1 h-11 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-60"
            >
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              Save Changes
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
