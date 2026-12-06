import {
  ChevronDown,
  ChevronUp,
  Flag,
  Heart,
  Loader2,
  MessageCircle,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Share2,
  UserCheck,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {useCallback, useEffect, useRef, useState} from 'react';
import {formatCount} from '../lib/format';
import {resolvePlaybackUrls} from '../lib/supabaseStorage';
import type {UserProfile, VideoItem} from '../types';
import {Avatar} from './Avatar';
import {CommentsPanel} from './CommentsDrawer';

interface VideoFeedProps {
  videos: VideoItem[];
  loading: boolean;
  error: string;
  feedTab: 'foryou' | 'following';
  initialVideoId?: string | null;
  currentUser: UserProfile | null;
  onChangeTab: (tab: 'foryou' | 'following') => void;
  onToggleLike: (video: VideoItem) => void;
  onToggleFollow: (creatorId: string) => void;
  onOpenShare: (video: VideoItem) => void;
  onOpenReport: (video: VideoItem) => void;
  onSelectUser: (username: string) => void;
  onSelectTag: (tag: string) => void;
  onRecordView: (videoId: string) => void;
  onCommentCountChange: (videoId: string, count: number) => void;
  onRequireAuth: () => void;
  onGoUpload: () => void;
  onRetry: () => void;
}

export function VideoFeed({
  videos,
  loading,
  error,
  feedTab,
  initialVideoId,
  currentUser,
  onChangeTab,
  onToggleLike,
  onToggleFollow,
  onOpenShare,
  onOpenReport,
  onSelectUser,
  onSelectTag,
  onRecordView,
  onCommentCountChange,
  onRequireAuth,
  onGoUpload,
  onRetry,
}: VideoFeedProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [muted, setMuted] = useState(false);
  const [needsTapForAudio, setNeedsTapForAudio] = useState(false);
  const userMutedRef = useRef(false);
  const [mobileCommentsVideo, setMobileCommentsVideo] = useState<VideoItem | null>(null);
  const viewedIdsRef = useRef<Set<string>>(new Set());
  const appliedInitialIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!initialVideoId) {
      appliedInitialIdRef.current = null;
      return;
    }
    if (videos.length === 0 || appliedInitialIdRef.current === initialVideoId) return;
    const idx = videos.findIndex((v) => v.id === initialVideoId);
    if (idx >= 0) {
      appliedInitialIdRef.current = initialVideoId;
      setActiveIndex(idx);
      const container = containerRef.current;
      const el = container?.children[idx] as HTMLElement | undefined;
      el?.scrollIntoView({behavior: 'auto'});
    }
  }, [initialVideoId, videos]);

  useEffect(() => {
    setActiveIndex(0);
    if (containerRef.current) {
      containerRef.current.scrollTop = 0;
    }
  }, [feedTab]);

  useEffect(() => {
    if (videos.length > 0 && activeIndex >= videos.length) {
      setActiveIndex(0);
    }
  }, [videos.length, activeIndex]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || videos.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio >= 0.6) {
            const idxAttr = entry.target.getAttribute('data-index');
            if (idxAttr !== null) {
              setActiveIndex(Number(idxAttr));
            }
          }
        }
      },
      {root: container, threshold: 0.6}
    );

    Array.from(container.children).forEach((child) => observer.observe(child));
    return () => observer.disconnect();
  }, [videos]);

  useEffect(() => {
    const activeVideo = videos[activeIndex];
    if (!activeVideo) return;
    const timer = setTimeout(() => {
      if (!viewedIdsRef.current.has(activeVideo.id)) {
        viewedIdsRef.current.add(activeVideo.id);
        onRecordView(activeVideo.id);
      }
    }, 700);
    return () => clearTimeout(timer);
  }, [activeIndex, videos, onRecordView]);

  const scrollToIndex = useCallback(
    (nextIdx: number) => {
      const clamped = Math.max(0, Math.min(videos.length - 1, nextIdx));
      const container = containerRef.current;
      const target = container?.children[clamped] as HTMLElement | undefined;
      if (target) {
        target.scrollIntoView({behavior: 'smooth'});
      }
    },
    [videos.length]
  );

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        scrollToIndex(activeIndex + 1);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        scrollToIndex(activeIndex - 1);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeIndex, scrollToIndex]);

  const handleToggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      userMutedRef.current = next;
      if (!next) {
        setNeedsTapForAudio(false);
      }
      return next;
    });
  }, []);

  const handleAutoplayAudioBlocked = useCallback(() => {
    if (!userMutedRef.current) {
      setNeedsTapForAudio(true);
      setMuted(true);
    }
  }, []);

  const handleUnlockAudio = useCallback(() => {
    if (userMutedRef.current) return;
    setNeedsTapForAudio(false);
    setMuted(false);
    const activeSlide = containerRef.current?.children[activeIndex] as HTMLElement | undefined;
    const vid = activeSlide?.querySelector('video');
    if (vid) {
      vid.defaultMuted = false;
      vid.muted = false;
      vid.volume = 1;
      if (vid.paused) {
        void vid.play().catch(() => {});
      }
    }
  }, [activeIndex]);

  useEffect(() => {
    if (!needsTapForAudio) return;
    function onFirstGesture(e: Event) {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-mute-toggle="true"]')) return;
      handleUnlockAudio();
    }
    window.addEventListener('pointerdown', onFirstGesture, {capture: true, passive: true});
    window.addEventListener('keydown', onFirstGesture, {capture: true, passive: true});
    return () => {
      window.removeEventListener('pointerdown', onFirstGesture, {capture: true});
      window.removeEventListener('keydown', onFirstGesture, {capture: true});
    };
  }, [needsTapForAudio, handleUnlockAudio]);

  const activeVideo = videos[activeIndex] || null;

  return (
    <div className="relative h-full w-full pb-16 lg:pb-0 flex flex-col xl:grid xl:grid-cols-[minmax(0,1fr)_360px] xl:gap-6 xl:p-5 overflow-hidden bg-black xl:bg-transparent">
      <div className="relative flex-1 h-full overflow-hidden xl:rounded-3xl bg-black xl:border xl:border-slate-200 xl:dark:border-slate-800 shadow-2xl">
        {/* Top Floating Feed Switcher */}
        <div className="absolute top-0 left-0 right-0 z-20 flex items-center justify-center pt-3 pb-6 bg-gradient-to-b from-black/75 via-black/30 to-transparent pointer-events-none">
          <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-black/45 backdrop-blur-md border border-white/10 pointer-events-auto">
            <button
              type="button"
              onClick={() => onChangeTab('following')}
              className={`px-4 py-1.5 min-h-[36px] text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                feedTab === 'following'
                  ? 'bg-white text-slate-900'
                  : 'text-white/80 hover:text-white'
              }`}
            >
              Following
            </button>
            <button
              type="button"
              onClick={() => onChangeTab('foryou')}
              className={`px-4 py-1.5 min-h-[36px] text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                feedTab === 'foryou'
                  ? 'bg-white text-slate-900'
                  : 'text-white/80 hover:text-white'
              }`}
            >
              For You
            </button>
          </div>
        </div>

        {videos.length > 1 && (
          <div className="hidden md:flex flex-col gap-2 absolute right-5 top-1/2 -translate-y-1/2 z-20 xl:right-auto xl:left-5">
            <button
              type="button"
              onClick={() => scrollToIndex(activeIndex - 1)}
              disabled={activeIndex === 0}
              aria-label="Previous video"
              className="w-11 h-11 rounded-full bg-black/50 hover:bg-black/75 border border-white/15 text-white flex items-center justify-center backdrop-blur-md transition-all disabled:opacity-30"
            >
              <ChevronUp className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => scrollToIndex(activeIndex + 1)}
              disabled={activeIndex === videos.length - 1}
              aria-label="Next video"
              className="w-11 h-11 rounded-full bg-black/50 hover:bg-black/75 border border-white/15 text-white flex items-center justify-center backdrop-blur-md transition-all disabled:opacity-30"
            >
              <ChevronDown className="w-5 h-5" />
            </button>
          </div>
        )}

        {loading ? (
          <div className="h-full w-full flex flex-col items-center justify-center text-white gap-3">
            <Loader2 className="w-7 h-7 animate-spin text-rose-500" />
            <p className="text-sm text-white/75">Loading videos...</p>
          </div>
        ) : error ? (
          <div className="h-full w-full flex flex-col items-center justify-center text-center px-6 text-white gap-3">
            <p className="text-sm text-rose-300">{error}</p>
            <button
              type="button"
              onClick={onRetry}
              className="px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-sm font-semibold"
            >
              Try Again
            </button>
          </div>
        ) : videos.length === 0 ? (
          <div className="h-full w-full flex flex-col items-center justify-center text-center px-6 text-white gap-4">
            <div className="max-w-xs space-y-2">
              <h3 className="text-lg font-bold">
                {feedTab === 'following' ? 'No videos from followed creators' : 'No videos published yet'}
              </h3>
              <p className="text-sm text-white/70">
                {feedTab === 'following'
                  ? currentUser
                    ? 'Follow creators on the For You feed or Discover page to see their latest videos here.'
                    : 'Sign in and follow creators across Bangladesh to customize your Following feed.'
                  : 'Be the first creator to upload a short video to TikTok BD.'}
              </p>
            </div>
            {feedTab === 'following' && !currentUser ? (
              <button
                type="button"
                onClick={onRequireAuth}
                className="px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-sm font-semibold"
              >
                Sign In
              </button>
            ) : feedTab === 'following' ? (
              <button
                type="button"
                onClick={() => onChangeTab('foryou')}
                className="px-5 py-2.5 rounded-xl bg-white text-slate-900 text-sm font-semibold"
              >
                Browse For You
              </button>
            ) : (
              <button
                type="button"
                onClick={onGoUpload}
                className="px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-sm font-semibold"
              >
                Upload First Video
              </button>
            )}
          </div>
        ) : (
          <div ref={containerRef} className="h-full w-full overflow-y-scroll snap-feed scroll-smooth">
            {videos.map((video, index) => (
              <VideoSlide
                key={video.id}
                video={video}
                index={index}
                isActive={index === activeIndex}
                isNext={index === activeIndex + 1}
                muted={muted}
                needsTapForAudio={needsTapForAudio}
                currentUser={currentUser}
                onToggleMute={handleToggleMute}
                onAutoplayAudioBlocked={handleAutoplayAudioBlocked}
                onUnlockAudio={handleUnlockAudio}
                onToggleLike={() => onToggleLike(video)}
                onToggleFollow={() => onToggleFollow(video.user_id)}
                onOpenComments={() => setMobileCommentsVideo(video)}
                onOpenShare={() => onOpenShare(video)}
                onOpenReport={() => onOpenReport(video)}
                onSelectUser={() => onSelectUser(video.creator_username)}
                onSelectTag={onSelectTag}
              />
            ))}
          </div>
        )}
      </div>

      {/* Desktop XL Docked Comments & Video Context Panel */}
      <div className="hidden xl:flex flex-col h-full overflow-hidden">
        {activeVideo ? (
          <CommentsPanel
            video={activeVideo}
            currentUser={currentUser}
            onRequireAuth={onRequireAuth}
            onSelectUser={onSelectUser}
            onCountChange={onCommentCountChange}
            variant="docked"
          />
        ) : (
          <div className="h-full rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#13161F] flex items-center justify-center p-6 text-center text-sm text-slate-500">
            Upload or select a video to view and post comments.
          </div>
        )}
      </div>

      {/* Mobile / Tablet Comments Sheet */}
      {mobileCommentsVideo && (
        <div
          className="xl:hidden fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMobileCommentsVideo(null);
          }}
        >
          <CommentsPanel
            video={mobileCommentsVideo}
            currentUser={currentUser}
            onRequireAuth={onRequireAuth}
            onSelectUser={(u) => {
              setMobileCommentsVideo(null);
              onSelectUser(u);
            }}
            onCountChange={onCommentCountChange}
            onClose={() => setMobileCommentsVideo(null)}
            variant="sheet"
          />
        </div>
      )}
    </div>
  );
}

interface VideoSlideProps {
  video: VideoItem;
  index: number;
  isActive: boolean;
  isNext: boolean;
  muted: boolean;
  needsTapForAudio: boolean;
  currentUser: UserProfile | null;
  onToggleMute: () => void;
  onAutoplayAudioBlocked: () => void;
  onUnlockAudio: () => void;
  onToggleLike: () => void;
  onToggleFollow: () => void;
  onOpenComments: () => void;
  onOpenShare: () => void;
  onOpenReport: () => void;
  onSelectUser: () => void;
  onSelectTag: (tag: string) => void;
}

function describeMediaError(err: MediaError | null): string {
  if (!err) return 'Video failed to load.';
  switch (err.code) {
    case 1:
      return 'Video loading was interrupted.';
    case 2:
      return 'Network error while loading video from storage.';
    case 3:
      return 'Video format could not be decoded on this browser.';
    case 4:
      return 'Video source unavailable or bucket access denied.';
    default:
      return 'Video failed to load.';
  }
}

function VideoSlide({
  video,
  index,
  isActive,
  isNext,
  muted,
  needsTapForAudio,
  currentUser,
  onToggleMute,
  onAutoplayAudioBlocked,
  onUnlockAudio,
  onToggleLike,
  onToggleFollow,
  onOpenComments,
  onOpenShare,
  onOpenReport,
  onSelectUser,
  onSelectTag,
}: VideoSlideProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const userPausedRef = useRef(false);
  const [playbackUrl, setPlaybackUrl] = useState(video.video_url);
  const [posterUrl, setPosterUrl] = useState(video.thumbnail_url);
  const [paused, setPaused] = useState(!isActive);
  const [isBuffering, setIsBuffering] = useState(false);
  const [videoError, setVideoError] = useState('');
  const [retrying, setRetrying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [showHeartBurst, setShowHeartBurst] = useState(false);
  const lastTapRef = useRef<number>(0);

  useEffect(() => {
    setPlaybackUrl(video.video_url);
    setPosterUrl(video.thumbnail_url);
    setVideoError('');
  }, [video.id, video.video_url, video.thumbnail_url]);

  const applyMobileInlineAttributes = useCallback(
    (el: HTMLVideoElement) => {
      el.defaultMuted = muted;
      el.muted = muted;
      el.volume = 1;
      el.playsInline = true;
      el.setAttribute('playsinline', '');
      el.setAttribute('webkit-playsinline', 'true');
      el.setAttribute('x5-playsinline', 'true');
    },
    [muted]
  );

  const attemptPlay = useCallback(
    (el: HTMLVideoElement) => {
      applyMobileInlineAttributes(el);
      setVideoError('');
      const playPromise = el.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise
          .then(() => {
            setPaused(false);
            setIsBuffering(false);
          })
          .catch((err: unknown) => {
            const name = err && typeof err === 'object' && 'name' in err ? String((err as {name: string}).name) : '';
            if (name === 'AbortError') return;
            if (!el.muted) {
              // Browser blocked unmuted autoplay before first interaction:
              // play muted right away and auto-unmute on first tap anywhere
              el.defaultMuted = true;
              el.muted = true;
              onAutoplayAudioBlocked();
              const mutedRetry = el.play();
              if (mutedRetry && typeof mutedRetry.catch === 'function') {
                mutedRetry
                  .then(() => {
                    setPaused(false);
                    setIsBuffering(false);
                  })
                  .catch(() => {
                    setPaused(true);
                    setIsBuffering(false);
                  });
              }
              return;
            }
            setPaused(true);
            setIsBuffering(false);
          });
      } else {
        setPaused(false);
      }
    },
    [applyMobileInlineAttributes, onAutoplayAudioBlocked]
  );

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    applyMobileInlineAttributes(el);
    if (isActive) {
      userPausedRef.current = false;
      setPaused(false);
      if (el.readyState >= 1 && el.currentTime > 0.25) {
        el.currentTime = 0;
      }
      attemptPlay(el);
    } else {
      el.pause();
      setPaused(true);
    }
  }, [isActive, playbackUrl, applyMobileInlineAttributes, attemptPlay]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    el.defaultMuted = muted;
    el.muted = muted;
    if (!muted) {
      el.volume = 1;
    }
  }, [muted]);

  function togglePlayPause() {
    const el = videoRef.current;
    if (!el) return;
    if (needsTapForAudio) {
      onUnlockAudio();
    }
    if (el.paused) {
      userPausedRef.current = false;
      attemptPlay(el);
    } else {
      userPausedRef.current = true;
      el.pause();
      setPaused(true);
    }
  }

  function handleVideoTap() {
    if (needsTapForAudio) {
      onUnlockAudio();
    }
    const now = Date.now();
    if (now - lastTapRef.current < 280) {
      setShowHeartBurst(true);
      setTimeout(() => setShowHeartBurst(false), 680);
      if (!video.is_liked) {
        onToggleLike();
      }
      lastTapRef.current = 0;
      return;
    }
    lastTapRef.current = now;
    togglePlayPause();
  }

  async function handleRetryVideo() {
    const el = videoRef.current;
    setRetrying(true);
    setVideoError('');
    setIsBuffering(true);
    try {
      const {resolved} = await resolvePlaybackUrls([
        {
          id: video.id,
          userId: video.user_id,
          storagePath: video.storage_path,
          videoUrl: playbackUrl,
          thumbnailUrl: posterUrl,
        },
      ]);
      const next = resolved[video.id];
      if (next?.videoUrl) {
        setPlaybackUrl(next.videoUrl);
      }
      if (next?.thumbnailUrl) {
        setPosterUrl(next.thumbnailUrl);
      }
      if (el) {
        el.load();
        if (isActive) {
          userPausedRef.current = false;
          attemptPlay(el);
        }
      }
    } finally {
      setRetrying(false);
    }
  }

  const tags = video.hashtag_list || [];
  const isOwnVideo = currentUser?.uid === video.user_id;

  return (
    <div
      data-index={index}
      className="snap-feed-item relative h-full w-full flex items-center justify-center bg-black overflow-hidden select-none"
    >
      <div className="relative h-full w-full max-w-[460px] mx-auto flex items-center justify-center bg-black">
        {playbackUrl ? (
          <video
            ref={videoRef}
            src={playbackUrl}
            poster={posterUrl || undefined}
            autoPlay={isActive}
            loop
            playsInline
            muted={muted}
            controlsList="nodownload"
            preload={isActive || isNext ? 'auto' : 'metadata'}
            onLoadStart={() => {
              if (isActive) setIsBuffering(true);
            }}
            onWaiting={() => {
              if (isActive) setIsBuffering(true);
            }}
            onCanPlay={(e) => {
              setIsBuffering(false);
              setVideoError('');
              const el = e.currentTarget;
              if (isActive && !userPausedRef.current && el.paused) {
                attemptPlay(el);
              }
            }}
            onPlaying={() => {
              setIsBuffering(false);
              setPaused(false);
              setVideoError('');
            }}
            onPause={() => {
              setPaused(true);
            }}
            onError={(e) => {
              setIsBuffering(false);
              setPaused(true);
              setVideoError(describeMediaError(e.currentTarget.error));
            }}
            onTimeUpdate={(e) => {
              const el = e.currentTarget;
              if (el.duration > 0) {
                setProgress((el.currentTime / el.duration) * 100);
              }
            }}
            onClick={handleVideoTap}
            className="h-full w-full object-cover cursor-pointer"
          />
        ) : (
          <div className="h-full w-full flex items-center justify-center text-white/70 text-sm px-6 text-center">
            Video URL is unavailable.
          </div>
        )}

        {isActive && isBuffering && !paused && !videoError && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <div className="w-12 h-12 rounded-full bg-black/50 backdrop-blur-sm flex items-center justify-center">
              <Loader2 className="w-6 h-6 animate-spin text-white" />
            </div>
          </div>
        )}

        {videoError && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-8 text-center bg-black/75 z-10">
            <p className="text-sm font-medium text-rose-200">{videoError}</p>
            <button
              type="button"
              disabled={retrying}
              onClick={() => void handleRetryVideo()}
              className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${retrying ? 'animate-spin' : ''}`} />
              {retrying ? 'Reloading...' : 'Retry Video'}
            </button>
          </div>
        )}

        {paused && !videoError && playbackUrl && (
          <button
            type="button"
            onClick={togglePlayPause}
            aria-label="Play video"
            className="absolute inset-0 m-auto w-16 h-16 rounded-full bg-black/55 backdrop-blur-sm text-white flex items-center justify-center pointer-events-auto"
          >
            <Play className="w-8 h-8 fill-white ml-1" />
          </button>
        )}

        {showHeartBurst && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <Heart className="w-24 h-24 text-rose-500 fill-rose-500 animate-heart-burst drop-shadow-xl" />
          </div>
        )}

        <div className="absolute inset-x-0 bottom-0 pt-24 pb-4 px-4 pr-20 bg-gradient-to-t from-black/85 via-black/40 to-transparent pointer-events-none">
          <div className="pointer-events-auto space-y-2 text-white">
            <div className="flex items-center gap-2.5 flex-wrap">
              <button
                type="button"
                onClick={onSelectUser}
                className="font-display font-bold text-sm hover:underline"
              >
                @{video.creator_username}
              </button>
              <span className="text-white/50 text-xs" aria-hidden="true">
                ·
              </span>
              <span className="text-xs text-white/75 font-mono-nums">
                {formatCount(video.views_count)} views
              </span>
              {!isOwnVideo && (
                <button
                  type="button"
                  onClick={onToggleFollow}
                  className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                    video.is_following_creator
                      ? 'bg-white/20 text-white hover:bg-white/30'
                      : 'bg-rose-600 text-white hover:bg-rose-700'
                  }`}
                >
                  {video.is_following_creator ? 'Following' : 'Follow'}
                </button>
              )}
            </div>

            <p className="text-sm font-semibold leading-snug line-clamp-2">{video.title}</p>
            {video.description && (
              <p className="text-xs text-white/80 line-clamp-2">{video.description}</p>
            )}

            {tags.length > 0 && (
              <div className="flex items-center gap-2 flex-wrap pt-0.5">
                {tags.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => onSelectTag(tag)}
                    className="text-xs font-semibold text-emerald-300 hover:text-emerald-200 hover:underline"
                  >
                    {tag}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="absolute right-2.5 bottom-5 z-10 flex flex-col items-center gap-3 text-white">
          <div className="relative mb-1">
            <button
              type="button"
              onClick={onSelectUser}
              aria-label={`View @${video.creator_username} profile`}
              className="block rounded-full ring-2 ring-white/90"
            >
              <Avatar
                src={video.creator_avatar_url}
                name={video.creator_display_name}
                size="md"
              />
            </button>
            {!isOwnVideo && (
              <button
                type="button"
                onClick={onToggleFollow}
                aria-label={video.is_following_creator ? 'Following creator' : 'Follow creator'}
                className={`absolute -bottom-2 left-1/2 -translate-x-1/2 w-6 h-6 rounded-full flex items-center justify-center shadow-md transition-colors ${
                  video.is_following_creator
                    ? 'bg-emerald-600 text-white'
                    : 'bg-rose-600 text-white hover:bg-rose-700'
                }`}
              >
                {video.is_following_creator ? (
                  <UserCheck className="w-3.5 h-3.5" />
                ) : (
                  <Plus className="w-3.5 h-3.5" />
                )}
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={onToggleLike}
            aria-label={video.is_liked ? 'Unlike video' : 'Like video'}
            className="min-w-[44px] min-h-[44px] flex flex-col items-center justify-center gap-1 active:scale-90 transition-transform"
          >
            <div className="w-11 h-11 rounded-full bg-black/40 backdrop-blur-md flex items-center justify-center">
              <Heart
                className={`w-6 h-6 transition-colors ${
                  video.is_liked ? 'text-rose-500 fill-rose-500' : 'text-white'
                }`}
              />
            </div>
            <span className="text-[11px] font-semibold font-mono-nums drop-shadow">
              {formatCount(video.likes_count)}
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenComments}
            aria-label="Open comments"
            className="min-w-[44px] min-h-[44px] flex flex-col items-center justify-center gap-1 active:scale-90 transition-transform xl:hidden"
          >
            <div className="w-11 h-11 rounded-full bg-black/40 backdrop-blur-md flex items-center justify-center">
              <MessageCircle className="w-6 h-6 text-white" />
            </div>
            <span className="text-[11px] font-semibold font-mono-nums drop-shadow">
              {formatCount(video.comments_count)}
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenShare}
            aria-label="Share video"
            className="min-w-[44px] min-h-[44px] flex flex-col items-center justify-center gap-1 active:scale-90 transition-transform"
          >
            <div className="w-11 h-11 rounded-full bg-black/40 backdrop-blur-md flex items-center justify-center">
              <Share2 className="w-5 h-5 text-white" />
            </div>
            <span className="text-[11px] font-semibold font-mono-nums drop-shadow">
              {formatCount(video.shares_count)}
            </span>
          </button>

          <button
            type="button"
            data-mute-toggle="true"
            onClick={onToggleMute}
            aria-label={muted ? 'Unmute video' : 'Mute video'}
            className="min-w-[44px] min-h-[44px] flex flex-col items-center justify-center"
          >
            <div className="w-10 h-10 rounded-full bg-black/40 backdrop-blur-md flex items-center justify-center">
              {muted ? <VolumeX className="w-4 h-4 text-white" /> : <Volume2 className="w-4 h-4 text-white" />}
            </div>
          </button>

          <button
            type="button"
            onClick={onOpenReport}
            aria-label="Report video"
            className="min-w-[44px] min-h-[44px] flex flex-col items-center justify-center"
          >
            <div className="w-10 h-10 rounded-full bg-black/40 backdrop-blur-md flex items-center justify-center text-white/80 hover:text-rose-400">
              <Flag className="w-4 h-4" />
            </div>
          </button>

          <button
            type="button"
            onClick={togglePlayPause}
            aria-label={paused ? 'Play video' : 'Pause video'}
            className="flex min-w-[44px] min-h-[44px] items-center justify-center"
          >
            <div className="w-10 h-10 rounded-full bg-black/40 backdrop-blur-md flex items-center justify-center text-white/90">
              {paused ? <Play className="w-4 h-4 fill-white ml-0.5" /> : <Pause className="w-4 h-4" />}
            </div>
          </button>
        </div>

        <div className="absolute bottom-0 left-0 right-0 h-[3px] bg-white/20 z-20">
          <div
            className="h-full bg-rose-500 transition-[width] duration-150"
            style={{width: `${progress}%`}}
          />
        </div>
      </div>
    </div>
  );
}
