import {onAuthStateChanged} from 'firebase/auth';
import {
  Compass,
  Home,
  Inbox,
  Loader2,
  Moon,
  Plus,
  Shield,
  Sun,
  User as UserIcon,
} from 'lucide-react';
import {useCallback, useEffect, useState} from 'react';
import {AdminDashboardView} from './components/AdminDashboardView';
import {AuthModal} from './components/AuthModal';
import {Avatar} from './components/Avatar';
import {DiscoverView} from './components/DiscoverView';
import {InboxView} from './components/InboxView';
import {OfflineIndicator} from './components/OfflineIndicator';
import {PWAInstallButton} from './components/PWAInstallButton';
import {ProfileView} from './components/ProfileView';
import {UploadView} from './components/UploadView';
import {VideoFeed} from './components/VideoFeed';
import {ReportModal, ShareModal} from './components/VideoModals';
import {chatClient} from './lib/chatClient';
import {auth} from './lib/firebase';
import {
  completeGoogleRedirectSignIn,
  ensureUserProfile,
  fetchChatThreads,
  fetchFeedVideos,
  fetchServerSessionUser,
  fetchVideoById,
  logoutUser,
  recordVideoView,
  subscribeChatThreads,
  subscribeNotifications,
  toggleFollowUser,
  toggleVideoLike,
} from './lib/firebaseService';
import type {ChatPartnerInfo, NotificationItem, UserProfile, VideoItem} from './types';

type NavTab = 'home' | 'discover' | 'upload' | 'inbox' | 'profile' | 'admin';

export default function App() {
  const [darkMode, setDarkMode] = useState(true);
  const [activeNav, setActiveNav] = useState<NavTab>('home');
  const [feedTab, setFeedTab] = useState<'foryou' | 'following'>('foryou');

  const [authReady, setAuthReady] = useState(false);
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const [videos, setVideos] = useState<VideoItem[]>([]);
  const [feedLoading, setFeedLoading] = useState(true);
  const [feedError, setFeedError] = useState('');
  const [focusedVideoId, setFocusedVideoId] = useState<string | null>(null);

  const [discoverTag, setDiscoverTag] = useState('');
  const [viewingUsername, setViewingUsername] = useState<string | null>(null);

  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [notifLoading, setNotifLoading] = useState(false);
  const [notifError, setNotifError] = useState('');

  const [inboxTab, setInboxTab] = useState<'messages' | 'notifications'>('messages');
  const [activeChatPartner, setActiveChatPartner] = useState<ChatPartnerInfo | null>(null);
  const [unreadMessagesCount, setUnreadMessagesCount] = useState(0);

  const [shareVideo, setShareVideo] = useState<VideoItem | null>(null);
  const [reportVideo, setReportVideo] = useState<VideoItem | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [darkMode]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const vParam = params.get('video');
    if (vParam) {
      setFocusedVideoId(vParam);
    }
  }, []);

  function showToast(msg: string) {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 3200);
  }

  // Firebase Auth + Server Session listener
  useEffect(() => {
    let active = true;
    void completeGoogleRedirectSignIn().then((redirectProfile) => {
      if (active && redirectProfile) {
        setCurrentUser(redirectProfile);
      }
    });
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      if (!active) return;
      if (fbUser) {
        try {
          const profile = await ensureUserProfile(fbUser);
          if (active) setCurrentUser(profile);
        } catch (err) {
          console.error('Failed to load Firebase user profile:', err);
          if (active) setCurrentUser(null);
        }
      } else {
        const serverUser = await fetchServerSessionUser();
        if (active) setCurrentUser(serverUser);
      }
      if (active) setAuthReady(true);
    });
    return () => {
      active = false;
      unsub();
    };
  }, []);

  const loadFeed = useCallback(async (silent = false) => {
    if (!authReady) return;
    if (!silent) {
      setFeedLoading(true);
    }
    setFeedError('');
    try {
      const list = await fetchFeedVideos(feedTab, currentUser?.uid);
      setVideos(list);
    } catch (err) {
      if (!silent) {
        setFeedError(err instanceof Error ? err.message : 'Failed to load video feed.');
      }
    } finally {
      if (!silent) {
        setFeedLoading(false);
      }
    }
  }, [authReady, feedTab, currentUser?.uid]);

  useEffect(() => {
    void loadFeed(false);
  }, [loadFeed]);

  // Attach real-time Firestore notifications listener ONLY when authReady && currentUser
  useEffect(() => {
    if (!authReady || !currentUser) {
      setNotifications([]);
      setUnreadCount(0);
      setNotifLoading(false);
      return;
    }
    setNotifLoading(true);
    setNotifError('');
    const unsub = subscribeNotifications(
      currentUser.uid,
      (items, unread) => {
        setNotifications(items);
        setUnreadCount(unread);
        setNotifLoading(false);
      },
      (err) => {
        setNotifError(err.message);
        setNotifLoading(false);
      }
    );
    return () => unsub();
  }, [authReady, currentUser?.uid]);

  // Connect real-time direct messaging WebSocket and sync unread message count
  useEffect(() => {
    if (!authReady || !currentUser) {
      chatClient.disconnect();
      setUnreadMessagesCount(0);
      setActiveChatPartner(null);
      return;
    }

    const syncUnreadCount = () => {
      fetchChatThreads(currentUser.uid)
        .then((res) => setUnreadMessagesCount(res.unreadMessagesCount))
        .catch(() => {});
    };

    chatClient.connect(currentUser.uid);
    syncUnreadCount();

    const unsubFsThreads = subscribeChatThreads(currentUser.uid, syncUnreadCount);
    const unsub = chatClient.subscribe((event) => {
      if (event.type === 'message:new') {
        if (event.message.recipient_id === currentUser.uid) {
          syncUnreadCount();
        }
      } else if (event.type === 'reconnected' || event.type === 'auth:ok') {
        syncUnreadCount();
      }
    });

    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        syncUnreadCount();
      }
    };
    document.addEventListener('visibilitychange', onVisible);

    const fallbackTimer = setInterval(() => {
      if (!chatClient.isConnected()) {
        syncUnreadCount();
      }
    }, 15000);

    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      clearInterval(fallbackTimer);
      unsubFsThreads();
      unsub();
      chatClient.disconnect();
    };
  }, [authReady, currentUser?.uid]);

  function handleAuthSuccess(user: UserProfile) {
    setCurrentUser(user);
    showToast(`Signed in as @${user.username}`);
  }

  async function handleLogout() {
    try {
      await logoutUser();
      chatClient.disconnect();
      setCurrentUser(null);
      setViewingUsername(null);
      setNotifications([]);
      setUnreadCount(0);
      setUnreadMessagesCount(0);
      setActiveChatPartner(null);
      setActiveNav('home');
      showToast('Signed out');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to sign out.');
    }
  }

  async function handleToggleLike(video: VideoItem) {
    if (!currentUser) {
      setAuthModalOpen(true);
      return;
    }
    try {
      const res = await toggleVideoLike(video, currentUser);
      setVideos((prev) =>
        prev.map((v) =>
          v.id === video.id ? {...v, is_liked: res.liked, likes_count: res.likesCount} : v
        )
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not update like.');
    }
  }

  async function handleToggleFollow(creatorId: string) {
    if (!currentUser) {
      setAuthModalOpen(true);
      return;
    }
    try {
      const res = await toggleFollowUser(creatorId, currentUser);
      setVideos((prev) =>
        prev.map((v) =>
          v.user_id === creatorId ? {...v, is_following_creator: res.following} : v
        )
      );
      setCurrentUser((prev) =>
        prev
          ? {
              ...prev,
              following_count: Math.max(0, prev.following_count + res.followersCountDelta),
            }
          : prev
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not update follow state.');
    }
  }

  const handleRecordView = useCallback(
    (videoId: string) => {
      recordVideoView(videoId, currentUser?.uid);
      if (currentUser) {
        setVideos((prev) =>
          prev.map((v) => (v.id === videoId ? {...v, views_count: v.views_count + 1} : v))
        );
      }
    },
    [currentUser]
  );

  function handleOpenVideoInFeed(video: VideoItem) {
    setFeedTab('foryou');
    setVideos((prev) => (prev.some((v) => v.id === video.id) ? prev : [video, ...prev]));
    setFocusedVideoId(video.id);
    setActiveNav('home');
  }

  async function handleOpenVideoById(videoId: string) {
    try {
      const vid = await fetchVideoById(videoId, currentUser?.uid);
      handleOpenVideoInFeed(vid);
    } catch {
      showToast('This video is no longer available.');
    }
  }

  function handleSelectUser(username: string) {
    setViewingUsername(username === currentUser?.username ? null : username);
    setActiveNav('profile');
  }

  function handleSelectTag(tag: string) {
    setDiscoverTag(tag);
    setActiveNav('discover');
  }

  function handleOpenChatWithUser(partner: ChatPartnerInfo) {
    if (!currentUser) {
      setAuthModalOpen(true);
      return;
    }
    setActiveChatPartner(partner);
    setInboxTab('messages');
    setActiveNav('inbox');
  }

  const totalInboxUnread = unreadCount + unreadMessagesCount;

  const navItems: Array<{id: NavTab; label: string; icon: typeof Home; badge?: number}> = [
    {id: 'home', label: 'Home', icon: Home},
    {id: 'discover', label: 'Discover', icon: Compass},
    {id: 'upload', label: 'Upload', icon: Plus},
    {id: 'inbox', label: 'Inbox', icon: Inbox, badge: totalInboxUnread},
    {id: 'profile', label: 'Profile', icon: UserIcon},
  ];

  if (!authReady) {
    return (
      <div className="h-[100dvh] w-full flex items-center justify-center bg-white dark:bg-[#0B0D12] text-slate-900 dark:text-slate-100">
        <Loader2 className="w-7 h-7 animate-spin text-rose-500" />
      </div>
    );
  }

  return (
    <div className="h-[100dvh] w-full flex flex-col lg:flex-row overflow-hidden bg-white dark:bg-[#0B0D12] text-slate-900 dark:text-slate-100">
      {/* Desktop Left Sidebar */}
      <aside className="hidden lg:flex flex-col w-60 shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F121A] p-4 justify-between">
        <div className="space-y-6">
          <button
            type="button"
            onClick={() => {
              setFocusedVideoId(null);
              setActiveNav('home');
            }}
            className="flex items-center gap-2.5 px-2.5 py-1.5 text-left"
          >
            <div className="w-8 h-8 rounded-xl bg-rose-600 flex items-center justify-center text-white font-display font-extrabold text-sm">
              BD
            </div>
            <span className="font-display font-extrabold text-lg tracking-tight whitespace-nowrap">
              TikTok BD
            </span>
          </button>

          <nav className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeNav === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    if (item.id === 'profile') setViewingUsername(null);
                    setActiveNav(item.id);
                  }}
                  className={`w-full h-11 px-3 rounded-xl flex items-center justify-between text-sm font-semibold transition-colors whitespace-nowrap ${
                    isActive
                      ? 'bg-rose-50 dark:bg-rose-950/35 text-rose-600 dark:text-rose-400'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                  }`}
                >
                  <span className="flex items-center gap-3">
                    <Icon className="w-5 h-5" />
                    {item.label}
                  </span>
                  {item.badge && item.badge > 0 ? (
                    <span className="px-2 py-0.5 rounded-full bg-rose-600 text-white text-[11px] font-mono-nums">
                      {item.badge}
                    </span>
                  ) : null}
                </button>
              );
            })}

            <button
              type="button"
              onClick={() => setActiveNav('admin')}
              className={`w-full h-11 px-3 rounded-xl flex items-center gap-3 text-sm font-semibold transition-colors whitespace-nowrap ${
                activeNav === 'admin'
                  ? 'bg-emerald-50 dark:bg-emerald-950/35 text-emerald-600 dark:text-emerald-400'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70'
              }`}
            >
              <Shield className="w-5 h-5" />
              Admin Console
            </button>
          </nav>
        </div>

        <div className="space-y-3 pt-4 border-t border-slate-200 dark:border-slate-800">
          <PWAInstallButton variant="sidebar" onToast={showToast} />

          <button
            type="button"
            onClick={() => setDarkMode((d) => !d)}
            className="w-full h-10 px-3 rounded-xl flex items-center justify-between text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors"
          >
            <span className="flex items-center gap-2.5">
              {darkMode ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
              {darkMode ? 'Light Mode' : 'Dark Mode'}
            </span>
          </button>

          {currentUser ? (
            <button
              type="button"
              onClick={() => {
                setViewingUsername(null);
                setActiveNav('profile');
              }}
              className="w-full flex items-center gap-2.5 p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800/70 text-left transition-colors"
            >
              <Avatar src={currentUser.avatar_url} name={currentUser.display_name} size="sm" />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold truncate">{currentUser.display_name}</p>
                <p className="text-[11px] text-slate-500 truncate">@{currentUser.username}</p>
              </div>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setAuthModalOpen(true)}
              className="w-full h-11 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold transition-colors"
            >
              Sign In
            </button>
          )}
        </div>
      </aside>

      {/* Mobile Top Bar (52px) */}
      <header className="lg:hidden h-[52px] shrink-0 px-4 flex items-center justify-between border-b border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-[#0F121A]/90 backdrop-blur-md z-30">
        <button
          type="button"
          onClick={() => setActiveNav('home')}
          className="font-display font-extrabold text-base tracking-tight whitespace-nowrap shrink-0 flex items-center gap-2"
        >
          <span className="w-6 h-6 rounded-lg bg-rose-600 text-white text-[11px] font-extrabold inline-flex items-center justify-center">
            BD
          </span>
          TikTok BD
        </button>

        <div className="flex items-center gap-1">
          <PWAInstallButton variant="topbar" onToast={showToast} />

          <button
            type="button"
            onClick={() => setDarkMode((d) => !d)}
            aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-slate-600 dark:text-slate-300"
          >
            {darkMode ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={() => setActiveNav('admin')}
            aria-label="Open admin console"
            className={`min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl ${
              activeNav === 'admin'
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            <Shield className="w-4 h-4" />
          </button>

          {currentUser ? (
            <button
              type="button"
              onClick={() => {
                setViewingUsername(null);
                setActiveNav('profile');
              }}
              aria-label="My profile"
              className="min-w-[44px] min-h-[44px] flex items-center justify-center"
            >
              <Avatar src={currentUser.avatar_url} name={currentUser.display_name} size="xs" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setAuthModalOpen(true)}
              className="px-3.5 py-1.5 min-h-[36px] rounded-lg bg-rose-600 text-white text-xs font-semibold whitespace-nowrap shrink-0"
            >
              Sign In
            </button>
          )}
        </div>
      </header>

      {/* Main Content Area */}
      <main className="flex-1 min-w-0 min-h-0 overflow-hidden relative">
        {activeNav === 'home' && (
          <VideoFeed
            videos={videos}
            loading={feedLoading}
            error={feedError}
            feedTab={feedTab}
            initialVideoId={focusedVideoId}
            currentUser={currentUser}
            onChangeTab={(tab) => {
              setFocusedVideoId(null);
              setFeedTab(tab);
            }}
            onToggleLike={handleToggleLike}
            onToggleFollow={handleToggleFollow}
            onOpenShare={(v) => setShareVideo(v)}
            onOpenReport={(v) => {
              if (!currentUser) {
                setAuthModalOpen(true);
                return;
              }
              setReportVideo(v);
            }}
            onSelectUser={handleSelectUser}
            onSelectTag={handleSelectTag}
            onRecordView={handleRecordView}
            onCommentCountChange={(vid, count) => {
              setVideos((prev) =>
                prev.map((v) => (v.id === vid ? {...v, comments_count: count} : v))
              );
            }}
            onRequireAuth={() => setAuthModalOpen(true)}
            onGoUpload={() => setActiveNav('upload')}
            onRetry={() => void loadFeed(false)}
          />
        )}

        {activeNav === 'discover' && (
          <DiscoverView
            initialTag={discoverTag}
            currentUser={currentUser}
            onOpenVideo={handleOpenVideoInFeed}
            onSelectUser={handleSelectUser}
            onToggleFollow={handleToggleFollow}
            onMessageUser={handleOpenChatWithUser}
          />
        )}

        {activeNav === 'upload' && (
          <UploadView
            currentUser={currentUser}
            onRequireAuth={() => setAuthModalOpen(true)}
            onAuthSuccess={handleAuthSuccess}
            onUploaded={(newVideo) => {
              if (newVideo.status === 'approved') {
                setFeedTab('foryou');
                setVideos((prev) => [newVideo, ...prev.filter((v) => v.id !== newVideo.id)]);
                setFocusedVideoId(newVideo.id);
              }
              void loadFeed(true);
            }}
            onOpenVideo={handleOpenVideoInFeed}
          />
        )}

        {activeNav === 'inbox' && (
          <InboxView
            currentUser={currentUser}
            notifications={notifications}
            loading={notifLoading}
            error={notifError}
            activeTab={inboxTab}
            onChangeTab={setInboxTab}
            activeChatPartner={activeChatPartner}
            onSelectChatPartner={setActiveChatPartner}
            unreadMessagesCount={unreadMessagesCount}
            onUnreadMessagesCountChange={setUnreadMessagesCount}
            onToggleFollow={handleToggleFollow}
            onRequireAuth={() => setAuthModalOpen(true)}
            onAuthSuccess={handleAuthSuccess}
            onOpenVideoId={handleOpenVideoById}
            onSelectUser={handleSelectUser}
          />
        )}

        {activeNav === 'profile' && (
          <ProfileView
            currentUser={currentUser}
            viewingUsername={viewingUsername}
            onBackToOwnProfile={() => setViewingUsername(null)}
            onSelectUser={handleSelectUser}
            onRequireAuth={() => setAuthModalOpen(true)}
            onAuthSuccess={handleAuthSuccess}
            onUserUpdated={(u) => setCurrentUser(u)}
            onLogout={handleLogout}
            onOpenVideo={handleOpenVideoInFeed}
            onToggleFollow={handleToggleFollow}
            onMessageUser={handleOpenChatWithUser}
            onOpenAdmin={() => setActiveNav('admin')}
          />
        )}

        {activeNav === 'admin' && (
          <AdminDashboardView
            currentUser={currentUser}
            onRequireAuth={() => setAuthModalOpen(true)}
            onAuthSuccess={handleAuthSuccess}
            onModerationChanged={() => void loadFeed(true)}
          />
        )}
      </main>

      {/* Mobile Fixed Bottom Navigation Bar */}
      <nav
        aria-label="Primary mobile navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 h-16 pb-safe bg-white/95 dark:bg-[#0F121A]/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 grid grid-cols-5 items-center"
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeNav === item.id;
          if (item.id === 'upload') {
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveNav('upload')}
                aria-label="Upload video"
                className="min-h-[44px] flex flex-col items-center justify-center"
              >
                <div className="w-11 h-8 rounded-xl bg-rose-600 text-white flex items-center justify-center shadow-md active:scale-95 transition-transform">
                  <Plus className="w-5 h-5" />
                </div>
                <span className="text-[10px] font-semibold mt-0.5 text-slate-700 dark:text-slate-300">
                  Upload
                </span>
              </button>
            );
          }
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                if (item.id === 'profile') setViewingUsername(null);
                setActiveNav(item.id);
              }}
              className={`min-h-[44px] relative flex flex-col items-center justify-center ${
                isActive
                  ? 'text-rose-600 dark:text-rose-400'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <div className="relative">
                <Icon className="w-[21px] h-[21px]" />
                {item.badge && item.badge > 0 ? (
                  <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-rose-600 text-white text-[10px] font-mono-nums flex items-center justify-center">
                    {item.badge > 9 ? '9+' : item.badge}
                  </span>
                ) : null}
              </div>
              <span className="text-[10px] font-semibold tracking-tight mt-0.5">{item.label}</span>
            </button>
          );
        })}
      </nav>

      <AuthModal
        isOpen={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onSuccess={handleAuthSuccess}
      />

      <ShareModal
        video={shareVideo}
        viewerUid={currentUser?.uid}
        onClose={() => setShareVideo(null)}
        onShared={(vid, sharesCount) => {
          setVideos((prev) =>
            prev.map((v) => (v.id === vid ? {...v, shares_count: sharesCount} : v))
          );
          showToast('Link copied & share recorded');
        }}
      />

      <ReportModal
        video={reportVideo}
        currentUser={currentUser}
        onClose={() => setReportVideo(null)}
        onSubmitted={() => showToast('Report submitted for moderation review')}
      />

      <OfflineIndicator />

      {toast && (
        <div className="fixed top-16 lg:top-5 right-4 z-50 px-4 py-2.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold shadow-xl">
          {toast}
        </div>
      )}
    </div>
  );
}
