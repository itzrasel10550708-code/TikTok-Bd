import {
  Bell,
  CheckCheck,
  Heart,
  Loader2,
  MessageCircle,
  ShieldAlert,
  UserPlus,
} from 'lucide-react';
import {useState} from 'react';
import {markAllNotificationsRead, markNotificationRead} from '../lib/firebaseService';
import {formatRelativeTime} from '../lib/format';
import type {NotificationItem, UserProfile} from '../types';
import {Avatar} from './Avatar';

interface InboxViewProps {
  currentUser: UserProfile | null;
  notifications: NotificationItem[];
  loading: boolean;
  error: string;
  onRequireAuth: () => void;
  onOpenVideoId: (videoId: string) => void;
  onSelectUser: (username: string) => void;
}

export function InboxView({
  currentUser,
  notifications,
  loading,
  error,
  onRequireAuth,
  onOpenVideoId,
  onSelectUser,
}: InboxViewProps) {
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [marking, setMarking] = useState(false);

  if (!currentUser) {
    return (
      <div className="h-full flex items-center justify-center px-6 pb-20 lg:pb-6">
        <div className="max-w-md w-full p-7 rounded-3xl bg-slate-50 dark:bg-[#13161F] border border-slate-200 dark:border-slate-800 text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-rose-500/10 text-rose-500 flex items-center justify-center mx-auto">
            <Bell className="w-7 h-7" />
          </div>
          <h2 className="text-xl font-bold">Notifications & Activity</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Sign in to see likes, comments, replies, new followers, and moderation updates in real time.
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

  const displayed = filter === 'unread' ? notifications.filter((n) => !n.is_read) : notifications;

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

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-6 lg:px-8 py-6 pb-24 lg:pb-8 max-w-3xl mx-auto space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Inbox</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Real-time likes, comments, replies, new followers, and moderation notices.
          </p>
        </div>

        <button
          type="button"
          onClick={handleMarkAllRead}
          disabled={marking || notifications.every((n) => n.is_read)}
          className="px-3.5 py-2 min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-800 text-xs font-semibold flex items-center gap-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap"
        >
          <CheckCheck className="w-4 h-4" />
          Mark all read
        </button>
      </div>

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

      {loading ? (
        <div className="py-16 flex items-center justify-center text-slate-400">
          <Loader2 className="w-6 h-6 animate-spin text-rose-500" />
        </div>
      ) : error ? (
        <div className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/30 text-sm text-rose-600 dark:text-rose-300">
          {error}
        </div>
      ) : displayed.length === 0 ? (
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
          {displayed.map((notif) => (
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
  );
}
