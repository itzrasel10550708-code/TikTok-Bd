import {
  ArrowLeft,
  Bell,
  Check,
  CheckCheck,
  Heart,
  Loader2,
  MessageCircle,
  Search,
  Send,
  ShieldAlert,
  UserPlus,
  X,
} from 'lucide-react';
import {useCallback, useEffect, useRef, useState, type FormEvent} from 'react';
import {chatClient} from '../lib/chatClient';
import {
  fetchChatMessages,
  fetchChatThreads,
  fetchDiscoverAndSearch,
  isServerUserUid,
  markAllNotificationsRead,
  markChatThreadRead,
  markNotificationRead,
  sendDirectMessage,
  subscribeChatThreadMessages,
  subscribeChatThreads,
} from '../lib/firebaseService';
import {formatRelativeTime} from '../lib/format';
import type {
  ChatPartnerInfo,
  ChatThreadSummary,
  DirectMessage,
  NotificationItem,
  UserProfile,
} from '../types';
import {Avatar} from './Avatar';

interface InboxViewProps {
  currentUser: UserProfile | null;
  notifications: NotificationItem[];
  loading: boolean;
  error: string;
  activeTab: 'messages' | 'notifications';
  onChangeTab: (tab: 'messages' | 'notifications') => void;
  activeChatPartner: ChatPartnerInfo | null;
  onSelectChatPartner: (partner: ChatPartnerInfo | null) => void;
  unreadMessagesCount: number;
  onUnreadMessagesCountChange: (count: number) => void;
  onToggleFollow: (userId: string) => Promise<void>;
  onRequireAuth: () => void;
  onOpenVideoId: (videoId: string) => void;
  onSelectUser: (username: string) => void;
}

export function InboxView({
  currentUser,
  notifications,
  loading,
  error,
  activeTab,
  onChangeTab,
  activeChatPartner,
  onSelectChatPartner,
  unreadMessagesCount,
  onUnreadMessagesCountChange,
  onRequireAuth,
  onOpenVideoId,
  onSelectUser,
}: InboxViewProps) {
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [marking, setMarking] = useState(false);

  const [threads, setThreads] = useState<ChatThreadSummary[]>([]);
  const [followingPartners, setFollowingPartners] = useState<ChatPartnerInfo[]>([]);
  const [threadsLoading, setThreadsLoading] = useState(false);
  const [threadsError, setThreadsError] = useState('');

  const [messages, setMessages] = useState<DirectMessage[]>([]);
  const [threadPartner, setThreadPartner] = useState<ChatPartnerInfo | null>(activeChatPartner);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [chatError, setChatError] = useState('');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [partnerTyping, setPartnerTyping] = useState(false);

  const [creatorSearch, setCreatorSearch] = useState('');
  const [directoryCreators, setDirectoryCreators] = useState<UserProfile[]>([]);
  const [directoryLoading, setDirectoryLoading] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const typingClearTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activePartnerUidRef = useRef<string | null>(activeChatPartner?.uid ?? null);

  useEffect(() => {
    activePartnerUidRef.current = activeChatPartner?.uid ?? null;
    if (activeChatPartner) {
      setThreadPartner(activeChatPartner);
    }
    setPartnerTyping(false);
    setChatError('');
  }, [activeChatPartner]);

  const loadThreads = useCallback(
    async (silent = false) => {
      if (!currentUser) return;
      if (!silent) setThreadsLoading(true);
      try {
        const res = await fetchChatThreads(currentUser.uid);
        setThreads(res.threads);
        setFollowingPartners(res.followingPartners);
        onUnreadMessagesCountChange(res.unreadMessagesCount);
        setThreadsError('');
      } catch (err) {
        if (!silent) {
          setThreadsError(err instanceof Error ? err.message : 'Failed to load messages.');
        }
      } finally {
        if (!silent) setThreadsLoading(false);
      }
    },
    [currentUser?.uid, onUnreadMessagesCountChange]
  );

  const loadActiveThread = useCallback(
    async (partnerUid: string, silent = false) => {
      if (!currentUser) return;
      if (!silent) setMessagesLoading(true);
      try {
        const res = await fetchChatMessages(partnerUid);
        if (activePartnerUidRef.current !== partnerUid) return;
        setThreadPartner(res.partner);
        setMessages(res.messages);
        setChatError('');
        setThreads((prev) =>
          prev.map((t) =>
            t.partner.uid === partnerUid ? {...t, unread_count: 0} : t
          )
        );
        void loadThreads(true);
      } catch (err) {
        if (!silent) {
          setChatError(err instanceof Error ? err.message : 'Failed to open chat.');
        }
      } finally {
        if (!silent) setMessagesLoading(false);
      }
    },
    [currentUser?.uid, loadThreads]
  );

  useEffect(() => {
    if (!currentUser) {
      setThreads([]);
      setFollowingPartners([]);
      setMessages([]);
      return;
    }
    void loadThreads(false);
  }, [currentUser?.uid, activeTab, loadThreads]);

  useEffect(() => {
    if (!currentUser || !activeChatPartner) {
      setMessages([]);
      return;
    }
    void loadActiveThread(activeChatPartner.uid, false);
  }, [currentUser?.uid, activeChatPartner?.uid, loadActiveThread]);

  // Auto-scroll when messages arrive
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({behavior: 'smooth'});
  }, [messages.length, partnerTyping]);

  // Real-time WebSocket subscription inside Inbox
  useEffect(() => {
    if (!currentUser) return;
    const unsub = chatClient.subscribe((event) => {
      if (event.type === 'message:new') {
        const msg = event.message;
        const partnerUid =
          msg.sender_id === currentUser.uid ? msg.recipient_id : msg.sender_id;

        if (activePartnerUidRef.current === partnerUid) {
          setMessages((prev) =>
            prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]
          );
          setPartnerTyping(false);
          if (msg.recipient_id === currentUser.uid) {
            void markChatThreadRead(partnerUid).catch(() => {});
          }
        }
        void loadThreads(true);
      } else if (event.type === 'messages:read') {
        const partnerUid = activePartnerUidRef.current;
        if (partnerUid && event.readerUid === partnerUid) {
          setMessages((prev) =>
            prev.map((m) =>
              m.sender_id === currentUser.uid ? {...m, is_read: true} : m
            )
          );
        }
      } else if (event.type === 'typing') {
        if (activePartnerUidRef.current === event.fromUid) {
          setPartnerTyping(true);
          if (typingClearTimer.current) clearTimeout(typingClearTimer.current);
          typingClearTimer.current = setTimeout(() => {
            setPartnerTyping(false);
          }, 3000);
        }
      } else if (event.type === 'reconnected') {
        void loadThreads(true);
        if (activePartnerUidRef.current) {
          void loadActiveThread(activePartnerUidRef.current, true);
        }
      }
    });

    return () => {
      unsub();
      if (typingClearTimer.current) clearTimeout(typingClearTimer.current);
    };
  }, [currentUser?.uid, loadThreads, loadActiveThread]);

  // Real-time Cloud Firestore DM subscriptions (works natively on Vercel & mobile)
  useEffect(() => {
    if (!currentUser) return;
    const unsubThreads = subscribeChatThreads(currentUser.uid, () => {
      void loadThreads(true);
    });
    return () => unsubThreads();
  }, [currentUser?.uid, loadThreads]);

  useEffect(() => {
    if (!currentUser || !activeChatPartner) return;
    const partnerUid = activeChatPartner.uid;
    const unsubMsgs = subscribeChatThreadMessages(currentUser.uid, partnerUid, () => {
      void loadActiveThread(partnerUid, true);
    });
    return () => unsubMsgs();
  }, [currentUser?.uid, activeChatPartner?.uid, loadActiveThread]);

  // Graceful fallback sync when WebSocket is unavailable (e.g. serverless Vercel)
  // Covers both server-only sessions and mixed Firebase <-> srv_* conversations
  useEffect(() => {
    if (!currentUser || activeTab !== 'messages') return;
    const timer = setInterval(() => {
      if (chatClient.isConnected()) return;
      const partnerUid = activePartnerUidRef.current;
      if (isServerUserUid(currentUser.uid) || (partnerUid && isServerUserUid(partnerUid))) {
        void loadThreads(true);
        if (partnerUid) {
          void loadActiveThread(partnerUid, true);
        }
      } else {
        void loadThreads(true);
      }
    }, 5000);
    return () => clearInterval(timer);
  }, [currentUser?.uid, activeTab, loadThreads, loadActiveThread]);

  // Load people directory inside Messages so newly registered users can find & follow creators
  useEffect(() => {
    if (!currentUser || activeTab !== 'messages') {
      setDirectoryCreators([]);
      return;
    }
    let active = true;
    setDirectoryLoading(true);
    const timer = setTimeout(async () => {
      try {
        const res = await fetchDiscoverAndSearch(creatorSearch, currentUser.uid);
        if (active) {
          setDirectoryCreators(res.creators.filter((c) => c.uid !== currentUser.uid));
        }
      } catch {
        // Keep existing list on transient error
      } finally {
        if (active) setDirectoryLoading(false);
      }
    }, 180);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [currentUser?.uid, activeTab, creatorSearch]);

  if (!currentUser) {
    return (
      <div className="h-full flex items-center justify-center px-6 pb-20 lg:pb-6">
        <div className="max-w-md w-full p-7 rounded-3xl bg-slate-50 dark:bg-[#13161F] border border-slate-200 dark:border-slate-800 text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-rose-500/10 text-rose-500 flex items-center justify-center mx-auto">
            <MessageCircle className="w-7 h-7" />
          </div>
          <h2 className="text-xl font-bold">Messages & Activity</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Sign in to chat directly with anyone on TikTok BD and get real-time notifications.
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

  const displayedNotifs =
    filter === 'unread' ? notifications.filter((n) => !n.is_read) : notifications;
  const unreadNotifsCount = notifications.filter((n) => !n.is_read).length;

  async function handleMarkAllRead() {
    if (!currentUser) return;
    setMarking(true);
    try {
      const unreadIds = notifications.filter((n) => !n.is_read).map((n) => n.id);
      await markAllNotificationsRead(currentUser.uid, unreadIds);
    } finally {
      setMarking(false);
    }
  }

  async function handleClickNotification(notif: NotificationItem) {
    if (!currentUser) return;
    if (!notif.is_read) {
      markNotificationRead(currentUser.uid, notif.id).catch(() => {});
    }
    if (notif.video_id) {
      onOpenVideoId(notif.video_id);
    } else if (notif.actor_username) {
      onSelectUser(notif.actor_username);
    }
  }

  async function handleSendMessage(e: FormEvent) {
    e.preventDefault();
    if (!activeChatPartner || !currentUser) return;
    const text = draft.trim();
    if (!text || sending) return;

    setSending(true);
    setChatError('');
    try {
      const sent = await sendDirectMessage(activeChatPartner.uid, text);
      setDraft('');
      setMessages((prev) => (prev.some((m) => m.id === sent.id) ? prev : [...prev, sent]));
      void loadThreads(true);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Failed to send message.');
    } finally {
      setSending(false);
    }
  }

  function handleOpenCreatorChat(creator: UserProfile) {
    if (!currentUser) return;
    setThreadsError('');
    onSelectChatPartner({
      uid: creator.uid,
      username: creator.username,
      display_name: creator.display_name,
      avatar_url: creator.avatar_url,
      is_following: Boolean(creator.is_following),
    });
  }

  function renderIcon(type: NotificationItem['type']) {
    switch (type) {
      case 'like':
        return <Heart className="w-4 h-4 text-rose-500 fill-rose-500" />;
      case 'comment':
      case 'reply':
        return <MessageCircle className="w-4 h-4 text-sky-500" />;
      case 'follow':
        return <UserPlus className="w-4 h-4 text-emerald-500" />;
      case 'moderation':
        return <ShieldAlert className="w-4 h-4 text-amber-500" />;
      default:
        return <Bell className="w-4 h-4 text-slate-500" />;
    }
  }

  const threadPartnerIds = new Set(threads.map((t) => t.partner.uid));
  const quickStartFollowing = followingPartners.filter((p) => !threadPartnerIds.has(p.uid));

  return (
    <div className="h-full flex flex-col px-4 sm:px-6 lg:px-8 pt-5 pb-20 lg:pb-6 max-w-5xl mx-auto w-full min-h-0">
      <div className="flex flex-wrap items-center justify-between gap-3 shrink-0 mb-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Inbox</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Direct messages with anyone on TikTok BD and account activity.
          </p>
        </div>

        <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-900">
          <button
            type="button"
            onClick={() => onChangeTab('messages')}
            className={`px-4 py-1.5 min-h-[38px] rounded-lg text-xs font-semibold transition-colors flex items-center gap-2 whitespace-nowrap ${
              activeTab === 'messages'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            <MessageCircle className="w-3.5 h-3.5" />
            Messages
            {unreadMessagesCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-mono-nums">
                {unreadMessagesCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => onChangeTab('notifications')}
            className={`px-4 py-1.5 min-h-[38px] rounded-lg text-xs font-semibold transition-colors flex items-center gap-2 whitespace-nowrap ${
              activeTab === 'notifications'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            <Bell className="w-3.5 h-3.5" />
            Notifications
            {unreadNotifsCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-mono-nums">
                {unreadNotifsCount}
              </span>
            )}
          </button>
        </div>
      </div>

      {activeTab === 'messages' ? (
        <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-12 gap-4">
          {/* Conversations List Pane */}
          <div
            className={`md:col-span-5 lg:col-span-4 flex flex-col min-h-0 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#13161F] overflow-hidden ${
              activeChatPartner ? 'hidden md:flex' : 'flex'
            }`}
          >
            <div className="p-3 border-b border-slate-200 dark:border-slate-800 shrink-0">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={creatorSearch}
                  onChange={(e) => setCreatorSearch(e.target.value)}
                  placeholder="Search people (@username) to message..."
                  className="w-full h-9 pl-9 pr-8 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs focus:outline-none focus:ring-2 focus:ring-rose-500"
                />
                {creatorSearch && (
                  <button
                    type="button"
                    onClick={() => setCreatorSearch('')}
                    aria-label="Clear people search"
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-white"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {followingPartners.length > 0 && !creatorSearch.trim() && (
              <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 shrink-0">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2.5">
                  Following · Tap to Chat
                </p>
                <div className="flex items-center gap-3 overflow-x-auto pb-1">
                  {followingPartners.map((partner) => {
                    const isSelected = activeChatPartner?.uid === partner.uid;
                    return (
                      <button
                        key={partner.uid}
                        type="button"
                        onClick={() => onSelectChatPartner(partner)}
                        className={`flex flex-col items-center gap-1 shrink-0 w-14 group ${
                          isSelected ? 'opacity-100' : 'opacity-85 hover:opacity-100'
                        }`}
                      >
                        <div
                          className={`rounded-full p-0.5 ${
                            isSelected ? 'ring-2 ring-rose-500' : ''
                          }`}
                        >
                          <Avatar src={partner.avatar_url} name={partner.display_name} size="md" />
                        </div>
                        <span className="text-[11px] font-medium truncate w-full text-center">
                          {partner.display_name.split(' ')[0]}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/80">
              {threadsLoading && !creatorSearch.trim() ? (
                <div className="py-12 flex items-center justify-center">
                  <Loader2 className="w-5 h-5 animate-spin text-rose-500" />
                </div>
              ) : threadsError ? (
                <div className="p-4 text-xs text-rose-500">{threadsError}</div>
              ) : creatorSearch.trim() ? (
                <div>
                  <div className="px-4 py-2 bg-slate-50 dark:bg-slate-900/60 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Search Results
                  </div>
                  {directoryLoading ? (
                    <div className="py-10 flex items-center justify-center">
                      <Loader2 className="w-5 h-5 animate-spin text-rose-500" />
                    </div>
                  ) : directoryCreators.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                      No accounts found matching "{creatorSearch.trim()}".
                    </div>
                  ) : (
                    directoryCreators.map((creator) => (
                      <div
                        key={creator.uid}
                        className="flex items-center justify-between gap-2.5 px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-900/60"
                      >
                        <button
                          type="button"
                          onClick={() =>
                            onSelectChatPartner({
                              uid: creator.uid,
                              username: creator.username,
                              display_name: creator.display_name,
                              avatar_url: creator.avatar_url,
                              is_following: Boolean(creator.is_following),
                            })
                          }
                          className="flex items-center gap-3 min-w-0 flex-1 text-left"
                        >
                          <Avatar src={creator.avatar_url} name={creator.display_name} size="sm" />
                          <div className="min-w-0">
                            <p className="text-sm font-bold truncate">{creator.display_name}</p>
                            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                              @{creator.username}
                            </p>
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleOpenCreatorChat(creator)}
                          className="h-8 px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold flex items-center gap-1.5 shrink-0 whitespace-nowrap transition-colors"
                        >
                          Message
                        </button>
                      </div>
                    ))
                  )}
                </div>
              ) : (
                <>
                  {threads.map((thread) => {
                    const isSelected = activeChatPartner?.uid === thread.partner.uid;
                    return (
                      <button
                        key={thread.thread_id}
                        type="button"
                        onClick={() => onSelectChatPartner(thread.partner)}
                        className={`w-full flex items-center gap-3 px-4 py-3.5 text-left transition-colors hover:bg-slate-50 dark:hover:bg-slate-900/70 ${
                          isSelected ? 'bg-rose-50/70 dark:bg-rose-950/25' : ''
                        }`}
                      >
                        <Avatar
                          src={thread.partner.avatar_url}
                          name={thread.partner.display_name}
                          size="md"
                        />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-sm font-bold truncate">
                              {thread.partner.display_name}
                            </p>
                            <span className="text-[11px] text-slate-400 shrink-0">
                              {formatRelativeTime(thread.last_message_at)}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2 mt-0.5">
                            <p
                              className={`text-xs truncate ${
                                thread.unread_count > 0
                                  ? 'font-semibold text-slate-900 dark:text-white'
                                  : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {thread.last_sender_id === currentUser.uid ? 'You: ' : ''}
                              {thread.last_message}
                            </p>
                            {thread.unread_count > 0 && (
                              <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-mono-nums flex items-center justify-center shrink-0">
                                {thread.unread_count}
                              </span>
                            )}
                          </div>
                        </div>
                      </button>
                    );
                  })}

                  {threads.length === 0 &&
                    quickStartFollowing.map((partner) => (
                      <button
                        key={partner.uid}
                        type="button"
                        onClick={() => onSelectChatPartner(partner)}
                        className="w-full flex items-center gap-3 px-4 py-3.5 text-left hover:bg-slate-50 dark:hover:bg-slate-900/70"
                      >
                        <Avatar src={partner.avatar_url} name={partner.display_name} size="md" />
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-bold truncate">{partner.display_name}</p>
                          <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                            @{partner.username} · Tap to start chatting
                          </p>
                        </div>
                      </button>
                    ))}

                  {directoryCreators.filter((c) => !threadPartnerIds.has(c.uid)).length > 0 ? (
                    <div>
                      <div className="px-4 py-2 bg-slate-50 dark:bg-slate-900/60 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        People on TikTok BD · Tap to Message
                      </div>
                      {directoryCreators
                        .filter((c) => !threadPartnerIds.has(c.uid))
                        .slice(0, 20)
                        .map((creator) => (
                          <div
                            key={creator.uid}
                            className="flex items-center justify-between gap-2.5 px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-900/60"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                onSelectChatPartner({
                                  uid: creator.uid,
                                  username: creator.username,
                                  display_name: creator.display_name,
                                  avatar_url: creator.avatar_url,
                                  is_following: Boolean(creator.is_following),
                                })
                              }
                              className="flex items-center gap-3 min-w-0 flex-1 text-left"
                            >
                              <Avatar
                                src={creator.avatar_url}
                                name={creator.display_name}
                                size="sm"
                              />
                              <div className="min-w-0">
                                <p className="text-sm font-bold truncate">{creator.display_name}</p>
                                <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                                  @{creator.username}
                                </p>
                              </div>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOpenCreatorChat(creator)}
                              className="h-8 px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold flex items-center gap-1.5 shrink-0 whitespace-nowrap transition-colors"
                            >
                              Message
                            </button>
                          </div>
                        ))}
                    </div>
                  ) : (
                    threads.length === 0 &&
                    quickStartFollowing.length === 0 && (
                      <div className="p-6 text-center space-y-2 my-auto">
                        <MessageCircle className="w-8 h-8 mx-auto text-slate-400" />
                        <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                          No messages yet
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                          Search any user above or tap Message on any profile to start chatting right away.
                        </p>
                      </div>
                    )
                  )}
                </>
              )}
            </div>
          </div>

          {/* Active Chat Thread Pane */}
          <div
            className={`md:col-span-7 lg:col-span-8 flex flex-col min-h-0 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#13161F] overflow-hidden ${
              activeChatPartner ? 'flex' : 'hidden md:flex'
            }`}
          >
            {!activeChatPartner ? (
              <div className="flex-1 flex flex-col items-center justify-center text-center p-8 space-y-3">
                <div className="w-14 h-14 rounded-2xl bg-slate-100 dark:bg-slate-800/80 flex items-center justify-center text-slate-500">
                  <MessageCircle className="w-7 h-7" />
                </div>
                <h3 className="text-base font-bold">Select a conversation</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs leading-relaxed">
                  Pick anyone from the left list, search by username, or tap Message on any profile to start chatting.
                </p>
              </div>
            ) : (
              <>
                {/* Chat Header */}
                <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
                  <div className="flex items-center gap-3 min-w-0">
                    <button
                      type="button"
                      onClick={() => onSelectChatPartner(null)}
                      aria-label="Back to conversations"
                      className="md:hidden min-w-[40px] min-h-[40px] -ml-1.5 rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <ArrowLeft className="w-5 h-5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const uname = threadPartner?.username || activeChatPartner.username;
                        if (uname) onSelectUser(uname);
                      }}
                      className="flex items-center gap-2.5 min-w-0 text-left hover:opacity-85"
                    >
                      <Avatar
                        src={threadPartner?.avatar_url || activeChatPartner.avatar_url}
                        name={threadPartner?.display_name || activeChatPartner.display_name}
                        size="sm"
                      />
                      <div className="min-w-0">
                        <p className="text-sm font-bold truncate">
                          {threadPartner?.display_name || activeChatPartner.display_name}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {partnerTyping
                            ? 'Typing...'
                            : `@${threadPartner?.username || activeChatPartner.username}`}
                        </p>
                      </div>
                    </button>
                  </div>

                  {threadPartner?.is_following && (
                    <span className="text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 shrink-0">
                      Following
                    </span>
                  )}
                </div>

                {/* Messages Scroll Container */}
                <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-slate-50/50 dark:bg-[#0D1017]">
                  {messagesLoading ? (
                    <div className="h-full flex items-center justify-center">
                      <Loader2 className="w-5 h-5 animate-spin text-rose-500" />
                    </div>
                  ) : messages.length === 0 ? (
                    <div className="h-full flex flex-col items-center justify-center text-center py-8 px-4">
                      <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">
                        Say hello to {threadPartner?.display_name || activeChatPartner.display_name}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                        Messages update in real time.
                      </p>
                    </div>
                  ) : (
                    messages.map((msg) => {
                      const isMine = msg.sender_id === currentUser.uid;
                      return (
                        <div
                          key={msg.id}
                          className={`flex ${isMine ? 'justify-end' : 'justify-start'}`}
                        >
                          <div
                            className={`max-w-[78%] sm:max-w-[70%] px-3.5 py-2.5 rounded-2xl text-sm leading-relaxed break-words ${
                              isMine
                                ? 'bg-rose-600 text-white rounded-br-md'
                                : 'bg-white dark:bg-[#191D28] text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-800 rounded-bl-md'
                            }`}
                          >
                            <p className="whitespace-pre-wrap">{msg.content}</p>
                            <div
                              className={`flex items-center justify-end gap-1 mt-1 text-[10px] ${
                                isMine ? 'text-white/75' : 'text-slate-400'
                              }`}
                            >
                              <span>{formatRelativeTime(msg.created_at)}</span>
                              {isMine &&
                                (msg.is_read ? (
                                  <CheckCheck className="w-3.5 h-3.5 text-sky-200" />
                                ) : (
                                  <Check className="w-3 h-3" />
                                ))}
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                  <div ref={messagesEndRef} />
                </div>

                {/* Chat Error Banner */}
                {chatError && (
                  <div className="px-4 py-2 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-600 dark:text-rose-300 border-t border-rose-200 dark:border-rose-900/50">
                    {chatError}
                  </div>
                )}

                {/* Message Composer */}
                <form
                  onSubmit={handleSendMessage}
                  className="p-3 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#13161F] flex items-center gap-2 shrink-0"
                >
                  <input
                    type="text"
                    value={draft}
                    maxLength={1000}
                    onChange={(e) => {
                      setDraft(e.target.value);
                      if (e.target.value.trim()) {
                        chatClient.sendTyping(activeChatPartner.uid);
                      }
                    }}
                    placeholder={`Message @${
                      threadPartner?.username || activeChatPartner.username
                    }...`}
                    className="flex-1 h-11 px-4 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500"
                  />
                  <button
                    type="submit"
                    disabled={sending || !draft.trim()}
                    aria-label="Send message"
                    className="h-11 px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50 shrink-0"
                  >
                    {sending ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Send className="w-4 h-4" />
                    )}
                    <span className="hidden sm:inline">Send</span>
                  </button>
                </form>
              </>
            )}
          </div>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto space-y-4 pr-0.5">
          <div className="flex items-center justify-between gap-3">
            <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-900">
              <button
                type="button"
                onClick={() => setFilter('all')}
                className={`px-4 py-1.5 min-h-[36px] rounded-lg text-xs font-semibold transition-colors ${
                  filter === 'all'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                All Activity
              </button>
              <button
                type="button"
                onClick={() => setFilter('unread')}
                className={`px-4 py-1.5 min-h-[36px] rounded-lg text-xs font-semibold transition-colors ${
                  filter === 'unread'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Unread
              </button>
            </div>

            <button
              type="button"
              onClick={handleMarkAllRead}
              disabled={marking || notifications.every((n) => n.is_read)}
              className="px-3.5 py-2 min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-800 text-xs font-semibold flex items-center gap-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap"
            >
              <CheckCheck className="w-4 h-4" />
              Mark all read
            </button>
          </div>

          {loading ? (
            <div className="py-16 flex items-center justify-center text-slate-400">
              <Loader2 className="w-6 h-6 animate-spin text-rose-500" />
            </div>
          ) : error ? (
            <div className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/30 text-sm text-rose-600 dark:text-rose-300">
              {error}
            </div>
          ) : displayedNotifs.length === 0 ? (
            <div className="py-16 rounded-2xl border border-dashed border-slate-200 dark:border-slate-800 text-center">
              <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">
                {filter === 'unread' ? 'All caught up!' : 'No notifications yet'}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Interactions with your videos and account will appear here.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#13161F] overflow-hidden">
              {displayedNotifs.map((notif) => (
                <button
                  key={notif.id}
                  type="button"
                  onClick={() => handleClickNotification(notif)}
                  className={`w-full flex items-center gap-3.5 px-4 py-3.5 text-left transition-colors hover:bg-slate-50 dark:hover:bg-slate-900/70 ${
                    !notif.is_read ? 'bg-rose-50/40 dark:bg-rose-950/15' : ''
                  }`}
                >
                  <div className="relative shrink-0">
                    {notif.actor_username ? (
                      <Avatar
                        src={notif.actor_avatar_url}
                        name={notif.actor_display_name || notif.actor_username}
                        size="md"
                      />
                    ) : (
                      <div className="w-11 h-11 rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center">
                        {renderIcon(notif.type)}
                      </div>
                    )}
                  </div>

                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-slate-800 dark:text-slate-100 leading-snug">
                      {notif.message}
                    </p>
                    <div className="flex items-center gap-2 mt-1 text-xs text-slate-500 dark:text-slate-400">
                      <span className="inline-flex items-center gap-1 capitalize">
                        {renderIcon(notif.type)} {notif.type}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{formatRelativeTime(notif.created_at)}</span>
                      {!notif.is_read && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-semibold text-rose-600 dark:text-rose-400">New</span>
                        </>
                      )}
                    </div>
                  </div>

                  {notif.video_thumbnail_url && (
                    <img
                      src={notif.video_thumbnail_url}
                      alt={notif.video_title || 'Video'}
                      referrerPolicy="no-referrer"
                      className="w-11 h-14 rounded-lg object-cover shrink-0 border border-slate-200 dark:border-slate-700"
                    />
                  )}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
