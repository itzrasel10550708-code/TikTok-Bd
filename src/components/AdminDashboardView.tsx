import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Eye,
  Flag,
  Loader2,
  Shield,
  Trash2,
  X,
} from 'lucide-react';
import {useCallback, useEffect, useState} from 'react';
import {BOOTSTRAP_ADMIN_EMAIL} from '../lib/firebase';
import {
  approveAllPendingVideos,
  fetchAdminOverview,
  formatFriendlyAuthError,
  loginWithGoogle,
  moderateVideoByAdmin,
  resolveReportByAdmin,
  setAutoModerateUploads,
  toggleUserBanByAdmin,
} from '../lib/firebaseService';
import {formatCount, formatRelativeTime} from '../lib/format';
import type {AdminStats, ReportItem, UserProfile, VideoItem, VideoStatus} from '../types';
import {QuickAuthActions} from './QuickAuthActions';

interface AdminDashboardViewProps {
  currentUser: UserProfile | null;
  onRequireAuth: () => void;
  onAuthSuccess?: (user: UserProfile) => void;
  onModerationChanged: () => void;
}

export function AdminDashboardView({
  currentUser,
  onRequireAuth,
  onAuthSuccess,
  onModerationChanged,
}: AdminDashboardViewProps) {
  const [tab, setTab] = useState<'moderation' | 'reports' | 'users'>('moderation');
  const [videoFilter, setVideoFilter] = useState<'all' | VideoStatus>('all');
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [videos, setVideos] = useState<VideoItem[]>([]);
  const [reports, setReports] = useState<ReportItem[]>([]);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [approvingAll, setApprovingAll] = useState(false);
  const [loadingData, setLoadingData] = useState(false);
  const [error, setError] = useState('');
  const [switchingGoogle, setSwitchingGoogle] = useState(false);
  const [previewVideo, setPreviewVideo] = useState<{url: string; title: string} | null>(null);

  const loadOverview = useCallback(async () => {
    setLoadingData(true);
    setError('');
    try {
      const res = await fetchAdminOverview();
      setStats(res.stats);
      setVideos(res.videos);
      setReports(res.reports);
      setUsers(res.users);
      if (res.autoModerateUploads) {
        setAutoModerateUploads(false).catch(() => {});
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load admin overview.');
    } finally {
      setLoadingData(false);
    }
  }, []);

  useEffect(() => {
    if (currentUser?.role === 'admin') {
      loadOverview();
    }
  }, [currentUser?.role, loadOverview]);

  async function handleModerateVideo(video: VideoItem, nextStatus: VideoStatus) {
    if (!currentUser) return;
    setError('');
    try {
      await moderateVideoByAdmin(video, nextStatus, currentUser);
      await loadOverview();
      onModerationChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to moderate video.');
    }
  }

  async function handleResolveReport(
    report: ReportItem,
    decision: 'resolved' | 'dismissed',
    removeVideo: boolean
  ) {
    if (!currentUser) return;
    setError('');
    try {
      await resolveReportByAdmin(report, decision, removeVideo, currentUser);
      await loadOverview();
      onModerationChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to resolve report.');
    }
  }

  async function handleToggleBan(userId: string, currentBanned: boolean) {
    setError('');
    try {
      await toggleUserBanByAdmin(userId, !currentBanned);
      await loadOverview();
      onModerationChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update user status.');
    }
  }

  async function handleApproveAllPending() {
    setApprovingAll(true);
    setError('');
    try {
      await approveAllPendingVideos();
      await loadOverview();
      onModerationChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to approve pending videos.');
    } finally {
      setApprovingAll(false);
    }
  }

  async function handleSwitchGoogleAccount() {
    setError('');
    setSwitchingGoogle(true);
    try {
      const profile = await loginWithGoogle(true);
      onAuthSuccess?.(profile);
    } catch (err) {
      setError(formatFriendlyAuthError(err));
    } finally {
      setSwitchingGoogle(false);
    }
  }

  if (!currentUser) {
    return (
      <div className="h-full flex items-center justify-center px-6 pb-20 lg:pb-6">
        <div className="max-w-md w-full p-7 rounded-3xl bg-slate-50 dark:bg-[#13161F] border border-slate-200 dark:border-slate-800 text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-emerald-500/10 text-emerald-500 flex items-center justify-center mx-auto">
            <Shield className="w-7 h-7" />
          </div>
          <h2 className="text-xl font-bold">Admin & Moderation Console</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Sign in with your administrator Google account ({BOOTSTRAP_ADMIN_EMAIL}) to moderate videos and reports.
          </p>
          <QuickAuthActions
            googleOnly
            googleLabel="Sign in with Google"
            secondaryLabel="Other Sign-In Options"
            onAuthSuccess={onAuthSuccess}
            onOpenEmailModal={onRequireAuth}
          />
        </div>
      </div>
    );
  }

  if (currentUser.role !== 'admin') {
    return (
      <div className="h-full flex items-center justify-center px-6 pb-20 lg:pb-6">
        <div className="max-w-md w-full p-7 rounded-3xl bg-slate-50 dark:bg-[#13161F] border border-slate-200 dark:border-slate-800 space-y-4">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-amber-500/10 text-amber-500 flex items-center justify-center shrink-0">
              <Shield className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold">Admin Access Required</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Signed in as @{currentUser.username}
              </p>
            </div>
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            Switch to the administrator Google account ({BOOTSTRAP_ADMIN_EMAIL}) to access moderation controls.
          </p>
          {error && (
            <div className="px-3.5 py-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs">
              {error}
            </div>
          )}
          <button
            type="button"
            onClick={handleSwitchGoogleAccount}
            disabled={switchingGoogle}
            className="w-full h-11 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
          >
            {switchingGoogle && <Loader2 className="w-4 h-4 animate-spin" />}
            Switch Google Account
          </button>
        </div>
      </div>
    );
  }

  const filteredVideos =
    videoFilter === 'all' ? videos : videos.filter((v) => v.status === videoFilter);

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-6 lg:px-8 py-6 pb-24 lg:pb-8 max-w-6xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Admin & Video Moderation</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Review uploaded videos, resolve community reports, and manage platform safety.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {stats && stats.pending_videos > 0 && (
            <button
              type="button"
              onClick={handleApproveAllPending}
              disabled={approvingAll}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors disabled:opacity-60"
            >
              {approvingAll ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5" />
              )}
              Approve All Pending ({stats.pending_videos})
            </button>
          )}
          <div className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-50 dark:bg-[#13161F] border border-slate-200 dark:border-slate-800 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            Uploads auto-approved
          </div>
        </div>
      </div>

      {stats && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
          <div className="p-4 rounded-2xl bg-slate-50 dark:bg-[#13161F] border border-slate-200 dark:border-slate-800">
            <p className="text-xs text-slate-500 dark:text-slate-400">Total Videos</p>
            <p className="text-2xl font-bold font-mono-nums mt-1">{formatCount(stats.total_videos)}</p>
          </div>
          <div className="p-4 rounded-2xl bg-slate-50 dark:bg-[#13161F] border border-slate-200 dark:border-slate-800">
            <p className="text-xs text-slate-500 dark:text-slate-400">Pending / Flagged</p>
            <p className="text-2xl font-bold font-mono-nums mt-1 text-amber-600 dark:text-amber-400">
              {stats.pending_videos + stats.flagged_videos}
            </p>
          </div>
          <div className="p-4 rounded-2xl bg-slate-50 dark:bg-[#13161F] border border-slate-200 dark:border-slate-800">
            <p className="text-xs text-slate-500 dark:text-slate-400">Open Reports</p>
            <p className="text-2xl font-bold font-mono-nums mt-1 text-rose-600 dark:text-rose-400">
              {stats.open_reports}
            </p>
          </div>
          <div className="p-4 rounded-2xl bg-slate-50 dark:bg-[#13161F] border border-slate-200 dark:border-slate-800">
            <p className="text-xs text-slate-500 dark:text-slate-400">Total Users</p>
            <p className="text-2xl font-bold font-mono-nums mt-1">{formatCount(stats.total_users)}</p>
          </div>
        </div>
      )}

      <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-900">
        <button
          type="button"
          onClick={() => setTab('moderation')}
          className={`px-4 py-1.5 min-h-[38px] rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
            tab === 'moderation'
              ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
              : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          Video Queue ({videos.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('reports')}
          className={`px-4 py-1.5 min-h-[38px] rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
            tab === 'reports'
              ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
              : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          Reports ({reports.filter((r) => r.status === 'open').length} open)
        </button>
        <button
          type="button"
          onClick={() => setTab('users')}
          className={`px-4 py-1.5 min-h-[38px] rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
            tab === 'users'
              ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
              : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          Users ({users.length})
        </button>
      </div>

      {loadingData ? (
        <div className="py-12 flex items-center justify-center text-slate-400">
          <Loader2 className="w-6 h-6 animate-spin text-emerald-500" />
        </div>
      ) : error ? (
        <div className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/30 text-sm text-rose-600 dark:text-rose-300">
          {error}
        </div>
      ) : tab === 'moderation' ? (
        <div className="space-y-4">
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            {(['all', 'flagged', 'pending', 'approved', 'removed'] as const).map((statusOpt) => (
              <button
                key={statusOpt}
                type="button"
                onClick={() => setVideoFilter(statusOpt)}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold capitalize whitespace-nowrap ${
                  videoFilter === statusOpt
                    ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                    : 'bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-400'
                }`}
              >
                {statusOpt}
              </button>
            ))}
          </div>

          <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#13161F] overflow-hidden">
            {filteredVideos.length === 0 ? (
              <p className="p-8 text-center text-sm text-slate-500">No videos in this queue.</p>
            ) : (
              filteredVideos.map((v) => (
                <div
                  key={v.id}
                  className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="flex items-start gap-3.5 min-w-0">
                    <button
                      type="button"
                      onClick={() => setPreviewVideo({url: v.video_url, title: v.title})}
                      className="relative w-14 h-20 rounded-xl overflow-hidden bg-black shrink-0 border border-slate-200 dark:border-slate-700 group"
                    >
                      {v.thumbnail_url ? (
                        <img
                          src={v.thumbnail_url}
                          alt={v.title}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <video src={v.video_url} muted className="w-full h-full object-cover" />
                      )}
                      <div className="absolute inset-0 bg-black/30 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                        <Eye className="w-4 h-4 text-white" />
                      </div>
                    </button>

                    <div className="min-w-0 space-y-1">
                      <p className="text-sm font-bold truncate">{v.title}</p>
                      <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 flex-wrap">
                        <span>@{v.creator_username}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-nums">{formatCount(v.views_count)} views</span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={`font-semibold capitalize ${
                            v.status === 'approved'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : v.status === 'removed'
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-amber-600 dark:text-amber-400'
                          }`}
                        >
                          {v.status}
                        </span>
                      </div>
                      {v.moderation_note && (
                        <p className="text-xs text-amber-600 dark:text-amber-400">{v.moderation_note}</p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 flex-wrap">
                    <button
                      type="button"
                      onClick={() => handleModerateVideo(v, 'approved')}
                      disabled={v.status === 'approved'}
                      className="px-3 py-2 min-h-[36px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-40"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Approve
                    </button>
                    <button
                      type="button"
                      onClick={() => handleModerateVideo(v, 'flagged')}
                      disabled={v.status === 'flagged'}
                      className="px-3 py-2 min-h-[36px] rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-40"
                    >
                      <Flag className="w-3.5 h-3.5" />
                      Flag
                    </button>
                    <button
                      type="button"
                      onClick={() => handleModerateVideo(v, 'removed')}
                      disabled={v.status === 'removed'}
                      className="px-3 py-2 min-h-[36px] rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-40"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Remove
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      ) : tab === 'reports' ? (
        <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#13161F] overflow-hidden">
          {reports.length === 0 ? (
            <p className="p-8 text-center text-sm text-slate-500">No content reports submitted yet.</p>
          ) : (
            reports.map((rep) => (
              <div
                key={rep.id}
                className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 text-xs font-semibold">
                    <AlertTriangle
                      className={`w-4 h-4 ${
                        rep.status === 'open' ? 'text-rose-500' : 'text-slate-400'
                      }`}
                    />
                    <span className="text-slate-900 dark:text-white">{rep.reason}</span>
                    <span aria-hidden="true">·</span>
                    <span className="capitalize text-slate-500">{rep.status}</span>
                  </div>
                  <p className="text-sm font-medium truncate">
                    Video: "{rep.video_title}" (@{rep.creator_username})
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Reported by @{rep.reporter_username} · {formatRelativeTime(rep.created_at)}
                    {rep.details ? ` · "${rep.details}"` : ''}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0 flex-wrap">
                  <button
                    type="button"
                    onClick={() => setPreviewVideo({url: rep.video_url, title: rep.video_title})}
                    className="px-3 py-2 min-h-[36px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    Inspect
                  </button>
                  {rep.status === 'open' && (
                    <>
                      <button
                        type="button"
                        onClick={() => handleResolveReport(rep, 'dismissed', false)}
                        className="px-3 py-2 min-h-[36px] rounded-xl bg-slate-200 dark:bg-slate-800 text-xs font-semibold"
                      >
                        Dismiss
                      </button>
                      <button
                        type="button"
                        onClick={() => handleResolveReport(rep, 'resolved', true)}
                        className="px-3 py-2 min-h-[36px] rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold"
                      >
                        Remove Video
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      ) : (
        <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#13161F] overflow-hidden">
          {users.map((u) => (
            <div key={u.uid} className="p-4 flex items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-sm font-bold">
                  <span className="truncate">{u.display_name}</span>
                  <span className="text-xs font-normal text-slate-500">@{u.username}</span>
                  {u.role === 'admin' && (
                    <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                      Admin
                    </span>
                  )}
                  {u.is_banned && (
                    <span className="text-xs font-semibold text-rose-600 dark:text-rose-400">
                      Suspended
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-mono-nums">
                  {u.videos_count} videos · {u.followers_count} followers
                </p>
              </div>
              {u.uid !== currentUser.uid && (
                <button
                  type="button"
                  onClick={() => handleToggleBan(u.uid, u.is_banned)}
                  className={`px-3.5 py-2 min-h-[36px] rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 ${
                    u.is_banned
                      ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                      : 'bg-rose-600/10 hover:bg-rose-600/20 text-rose-600 dark:text-rose-400'
                  }`}
                >
                  <Ban className="w-3.5 h-3.5" />
                  {u.is_banned ? 'Restore Account' : 'Suspend'}
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {previewVideo && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPreviewVideo(null);
          }}
        >
          <div className="w-full max-w-sm bg-black rounded-2xl overflow-hidden border border-slate-800">
            <div className="flex items-center justify-between px-4 py-3 bg-[#13161F] text-white">
              <p className="text-xs font-semibold truncate">{previewVideo.title}</p>
              <button
                type="button"
                onClick={() => setPreviewVideo(null)}
                className="p-1 text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <video src={previewVideo.url} controls autoPlay className="w-full aspect-[9/16] bg-black" />
          </div>
        </div>
      )}
    </div>
  );
}
