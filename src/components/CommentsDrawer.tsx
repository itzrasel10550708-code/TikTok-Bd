import {CornerDownRight, Loader2, Send, Trash2, X} from 'lucide-react';
import {useEffect, useState, type FormEvent} from 'react';
import {
  deleteVideoComment,
  fetchVideoComments,
  postVideoComment,
} from '../lib/firebaseService';
import {formatRelativeTime} from '../lib/format';
import type {CommentItem, UserProfile, VideoItem} from '../types';
import {Avatar} from './Avatar';

interface CommentsPanelProps {
  video: VideoItem;
  currentUser: UserProfile | null;
  onRequireAuth: () => void;
  onSelectUser: (username: string) => void;
  onCountChange: (videoId: string, newCount: number) => void;
  onClose?: () => void;
  variant?: 'sheet' | 'docked';
}

export function CommentsPanel({
  video,
  currentUser,
  onRequireAuth,
  onSelectUser,
  onCountChange,
  onClose,
  variant = 'sheet',
}: CommentsPanelProps) {
  const [comments, setComments] = useState<CommentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [text, setText] = useState('');
  const [replyTo, setReplyTo] = useState<{id: string; userId: string; username: string} | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setReplyTo(null);
    fetchVideoComments(video.id)
      .then((list) => {
        if (active) setComments(list);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load comments.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [video.id]);

  async function reloadComments() {
    const list = await fetchVideoComments(video.id);
    setComments(list);
    const total = list.reduce((acc, c) => acc + 1 + c.replies.length, 0);
    onCountChange(video.id, total);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    const trimmed = text.trim();
    if (!trimmed) return;
    setSubmitting(true);
    setError('');
    try {
      await postVideoComment(
        video,
        currentUser,
        trimmed,
        replyTo ? {id: replyTo.id, userId: replyTo.userId} : null
      );
      setText('');
      setReplyTo(null);
      await reloadComments();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to post comment.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDelete(commentId: string) {
    try {
      await deleteVideoComment(video.id, commentId);
      await reloadComments();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete comment.');
    }
  }

  const totalCount = comments.reduce((acc, c) => acc + 1 + c.replies.length, 0);

  return (
    <div
      className={
        variant === 'docked'
          ? 'flex flex-col h-full bg-white dark:bg-[#13161F] text-slate-900 dark:text-slate-100 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden'
          : 'flex flex-col h-[72vh] max-h-[620px] w-full sm:max-w-lg bg-white dark:bg-[#13161F] text-slate-900 dark:text-slate-100 rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden'
      }
    >
      {variant === 'sheet' && (
        <div className="w-10 h-1.5 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto mt-2.5 sm:hidden" />
      )}
      <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-bold tracking-tight">Comments</h3>
          <span className="text-xs text-slate-500 dark:text-slate-400 font-mono-nums">
            {totalCount}
          </span>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close comments"
            className="min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center rounded-full text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
        {loading ? (
          <div className="flex items-center justify-center py-12 text-slate-400">
            <Loader2 className="w-5 h-5 animate-spin" />
          </div>
        ) : error ? (
          <div className="px-3.5 py-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-300 text-xs">
            {error}
          </div>
        ) : comments.length === 0 ? (
          <div className="py-12 text-center">
            <p className="text-sm font-medium text-slate-600 dark:text-slate-300">No comments yet</p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Be the first to share your thoughts on this video.
            </p>
          </div>
        ) : (
          comments.map((comment) => {
            const canDeleteParent =
              currentUser &&
              (currentUser.uid === comment.user_id ||
                currentUser.uid === video.user_id ||
                currentUser.role === 'admin');
            return (
              <div key={comment.id} className="space-y-2.5">
                <div className="flex items-start gap-3">
                  <button
                    type="button"
                    onClick={() => onSelectUser(comment.username)}
                    className="shrink-0 focus:outline-none"
                  >
                    <Avatar src={comment.avatar_url} name={comment.display_name} size="sm" />
                  </button>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 text-xs">
                      <button
                        type="button"
                        onClick={() => onSelectUser(comment.username)}
                        className="font-semibold text-slate-900 dark:text-white hover:underline truncate"
                      >
                        @{comment.username}
                      </button>
                      <span className="text-slate-400" aria-hidden="true">
                        ·
                      </span>
                      <span className="text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {formatRelativeTime(comment.created_at)}
                      </span>
                    </div>
                    <p className="text-sm text-slate-800 dark:text-slate-200 mt-0.5 break-words">
                      {comment.content}
                    </p>
                    <div className="flex items-center gap-4 mt-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          if (!currentUser) {
                            onRequireAuth();
                            return;
                          }
                          setReplyTo({
                            id: comment.id,
                            userId: comment.user_id,
                            username: comment.username,
                          });
                        }}
                        className="text-xs font-medium text-slate-500 hover:text-rose-600 dark:hover:text-rose-400 transition-colors py-1"
                      >
                        Reply
                      </button>
                      {canDeleteParent && (
                        <button
                          type="button"
                          onClick={() => handleDelete(comment.id)}
                          aria-label="Delete comment"
                          className="text-xs text-slate-400 hover:text-rose-600 transition-colors py-1 flex items-center gap-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Delete
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {comment.replies.length > 0 && (
                  <div className="ml-10 pl-3 border-l border-slate-200 dark:border-slate-800 space-y-2.5">
                    {comment.replies.map((reply) => {
                      const canDeleteReply =
                        currentUser &&
                        (currentUser.uid === reply.user_id ||
                          currentUser.uid === video.user_id ||
                          currentUser.role === 'admin');
                      return (
                        <div key={reply.id} className="flex items-start gap-2.5">
                          <button
                            type="button"
                            onClick={() => onSelectUser(reply.username)}
                            className="shrink-0"
                          >
                            <Avatar src={reply.avatar_url} name={reply.display_name} size="xs" />
                          </button>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-1.5 text-xs">
                              <button
                                type="button"
                                onClick={() => onSelectUser(reply.username)}
                                className="font-semibold text-slate-900 dark:text-white hover:underline truncate"
                              >
                                @{reply.username}
                              </button>
                              <span className="text-slate-400" aria-hidden="true">
                                ·
                              </span>
                              <span className="text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                {formatRelativeTime(reply.created_at)}
                              </span>
                            </div>
                            <p className="text-sm text-slate-800 dark:text-slate-200 mt-0.5 break-words">
                              {reply.content}
                            </p>
                            {canDeleteReply && (
                              <button
                                type="button"
                                onClick={() => handleDelete(reply.id)}
                                className="text-xs text-slate-400 hover:text-rose-600 transition-colors mt-1 inline-flex items-center gap-1"
                              >
                                <Trash2 className="w-3 h-3" />
                                Delete
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      <div className="p-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0F121A]">
        {replyTo && (
          <div className="flex items-center justify-between px-3 py-1.5 mb-2 rounded-lg bg-slate-200/70 dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-300">
            <span className="flex items-center gap-1.5">
              <CornerDownRight className="w-3.5 h-3.5 text-rose-500" />
              Replying to @{replyTo.username}
            </span>
            <button
              type="button"
              onClick={() => setReplyTo(null)}
              className="text-slate-500 hover:text-slate-900 dark:hover:text-white font-medium"
            >
              Cancel
            </button>
          </div>
        )}
        <form onSubmit={handleSubmit} className="flex items-center gap-2">
          <input
            type="text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={500}
            placeholder={
              currentUser
                ? replyTo
                  ? `Reply to @${replyTo.username}...`
                  : 'Add a comment...'
                : 'Sign in to comment...'
            }
            onFocus={() => {
              if (!currentUser) onRequireAuth();
            }}
            className="flex-1 h-11 px-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500"
          />
          <button
            type="submit"
            disabled={submitting || !text.trim()}
            aria-label="Send comment"
            className="min-w-[44px] min-h-[44px] rounded-xl bg-rose-600 hover:bg-rose-700 text-white flex items-center justify-center transition-colors disabled:opacity-40 shrink-0"
          >
            {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
          </button>
        </form>
      </div>
    </div>
  );
}
