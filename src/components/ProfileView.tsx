import {
  ArrowLeft,
  Camera,
  Clock,
  Edit3,
  Heart,
  Loader2,
  LogOut,
  MessageCircle,
  Play,
  Shield,
  Trash2,
  User as UserIcon,
  X,
} from 'lucide-react';
import {useEffect, useRef, useState, type ChangeEvent, type FormEvent} from 'react';
import {
  clearWatchHistory,
  deleteOwnVideo,
  fetchFollowConnections,
  fetchLikedVideos,
  fetchProfileByUsername,
  fetchWatchHistory,
  updateMyProfile,
} from '../lib/firebaseService';
import {formatCount, formatRelativeTime} from '../lib/format';
import type {ChatPartnerInfo, UserProfile, VideoItem} from '../types';
import {Avatar} from './Avatar';
import {EditVideoModal} from './VideoModals';

interface ProfileViewProps {
  currentUser: UserProfile | null;
  viewingUsername: string | null;
  onBackToOwnProfile: () => void;
  onSelectUser: (username: string) => void;
  onRequireAuth: () => void;
  onUserUpdated: (user: UserProfile) => void;
  onLogout: () => void;
  onOpenVideo: (video: VideoItem) => void;
  onToggleFollow: (userId: string) => Promise<void>;
  onMessageUser?: (partner: ChatPartnerInfo) => void;
  onOpenAdmin: () => void;
}

export function ProfileView({
  currentUser,
  viewingUsername,
  onBackToOwnProfile,
  onSelectUser,
  onRequireAuth,
  onUserUpdated,
  onLogout,
  onOpenVideo,
  onToggleFollow,
  onMessageUser,
  onOpenAdmin,
}: ProfileViewProps) {
  const targetUsername = viewingUsername || currentUser?.username || null;
  const isOwnProfile = Boolean(
    currentUser && (!viewingUsername || viewingUsername === currentUser.username)
  );

  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [videos, setVideos] = useState<VideoItem[]>([]);
  const [likedVideos, setLikedVideos] = useState<VideoItem[]>([]);
  const [historyVideos, setHistoryVideos] = useState<VideoItem[]>([]);
  const [activeTab, setActiveTab] = useState<'videos' | 'liked' | 'history'>('videos');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const [editingProfile, setEditingProfile] = useState(false);
  const [editingVideo, setEditingVideo] = useState<VideoItem | null>(null);
  const [confirmDeleteVideo, setConfirmDeleteVideo] = useState<VideoItem | null>(null);
  const [followModalType, setFollowModalType] = useState<'followers' | 'following' | null>(null);
  const [followList, setFollowList] = useState<UserProfile[]>([]);

  useEffect(() => {
    setActiveTab('videos');
  }, [targetUsername]);

  useEffect(() => {
    if (!targetUsername) {
      setProfile(null);
      setVideos([]);
      return;
    }
    let active = true;
    setLoading(true);
    setError('');
    fetchProfileByUsername(targetUsername, currentUser?.uid, currentUser?.role === 'admin')
      .then((res) => {
        if (active) {
          setProfile(res.user);
          setVideos(res.videos);
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load profile.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [targetUsername, currentUser?.uid, currentUser?.role]);

  useEffect(() => {
    if (!isOwnProfile || !currentUser) return;
    if (activeTab === 'liked') {
      fetchLikedVideos(currentUser.uid)
        .then(setLikedVideos)
        .catch(() => {});
    } else if (activeTab === 'history') {
      fetchWatchHistory(currentUser.uid)
        .then(setHistoryVideos)
        .catch(() => {});
    }
  }, [activeTab, isOwnProfile, currentUser]);

  async function openFollowModal(type: 'followers' | 'following') {
    if (!profile) return;
    setFollowModalType(type);
    try {
      const list = await fetchFollowConnections(profile.uid, type, currentUser?.uid);
      setFollowList(list);
    } catch {
      setFollowList([]);
    }
  }

  async function handleFollowToggleOnProfile() {
    if (!profile) return;
    await onToggleFollow(profile.uid);
    if (!currentUser) return;
    setProfile((prev) =>
      prev
        ? {
            ...prev,
            is_following: !prev.is_following,
            followers_count: prev.followers_count + (prev.is_following ? -1 : 1),
          }
        : prev
    );
  }

  async function handleDeleteVideo(video: VideoItem) {
    try {
      await deleteOwnVideo(video);
      setVideos((prev) => prev.filter((v) => v.id !== video.id));
      setConfirmDeleteVideo(null);
      if (profile) {
        setProfile({...profile, videos_count: Math.max(0, profile.videos_count - 1)});
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete video.');
    }
  }

  async function handleClearHistory() {
    if (!currentUser) return;
    try {
      await clearWatchHistory(currentUser.uid);
      setHistoryVideos([]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to clear watch history.');
    }
  }

  if (!targetUsername) {
    return (
      <div className="h-full flex items-center justify-center px-6 pb-20 lg:pb-6">
        <div className="max-w-md w-full p-7 rounded-3xl bg-slate-50 dark:bg-[#13161F] border border-slate-200 dark:border-slate-800 text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-rose-500/10 text-rose-500 flex items-center justify-center mx-auto">
            <UserIcon className="w-7 h-7" />
          </div>
          <h2 className="text-xl font-bold">Your TikTok BD Profile</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Sign in with Google or email to customize your profile, manage your uploaded videos, and access your watch history.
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

  if (loading) {
    return (
      <div className="h-full flex items-center justify-center">
        <Loader2 className="w-7 h-7 animate-spin text-rose-500" />
      </div>
    );
  }

  if (error || !profile) {
    return (
      <div className="h-full flex flex-col items-center justify-center gap-3 px-6 text-center">
        <p className="text-sm text-rose-500">{error || 'Profile not found.'}</p>
        {viewingUsername && (
          <button
            type="button"
            onClick={onBackToOwnProfile}
            className="px-4 py-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold"
          >
            Go Back
          </button>
        )}
      </div>
    );
  }

  const displayedVideos =
    activeTab === 'videos' ? videos : activeTab === 'liked' ? likedVideos : historyVideos;

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-6 lg:px-8 py-6 pb-24 lg:pb-8 max-w-5xl mx-auto space-y-6">
      {viewingUsername && (
        <button
          type="button"
          onClick={onBackToOwnProfile}
          className="inline-flex items-center gap-2 text-xs font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to my profile
        </button>
      )}

      <div className="p-6 rounded-3xl bg-slate-50 dark:bg-[#13161F] border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-6">
        <div className="flex items-start sm:items-center gap-5">
          <Avatar src={profile.avatar_url} name={profile.display_name} size="xl" />
          <div className="space-y-1.5 min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight truncate">
                {profile.display_name}
              </h1>
              {profile.role === 'admin' && (
                <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                  Admin
                </span>
              )}
            </div>
            <p className="text-sm text-slate-500 dark:text-slate-400">@{profile.username}</p>
            {profile.bio && (
              <p className="text-sm text-slate-700 dark:text-slate-300 max-w-lg pt-1">{profile.bio}</p>
            )}

            <div className="flex items-center gap-5 pt-2 text-sm">
              <button
                type="button"
                onClick={() => openFollowModal('following')}
                className="hover:underline text-left"
              >
                <span className="font-bold font-mono-nums">{formatCount(profile.following_count)}</span>{' '}
                <span className="text-slate-500 dark:text-slate-400 text-xs">Following</span>
              </button>
              <button
                type="button"
                onClick={() => openFollowModal('followers')}
                className="hover:underline text-left"
              >
                <span className="font-bold font-mono-nums">{formatCount(profile.followers_count)}</span>{' '}
                <span className="text-slate-500 dark:text-slate-400 text-xs">Followers</span>
              </button>
              <div>
                <span className="font-bold font-mono-nums">
                  {formatCount(profile.likes_received_count)}
                </span>{' '}
                <span className="text-slate-500 dark:text-slate-400 text-xs">Likes</span>
              </div>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {isOwnProfile ? (
            <>
              <button
                type="button"
                onClick={() => setEditingProfile(true)}
                className="h-10 px-4 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
              >
                <Edit3 className="w-3.5 h-3.5" />
                Edit Profile
              </button>
              {currentUser?.role === 'admin' && (
                <button
                  type="button"
                  onClick={onOpenAdmin}
                  className="h-10 px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold flex items-center gap-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  <Shield className="w-3.5 h-3.5 text-emerald-500" />
                  Admin
                </button>
              )}
              <button
                type="button"
                onClick={onLogout}
                aria-label="Sign out"
                className="h-10 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-rose-600 dark:text-rose-400 flex items-center gap-1.5 hover:bg-rose-50 dark:hover:bg-rose-950/30 whitespace-nowrap"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={handleFollowToggleOnProfile}
                className={`h-11 px-6 rounded-xl text-sm font-semibold transition-colors whitespace-nowrap ${
                  profile.is_following
                    ? 'bg-slate-200 dark:bg-slate-800 text-slate-900 dark:text-white'
                    : 'bg-rose-600 hover:bg-rose-700 text-white'
                }`}
              >
                {profile.is_following ? 'Following' : 'Follow'}
              </button>
              {onMessageUser && (
                <button
                  type="button"
                  onClick={() => {
                    if (!currentUser) {
                      onRequireAuth();
                      return;
                    }
                    onMessageUser({
                      uid: profile.uid,
                      username: profile.username,
                      display_name: profile.display_name,
                      avatar_url: profile.avatar_url,
                      is_following: Boolean(profile.is_following),
                    });
                  }}
                  className="h-11 px-4 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-sm font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <MessageCircle className="w-4 h-4" />
                  Message
                </button>
              )}
            </>
          )}
        </div>
      </div>

      <div className="flex items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-3">
        <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-900">
          <button
            type="button"
            onClick={() => setActiveTab('videos')}
            className={`px-4 py-1.5 min-h-[38px] rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
              activeTab === 'videos'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Videos ({videos.length})
          </button>
          {isOwnProfile && (
            <>
              <button
                type="button"
                onClick={() => setActiveTab('liked')}
                className={`px-4 py-1.5 min-h-[38px] rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                  activeTab === 'liked'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Liked
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('history')}
                className={`px-4 py-1.5 min-h-[38px] rounded-lg text-xs font-semibold transition-colors whitespace-nowrap flex items-center gap-1.5 ${
                  activeTab === 'history'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <Clock className="w-3.5 h-3.5" />
                History
              </button>
            </>
          )}
        </div>

        {isOwnProfile && activeTab === 'history' && historyVideos.length > 0 && (
          <button
            type="button"
            onClick={handleClearHistory}
            className="text-xs font-semibold text-rose-600 dark:text-rose-400 hover:underline"
          >
            Clear Watch History
          </button>
        )}
      </div>

      {displayedVideos.length === 0 ? (
        <div className="py-16 rounded-2xl border border-dashed border-slate-200 dark:border-slate-800 text-center">
          <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">
            {activeTab === 'videos'
              ? 'No videos uploaded yet'
              : activeTab === 'liked'
              ? 'No liked videos yet'
              : 'Your watch history is empty'}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {activeTab === 'history'
              ? 'Videos you watch on the feed will automatically appear here.'
              : 'Explore the feed or upload a new short video.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5">
          {displayedVideos.map((video) => (
            <div
              key={`${activeTab}-${video.id}`}
              className="group relative aspect-[9/16] rounded-2xl overflow-hidden bg-slate-900 border border-slate-200 dark:border-slate-800"
            >
              <button
                type="button"
                onClick={() => onOpenVideo(video)}
                className="w-full h-full text-left block"
              >
                {video.thumbnail_url ? (
                  <img
                    src={video.thumbnail_url}
                    alt={video.title}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                  />
                ) : (
                  <video
                    src={video.video_url}
                    muted
                    playsInline
                    preload="metadata"
                    className="w-full h-full object-cover"
                  />
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/20 to-transparent" />
                <div className="absolute bottom-0 inset-x-0 p-3 text-white space-y-1">
                  {video.status !== 'approved' && (
                    <p className="text-[11px] font-semibold text-amber-300 capitalize">
                      Status: {video.status}
                    </p>
                  )}
                  <p className="text-xs font-bold line-clamp-2">{video.title}</p>
                  <div className="flex items-center justify-between text-[11px] text-white/80 font-mono-nums">
                    <span className="inline-flex items-center gap-1">
                      <Play className="w-3 h-3" />
                      {formatCount(video.views_count)}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Heart className="w-3 h-3" />
                      {formatCount(video.likes_count)}
                    </span>
                  </div>
                  {video.watched_at && activeTab === 'history' && (
                    <p className="text-[10px] text-white/60">
                      Watched {formatRelativeTime(video.watched_at)}
                    </p>
                  )}
                </div>
              </button>

              {isOwnProfile && activeTab === 'videos' && (
                <div className="absolute top-2.5 right-2.5 flex items-center gap-1.5 z-10">
                  <button
                    type="button"
                    onClick={() => setEditingVideo(video)}
                    aria-label="Edit video"
                    className="w-9 h-9 rounded-full bg-black/65 hover:bg-black text-white flex items-center justify-center backdrop-blur-sm"
                  >
                    <Edit3 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteVideo(video)}
                    aria-label="Delete video"
                    className="w-9 h-9 rounded-full bg-black/65 hover:bg-rose-600 text-white flex items-center justify-center backdrop-blur-sm"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {editingProfile && currentUser && (
        <EditProfileModal
          user={currentUser}
          onClose={() => setEditingProfile(false)}
          onSaved={(updated) => {
            onUserUpdated(updated);
            setProfile(updated);
            setEditingProfile(false);
          }}
        />
      )}

      {editingVideo && (
        <EditVideoModal
          video={editingVideo}
          onClose={() => setEditingVideo(null)}
          onSaved={(updated) => {
            setVideos((prev) => prev.map((v) => (v.id === updated.id ? updated : v)));
            setEditingVideo(null);
          }}
        />
      )}

      {confirmDeleteVideo && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="max-w-sm w-full p-6 rounded-2xl bg-white dark:bg-[#13161F] border border-slate-200 dark:border-slate-800 space-y-4">
            <h3 className="text-base font-bold">Delete Video?</h3>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              This will permanently remove "{confirmDeleteVideo.title}" from Firestore and Supabase Storage.
            </p>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setConfirmDeleteVideo(null)}
                className="flex-1 h-10 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => handleDeleteVideo(confirmDeleteVideo)}
                className="flex-1 h-10 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {followModalType && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-0 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setFollowModalType(null);
          }}
        >
          <div className="w-full sm:max-w-md max-h-[75vh] flex flex-col bg-white dark:bg-[#13161F] rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-base font-bold capitalize">{followModalType}</h3>
              <button
                type="button"
                onClick={() => setFollowModalType(null)}
                className="min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 space-y-2">
              {followList.length === 0 ? (
                <p className="text-sm text-slate-500 text-center py-8">No users yet.</p>
              ) : (
                followList.map((u) => (
                  <button
                    key={u.uid}
                    type="button"
                    onClick={() => {
                      setFollowModalType(null);
                      onSelectUser(u.username);
                    }}
                    className="w-full flex items-center gap-3 p-2.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-900 text-left"
                  >
                    <Avatar src={u.avatar_url} name={u.display_name} size="sm" />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold truncate">{u.display_name}</p>
                      <p className="text-xs text-slate-500 truncate">@{u.username}</p>
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function EditProfileModal({
  user,
  onClose,
  onSaved,
}: {
  user: UserProfile;
  onClose: () => void;
  onSaved: (user: UserProfile) => void;
}) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [displayName, setDisplayName] = useState(user.display_name);
  const [username, setUsername] = useState(user.username);
  const [bio, setBio] = useState(user.bio);
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [avatarPreview, setAvatarPreview] = useState(user.avatar_url);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  function handleAvatarChange(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;
    if (f.size > 5 * 1024 * 1024) {
      setError('Profile photo must be under 5MB.');
      return;
    }
    setAvatarFile(f);
    setAvatarPreview(URL.createObjectURL(f));
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const updated = await updateMyProfile(user, {
        displayName,
        username,
        bio,
        avatarFile,
      });
      onSaved(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update profile.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-0 sm:p-4">
      <div className="w-full sm:max-w-md bg-white dark:bg-[#13161F] rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <h3 className="text-base font-bold">Edit Profile</h3>
          <button
            type="button"
            onClick={onClose}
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

          <div className="flex items-center gap-4">
            <Avatar src={avatarPreview} name={displayName} size="lg" />
            <div>
              <input
                ref={fileRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={handleAvatarChange}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Camera className="w-3.5 h-3.5" />
                Change Photo
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">
              Display Name
            </label>
            <input
              type="text"
              required
              maxLength={50}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full h-11 px-3.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">
              Username
            </label>
            <input
              type="text"
              required
              minLength={3}
              maxLength={24}
              value={username}
              onChange={(e) =>
                setUsername(e.target.value.replace(/[^a-zA-Z0-9_]/g, '').toLowerCase())
              }
              className="w-full h-11 px-3.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">
              Bio
            </label>
            <textarea
              rows={3}
              maxLength={220}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              className="w-full p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500"
            />
          </div>

          <button
            type="submit"
            disabled={saving}
            className="w-full h-11 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-60"
          >
            {saving && <Loader2 className="w-4 h-4 animate-spin" />}
            Save Profile
          </button>
        </form>
      </div>
    </div>
  );
}
