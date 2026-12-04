import {Heart, Loader2, MessageCircle, Play, Search, X} from 'lucide-react';
import {useEffect, useState} from 'react';
import {fetchDiscoverAndSearch} from '../lib/firebaseService';
import {formatCount} from '../lib/format';
import type {ChatPartnerInfo, UserProfile, VideoItem} from '../types';
import {Avatar} from './Avatar';

interface DiscoverViewProps {
  initialTag?: string;
  currentUser: UserProfile | null;
  onOpenVideo: (video: VideoItem) => void;
  onSelectUser: (username: string) => void;
  onToggleFollow: (userId: string) => Promise<void>;
  onMessageUser?: (partner: ChatPartnerInfo) => void;
}

export function DiscoverView({
  initialTag = '',
  currentUser,
  onOpenVideo,
  onSelectUser,
  onToggleFollow,
  onMessageUser,
}: DiscoverViewProps) {
  const [query, setQuery] = useState(initialTag);
  const [activeTag, setActiveTag] = useState(initialTag);
  const [videos, setVideos] = useState<VideoItem[]>([]);
  const [creators, setCreators] = useState<UserProfile[]>([]);
  const [hashtags, setHashtags] = useState<{tag: string; count: number}[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (initialTag) {
      setQuery(initialTag);
      setActiveTag(initialTag);
    }
  }, [initialTag]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');

    const timer = setTimeout(async () => {
      try {
        const res = await fetchDiscoverAndSearch(query, currentUser?.uid);
        if (active) {
          setVideos(res.videos);
          setCreators(res.creators);
          if (!query.trim()) {
            setHashtags(res.hashtags);
          }
        }
      } catch (err) {
        if (active) {
          setError(err instanceof Error ? err.message : 'Failed to load discover feed.');
        }
      } finally {
        if (active) setLoading(false);
      }
    }, 200);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query, currentUser?.uid]);

  async function handleFollowClick(creatorId: string) {
    await onToggleFollow(creatorId);
    if (!currentUser) return;
    setCreators((prev) =>
      prev.map((c) =>
        c.uid === creatorId
          ? {
              ...c,
              is_following: !c.is_following,
              followers_count: c.followers_count + (c.is_following ? -1 : 1),
            }
          : c
      )
    );
  }

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-6 lg:px-8 py-5 pb-24 lg:pb-8 max-w-6xl mx-auto space-y-7">
      <div className="space-y-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Discover</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Search Bangladeshi creators, trending hashtags, and short videos.
          </p>
        </div>

        <div className="relative max-w-xl">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveTag('');
            }}
            placeholder="Search creators (@username), titles, or #hashtags..."
            className="w-full h-11 pl-10 pr-10 rounded-xl bg-slate-100 dark:bg-[#13161F] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setActiveTag('');
              }}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {hashtags.length > 0 && (
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setActiveTag('');
              }}
              className={`px-3.5 py-1.5 min-h-[36px] rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                !query
                  ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                  : 'bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800'
              }`}
            >
              All Trending
            </button>
            {hashtags.map((h) => (
              <button
                key={h.tag}
                type="button"
                onClick={() => {
                  setQuery(h.tag);
                  setActiveTag(h.tag);
                }}
                className={`px-3.5 py-1.5 min-h-[36px] rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  activeTag === h.tag || query.toLowerCase() === h.tag
                    ? 'bg-rose-600 text-white'
                    : 'bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800'
                }`}
              >
                {h.tag}
              </button>
            ))}
          </div>
        )}
      </div>

      {loading ? (
        <div className="py-16 flex flex-col items-center justify-center gap-3 text-slate-500">
          <Loader2 className="w-6 h-6 animate-spin text-rose-500" />
          <span className="text-sm">Searching TikTok BD...</span>
        </div>
      ) : error ? (
        <div className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-sm text-rose-600 dark:text-rose-300">
          {error}
        </div>
      ) : (
        <>
          {creators.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold tracking-tight">
                  {query.trim() ? 'Matching Creators' : 'Creators on TikTok BD'}
                </h2>
                <span className="text-xs text-slate-500 dark:text-slate-400 font-mono-nums">
                  {creators.length} creators
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {creators.map((creator) => {
                  const isMe = currentUser?.uid === creator.uid;
                  return (
                    <div
                      key={creator.uid}
                      className="flex items-center justify-between gap-3 p-3.5 rounded-2xl bg-slate-50 dark:bg-[#13161F] border border-slate-200 dark:border-slate-800"
                    >
                      <button
                        type="button"
                        onClick={() => onSelectUser(creator.username)}
                        className="flex items-center gap-3 min-w-0 text-left flex-1"
                      >
                        <Avatar src={creator.avatar_url} name={creator.display_name} size="md" />
                        <div className="min-w-0">
                          <p className="text-sm font-bold truncate">{creator.display_name}</p>
                          <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                            @{creator.username} ·{' '}
                            <span className="font-mono-nums">
                              {formatCount(creator.followers_count)} followers
                            </span>
                          </p>
                        </div>
                      </button>
                      {!isMe && (
                        <div className="flex items-center gap-1.5 shrink-0">
                          {onMessageUser && (
                            <button
                              type="button"
                              onClick={() =>
                                onMessageUser({
                                  uid: creator.uid,
                                  username: creator.username,
                                  display_name: creator.display_name,
                                  avatar_url: creator.avatar_url,
                                  is_following: Boolean(creator.is_following),
                                })
                              }
                              aria-label={`Message @${creator.username}`}
                              title="Send message"
                              className="w-9 h-9 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center transition-colors"
                            >
                              <MessageCircle className="w-4 h-4" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleFollowClick(creator.uid)}
                            className={`px-3.5 py-2 min-h-[38px] rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                              creator.is_following
                                ? 'bg-slate-200 dark:bg-slate-800 text-slate-800 dark:text-slate-200'
                                : 'bg-rose-600 hover:bg-rose-700 text-white'
                            }`}
                          >
                            {creator.is_following ? 'Following' : 'Follow'}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold tracking-tight">
                {query.trim() ? 'Matching Videos' : 'Trending Videos'}
              </h2>
              <span className="text-xs text-slate-500 dark:text-slate-400 font-mono-nums">
                {videos.length} videos
              </span>
            </div>

            {videos.length === 0 ? (
              <div className="py-14 rounded-2xl border border-dashed border-slate-200 dark:border-slate-800 text-center">
                <p className="text-sm font-semibold text-slate-600 dark:text-slate-300">
                  {query.trim() ? `No videos found matching "${query}"` : 'No videos published yet'}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {query.trim()
                    ? 'Try another keyword or clear the search filter.'
                    : 'Uploaded videos from creators will appear here.'}
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5">
                {videos.map((video) => (
                  <button
                    key={video.id}
                    type="button"
                    onClick={() => onOpenVideo(video)}
                    className="group relative aspect-[9/16] rounded-2xl overflow-hidden bg-slate-900 text-left border border-slate-200 dark:border-slate-800 focus:outline-none focus:ring-2 focus:ring-rose-500"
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
                    <div className="absolute top-2.5 right-2.5 w-8 h-8 rounded-full bg-black/50 backdrop-blur-sm flex items-center justify-center text-white opacity-90 group-hover:bg-rose-600 transition-colors">
                      <Play className="w-3.5 h-3.5 fill-white ml-0.5" />
                    </div>
                    <div className="absolute bottom-0 inset-x-0 p-3 text-white space-y-1">
                      <p className="text-xs font-bold line-clamp-2 leading-snug">{video.title}</p>
                      <div className="flex items-center justify-between text-[11px] text-white/80">
                        <span className="truncate">@{video.creator_username}</span>
                        <span className="inline-flex items-center gap-1 font-mono-nums shrink-0">
                          <Heart className="w-3 h-3" />
                          {formatCount(video.likes_count)}
                        </span>
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
