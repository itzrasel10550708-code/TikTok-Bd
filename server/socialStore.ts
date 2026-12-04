import type {SupabaseClient} from '@supabase/supabase-js';
import crypto from 'crypto';
import path from 'path';

export interface DbUserRow {
  uid: string;
  email: string;
  username: string;
  display_name: string;
  bio: string;
  avatar_url: string;
  password_hash: string;
  is_banned: number;
  created_at: string;
  updated_at: string;
}

export interface DbVideoRow {
  id: string;
  user_id: string;
  title: string;
  description: string;
  hashtags_json: string;
  video_url: string;
  storage_path: string;
  thumbnail_url: string;
  views_count: number;
  shares_count: number;
  status: string;
  moderation_note: string;
  created_at: string;
  updated_at: string;
  creator_username?: string;
  creator_display_name?: string;
  creator_avatar_url?: string;
}

export interface DbCommentRow {
  id: string;
  video_id: string;
  user_id: string;
  username: string;
  display_name: string;
  avatar_url: string;
  parent_id: string | null;
  content: string;
  created_at: string;
}

export interface DbNotificationRow {
  id: string;
  user_id: string;
  actor_id: string | null;
  actor_username: string;
  actor_display_name: string;
  actor_avatar_url: string;
  type: string;
  video_id: string | null;
  video_title: string;
  video_thumbnail_url: string;
  message: string;
  is_read: number;
  created_at: string;
}

export interface DbVideoOverlay {
  video_id: string;
  extra_views: number;
  extra_shares: number;
}

export interface DbDirectMessageRow {
  id: string;
  thread_id: string;
  sender_id: string;
  recipient_id: string;
  sender_username: string;
  sender_display_name: string;
  sender_avatar_url: string;
  recipient_username: string;
  recipient_display_name: string;
  recipient_avatar_url: string;
  content: string;
  is_read: number;
  created_at: string;
}

export function buildDmThreadId(uidA: string, uidB: string): string {
  const [first, second] = [uidA, uidB].sort();
  return `dm_${first}__${second}`;
}

export interface UserStatsCounts {
  followersCount: number;
  followingCount: number;
  videosCount: number;
  likesReceivedCount: number;
  isFollowing: boolean;
}

export interface VideoStatsCounts {
  likesCount: number;
  commentsCount: number;
  isLiked: boolean;
  isFollowingCreator: boolean;
}

export interface SocialDataStore {
  isUsernameAvailable(username: string, excludeUid?: string): Promise<boolean>;
  getUserByUid(uid: string): Promise<DbUserRow | null>;
  getUserByIdentifier(identifier: string): Promise<DbUserRow | null>;
  getUserByUsername(username: string): Promise<DbUserRow | null>;
  listUsers(): Promise<DbUserRow[]>;
  createUser(user: DbUserRow): Promise<{ok: true} | {ok: false; conflict: 'email' | 'username'}>;
  updateUserProfile(
    uid: string,
    updates: {username: string; displayName: string; bio: string; avatarUrl: string; updatedAt: string}
  ): Promise<{ok: true; user: DbUserRow} | {ok: false; conflict?: 'username'; notFound?: boolean}>;
  getUserStats(uid: string, viewerUid?: string): Promise<UserStatsCounts>;
  getVideoStats(videoId: string, creatorUid: string, viewerUid?: string): Promise<VideoStatsCounts>;
  listApprovedVideos(): Promise<DbVideoRow[]>;
  listVideosByUser(userId: string, includeUnapproved: boolean): Promise<DbVideoRow[]>;
  getVideoById(videoId: string): Promise<DbVideoRow | null>;
  createVideo(video: Omit<DbVideoRow, 'creator_username' | 'creator_display_name' | 'creator_avatar_url'>): Promise<DbVideoRow>;
  updateVideo(
    videoId: string,
    updates: {title: string; description: string; hashtagsJson: string; updatedAt: string}
  ): Promise<void>;
  deleteVideo(videoId: string): Promise<void>;
  getFeedOverlays(viewerUid?: string): Promise<{
    extraLikes: Record<string, number>;
    extraComments: Record<string, number>;
    extraStats: Record<string, {views: number; shares: number}>;
    likedVideoIds: string[];
    followingUserIds: string[];
  }>;
  toggleLike(
    videoId: string,
    uid: string
  ): Promise<{liked: boolean; count: number; videoOwner: {user_id: string; title: string; thumbnail_url: string} | null}>;
  listComments(videoId: string): Promise<DbCommentRow[]>;
  addComment(comment: DbCommentRow): Promise<void>;
  getCommentById(videoId: string, commentId: string): Promise<DbCommentRow | null>;
  deleteComment(commentId: string, videoId: string): Promise<void>;
  recordView(videoId: string, uid: string): Promise<void>;
  recordShare(videoId: string): Promise<void>;
  toggleFollow(followerUid: string, targetUid: string): Promise<{following: boolean; followersCountDelta: number}>;
  listConnections(targetUid: string, type: 'followers' | 'following'): Promise<DbUserRow[]>;
  getLikedVideos(uid: string): Promise<{likedVideoIds: string[]; serverVideos: DbVideoRow[]}>;
  getWatchHistory(uid: string): Promise<{
    entries: Array<{video_id: string; watched_at: string}>;
    serverVideos: Array<DbVideoRow & {watched_at: string}>;
  }>;
  clearWatchHistory(uid: string): Promise<void>;
  createNotification(notif: DbNotificationRow): Promise<void>;
  listNotifications(uid: string): Promise<DbNotificationRow[]>;
  markAllNotificationsRead(uid: string): Promise<void>;
  markNotificationRead(uid: string, notifId: string): Promise<void>;
  createReport(report: {
    id: string;
    reporterId: string;
    reporterUsername: string;
    videoId: string;
    videoTitle: string;
    videoUrl: string;
    videoThumbnailUrl: string;
    creatorUsername: string;
    reason: string;
    details: string;
    createdAt: string;
  }): Promise<void>;
  isFollowingInStore(followerUid: string, targetUid: string): Promise<boolean>;
  listFollowingUids(followerUid: string): Promise<string[]>;
  hasThreadMessages(threadId: string): Promise<boolean>;
  sendDirectMessage(msg: DbDirectMessageRow): Promise<void>;
  listThreadMessages(threadId: string): Promise<DbDirectMessageRow[]>;
  listUserDirectMessages(uid: string): Promise<DbDirectMessageRow[]>;
  markThreadMessagesRead(threadId: string, recipientUid: string): Promise<number>;
  countUnreadDirectMessages(uid: string): Promise<number>;
}

// ==================== 1. SQLITE STORE (AI STUDIO / NODE SERVER) ====================

async function createSqliteStore(): Promise<SocialDataStore> {
  const {default: Database} = await import('better-sqlite3');
  const DB_PATH = path.resolve(process.cwd(), 'tiktokbd.db');
  const db = new Database(DB_PATH);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      uid TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      display_name TEXT NOT NULL,
      bio TEXT NOT NULL DEFAULT 'Creator on TikTok BD',
      avatar_url TEXT NOT NULL DEFAULT '',
      password_hash TEXT NOT NULL,
      is_banned INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS videos (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      hashtags_json TEXT NOT NULL DEFAULT '[]',
      video_url TEXT NOT NULL,
      storage_path TEXT NOT NULL DEFAULT '',
      thumbnail_url TEXT NOT NULL DEFAULT '',
      views_count INTEGER NOT NULL DEFAULT 0,
      shares_count INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'approved',
      moderation_note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS video_likes (
      video_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (video_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS video_comments (
      id TEXT PRIMARY KEY,
      video_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      username TEXT NOT NULL,
      display_name TEXT NOT NULL,
      avatar_url TEXT NOT NULL DEFAULT '',
      parent_id TEXT,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS follows (
      follower_id TEXT NOT NULL,
      following_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (follower_id, following_id)
    );

    CREATE TABLE IF NOT EXISTS video_stats_overlay (
      video_id TEXT PRIMARY KEY,
      extra_views INTEGER NOT NULL DEFAULT 0,
      extra_shares INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS watch_history (
      user_id TEXT NOT NULL,
      video_id TEXT NOT NULL,
      watched_at TEXT NOT NULL,
      PRIMARY KEY (user_id, video_id)
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      actor_id TEXT,
      actor_username TEXT NOT NULL DEFAULT '',
      actor_display_name TEXT NOT NULL DEFAULT '',
      actor_avatar_url TEXT NOT NULL DEFAULT '',
      type TEXT NOT NULL,
      video_id TEXT,
      video_title TEXT NOT NULL DEFAULT '',
      video_thumbnail_url TEXT NOT NULL DEFAULT '',
      message TEXT NOT NULL,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS reports (
      id TEXT PRIMARY KEY,
      reporter_id TEXT NOT NULL,
      reporter_username TEXT NOT NULL,
      video_id TEXT NOT NULL,
      video_title TEXT NOT NULL,
      video_url TEXT NOT NULL DEFAULT '',
      video_thumbnail_url TEXT NOT NULL DEFAULT '',
      creator_username TEXT NOT NULL DEFAULT '',
      reason TEXT NOT NULL,
      details TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'open',
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_videos_user ON videos(user_id);
    CREATE INDEX IF NOT EXISTS idx_videos_status_created ON videos(status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_likes_user ON video_likes(user_id);
    CREATE INDEX IF NOT EXISTS idx_comments_video ON video_comments(video_id, created_at ASC);
    CREATE INDEX IF NOT EXISTS idx_follows_following ON follows(following_id);
    CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications(user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS direct_messages (
      id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      sender_id TEXT NOT NULL,
      recipient_id TEXT NOT NULL,
      sender_username TEXT NOT NULL DEFAULT '',
      sender_display_name TEXT NOT NULL DEFAULT '',
      sender_avatar_url TEXT NOT NULL DEFAULT '',
      recipient_username TEXT NOT NULL DEFAULT '',
      recipient_display_name TEXT NOT NULL DEFAULT '',
      recipient_avatar_url TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_dm_thread_created ON direct_messages(thread_id, created_at ASC);
    CREATE INDEX IF NOT EXISTS idx_dm_recipient_read ON direct_messages(recipient_id, is_read);
    CREATE INDEX IF NOT EXISTS idx_dm_sender ON direct_messages(sender_id);
  `);

  const sqliteStore: SocialDataStore = {
    async isUsernameAvailable(username, excludeUid) {
      const row = excludeUid
        ? db.prepare('SELECT 1 FROM users WHERE username = ? AND uid != ?').get(username, excludeUid)
        : db.prepare('SELECT 1 FROM users WHERE username = ?').get(username);
      return !row;
    },

    async getUserByUid(uid) {
      return (db.prepare('SELECT * FROM users WHERE uid = ?').get(uid) as DbUserRow | undefined) || null;
    },

    async getUserByIdentifier(identifier) {
      return (
        (db
          .prepare('SELECT * FROM users WHERE email = ? OR username = ?')
          .get(identifier, identifier) as DbUserRow | undefined) || null
      );
    },

    async getUserByUsername(username) {
      return (
        (db.prepare('SELECT * FROM users WHERE username = ?').get(username) as DbUserRow | undefined) || null
      );
    },

    async listUsers() {
      return db.prepare('SELECT * FROM users WHERE is_banned = 0 ORDER BY created_at DESC LIMIT 60').all() as DbUserRow[];
    },

    async createUser(user) {
      if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(user.email)) {
        return {ok: false, conflict: 'email'};
      }
      if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(user.username)) {
        return {ok: false, conflict: 'username'};
      }
      db.prepare(
        `INSERT INTO users (uid, email, username, display_name, bio, avatar_url, password_hash, is_banned, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        user.uid,
        user.email,
        user.username,
        user.display_name,
        user.bio,
        user.avatar_url,
        user.password_hash,
        user.is_banned,
        user.created_at,
        user.updated_at
      );
      return {ok: true};
    },

    async updateUserProfile(uid, updates) {
      const currentRow = db.prepare('SELECT * FROM users WHERE uid = ?').get(uid) as DbUserRow | undefined;
      if (!currentRow) return {ok: false, notFound: true};
      if (updates.username !== currentRow.username) {
        const taken = db.prepare('SELECT 1 FROM users WHERE username = ? AND uid != ?').get(updates.username, uid);
        if (taken) return {ok: false, conflict: 'username'};
      }
      db.prepare(
        `UPDATE users SET username = ?, display_name = ?, bio = ?, avatar_url = ?, updated_at = ? WHERE uid = ?`
      ).run(updates.username, updates.displayName, updates.bio, updates.avatarUrl, updates.updatedAt, uid);
      db.prepare(`UPDATE video_comments SET username = ?, display_name = ?, avatar_url = ? WHERE user_id = ?`).run(
        updates.username,
        updates.displayName,
        updates.avatarUrl,
        uid
      );
      const updated = db.prepare('SELECT * FROM users WHERE uid = ?').get(uid) as DbUserRow;
      return {ok: true, user: updated};
    },

    async getUserStats(uid, viewerUid) {
      const followersCount = (
        db.prepare('SELECT COUNT(*) as c FROM follows WHERE following_id = ?').get(uid) as {c: number}
      ).c;
      const followingCount = (
        db.prepare('SELECT COUNT(*) as c FROM follows WHERE follower_id = ?').get(uid) as {c: number}
      ).c;
      const videosCount = (
        db.prepare("SELECT COUNT(*) as c FROM videos WHERE user_id = ? AND status != 'removed'").get(uid) as {
          c: number;
        }
      ).c;
      const likesReceivedCount = (
        db
          .prepare(
            `SELECT COUNT(*) as c FROM video_likes vl
             JOIN videos v ON v.id = vl.video_id
             WHERE v.user_id = ?`
          )
          .get(uid) as {c: number}
      ).c;
      const isFollowing = viewerUid
        ? Boolean(db.prepare('SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?').get(viewerUid, uid))
        : false;
      return {followersCount, followingCount, videosCount, likesReceivedCount, isFollowing};
    },

    async getVideoStats(videoId, creatorUid, viewerUid) {
      const likesCount = (
        db.prepare('SELECT COUNT(*) as c FROM video_likes WHERE video_id = ?').get(videoId) as {c: number}
      ).c;
      const commentsCount = (
        db.prepare('SELECT COUNT(*) as c FROM video_comments WHERE video_id = ?').get(videoId) as {c: number}
      ).c;
      const isLiked = viewerUid
        ? Boolean(db.prepare('SELECT 1 FROM video_likes WHERE video_id = ? AND user_id = ?').get(videoId, viewerUid))
        : false;
      const isFollowingCreator = viewerUid
        ? Boolean(
            db.prepare('SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?').get(viewerUid, creatorUid)
          )
        : false;
      return {likesCount, commentsCount, isLiked, isFollowingCreator};
    },

    async listApprovedVideos() {
      return db
        .prepare(
          `SELECT v.*, u.username as creator_username, u.display_name as creator_display_name, u.avatar_url as creator_avatar_url
           FROM videos v
           JOIN users u ON u.uid = v.user_id
           WHERE v.status = 'approved' AND u.is_banned = 0
           ORDER BY v.created_at DESC
           LIMIT 60`
        )
        .all() as DbVideoRow[];
    },

    async listVideosByUser(userId, includeUnapproved) {
      return (
        includeUnapproved
          ? db
              .prepare(
                `SELECT v.*, u.username as creator_username, u.display_name as creator_display_name, u.avatar_url as creator_avatar_url
                 FROM videos v JOIN users u ON u.uid = v.user_id
                 WHERE v.user_id = ? AND v.status != 'removed'
                 ORDER BY v.created_at DESC LIMIT 60`
              )
              .all(userId)
          : db
              .prepare(
                `SELECT v.*, u.username as creator_username, u.display_name as creator_display_name, u.avatar_url as creator_avatar_url
                 FROM videos v JOIN users u ON u.uid = v.user_id
                 WHERE v.user_id = ? AND v.status = 'approved'
                 ORDER BY v.created_at DESC LIMIT 60`
              )
              .all(userId)
      ) as DbVideoRow[];
    },

    async getVideoById(videoId) {
      return (
        (db
          .prepare(
            `SELECT v.*, u.username as creator_username, u.display_name as creator_display_name, u.avatar_url as creator_avatar_url
             FROM videos v
             JOIN users u ON u.uid = v.user_id
             WHERE v.id = ?`
          )
          .get(videoId) as DbVideoRow | undefined) || null
      );
    },

    async createVideo(video) {
      db.prepare(
        `INSERT INTO videos (
          id, user_id, title, description, hashtags_json, video_url, storage_path, thumbnail_url,
          views_count, shares_count, status, moderation_note, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        video.id,
        video.user_id,
        video.title,
        video.description,
        video.hashtags_json,
        video.video_url,
        video.storage_path,
        video.thumbnail_url,
        video.views_count,
        video.shares_count,
        video.status,
        video.moderation_note,
        video.created_at,
        video.updated_at
      );
      return (await sqliteStore.getVideoById(video.id))!;
    },

    async updateVideo(videoId, updates) {
      db.prepare('UPDATE videos SET title = ?, description = ?, hashtags_json = ?, updated_at = ? WHERE id = ?').run(
        updates.title,
        updates.description,
        updates.hashtagsJson,
        updates.updatedAt,
        videoId
      );
    },

    async deleteVideo(videoId) {
      db.prepare('DELETE FROM video_likes WHERE video_id = ?').run(videoId);
      db.prepare('DELETE FROM video_comments WHERE video_id = ?').run(videoId);
      db.prepare('DELETE FROM watch_history WHERE video_id = ?').run(videoId);
      db.prepare('DELETE FROM videos WHERE id = ?').run(videoId);
    },

    async getFeedOverlays(viewerUid) {
      const likeCountsRows = db.prepare('SELECT video_id, COUNT(*) as c FROM video_likes GROUP BY video_id').all() as Array<{
        video_id: string;
        c: number;
      }>;
      const commentCountsRows = db
        .prepare('SELECT video_id, COUNT(*) as c FROM video_comments GROUP BY video_id')
        .all() as Array<{video_id: string; c: number}>;
      const overlayRows = db
        .prepare('SELECT video_id, extra_views, extra_shares FROM video_stats_overlay')
        .all() as DbVideoOverlay[];

      const likedVideoIds = viewerUid
        ? (db.prepare('SELECT video_id FROM video_likes WHERE user_id = ?').all(viewerUid) as Array<{video_id: string}>).map(
            (r) => r.video_id
          )
        : [];
      const followingUserIds = viewerUid
        ? (
            db.prepare('SELECT following_id FROM follows WHERE follower_id = ?').all(viewerUid) as Array<{
              following_id: string;
            }>
          ).map((r) => r.following_id)
        : [];

      const extraLikes: Record<string, number> = {};
      for (const r of likeCountsRows) extraLikes[r.video_id] = r.c;
      const extraComments: Record<string, number> = {};
      for (const r of commentCountsRows) extraComments[r.video_id] = r.c;
      const extraStats: Record<string, {views: number; shares: number}> = {};
      for (const r of overlayRows) extraStats[r.video_id] = {views: r.extra_views, shares: r.extra_shares};

      return {extraLikes, extraComments, extraStats, likedVideoIds, followingUserIds};
    },

    async toggleLike(videoId, uid) {
      const existing = db.prepare('SELECT 1 FROM video_likes WHERE video_id = ? AND user_id = ?').get(videoId, uid);
      let liked = false;
      if (existing) {
        db.prepare('DELETE FROM video_likes WHERE video_id = ? AND user_id = ?').run(videoId, uid);
      } else {
        db.prepare('INSERT INTO video_likes (video_id, user_id, created_at) VALUES (?, ?, ?)').run(
          videoId,
          uid,
          new Date().toISOString()
        );
        liked = true;
      }
      const count = (db.prepare('SELECT COUNT(*) as c FROM video_likes WHERE video_id = ?').get(videoId) as {c: number}).c;
      const vid = db.prepare('SELECT user_id, title, thumbnail_url FROM videos WHERE id = ?').get(videoId) as
        | {user_id: string; title: string; thumbnail_url: string}
        | undefined;
      return {liked, count, videoOwner: vid || null};
    },

    async listComments(videoId) {
      return db
        .prepare('SELECT * FROM video_comments WHERE video_id = ? ORDER BY created_at ASC')
        .all(videoId) as DbCommentRow[];
    },

    async addComment(c) {
      db.prepare(
        `INSERT INTO video_comments (id, video_id, user_id, username, display_name, avatar_url, parent_id, content, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(c.id, c.video_id, c.user_id, c.username, c.display_name, c.avatar_url, c.parent_id, c.content, c.created_at);
    },

    async getCommentById(videoId, commentId) {
      return (
        (db
          .prepare('SELECT * FROM video_comments WHERE id = ? AND video_id = ?')
          .get(commentId, videoId) as DbCommentRow | undefined) || null
      );
    },

    async deleteComment(commentId, videoId) {
      db.prepare('DELETE FROM video_comments WHERE id = ? AND video_id = ?').run(commentId, videoId);
    },

    async recordView(videoId, uid) {
      const vid = db.prepare('SELECT id FROM videos WHERE id = ?').get(videoId);
      if (vid) {
        db.prepare('UPDATE videos SET views_count = views_count + 1 WHERE id = ?').run(videoId);
      } else {
        db.prepare(
          `INSERT INTO video_stats_overlay (video_id, extra_views, extra_shares)
           VALUES (?, 1, 0)
           ON CONFLICT(video_id) DO UPDATE SET extra_views = extra_views + 1`
        ).run(videoId);
      }
      db.prepare(
        `INSERT INTO watch_history (user_id, video_id, watched_at)
         VALUES (?, ?, ?)
         ON CONFLICT(user_id, video_id) DO UPDATE SET watched_at = excluded.watched_at`
      ).run(uid, videoId, new Date().toISOString());
    },

    async recordShare(videoId) {
      const vid = db.prepare('SELECT id FROM videos WHERE id = ?').get(videoId);
      if (vid) {
        db.prepare('UPDATE videos SET shares_count = shares_count + 1 WHERE id = ?').run(videoId);
      } else {
        db.prepare(
          `INSERT INTO video_stats_overlay (video_id, extra_views, extra_shares)
           VALUES (?, 0, 1)
           ON CONFLICT(video_id) DO UPDATE SET extra_shares = extra_shares + 1`
        ).run(videoId);
      }
    },

    async toggleFollow(followerUid, targetUid) {
      const existing = db
        .prepare('SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?')
        .get(followerUid, targetUid);
      if (existing) {
        db.prepare('DELETE FROM follows WHERE follower_id = ? AND following_id = ?').run(followerUid, targetUid);
        return {following: false, followersCountDelta: -1};
      }
      db.prepare('INSERT INTO follows (follower_id, following_id, created_at) VALUES (?, ?, ?)').run(
        followerUid,
        targetUid,
        new Date().toISOString()
      );
      return {following: true, followersCountDelta: 1};
    },

    async listConnections(targetUid, type) {
      return (
        type === 'followers'
          ? db
              .prepare(`SELECT u.* FROM follows f JOIN users u ON u.uid = f.follower_id WHERE f.following_id = ? LIMIT 60`)
              .all(targetUid)
          : db
              .prepare(`SELECT u.* FROM follows f JOIN users u ON u.uid = f.following_id WHERE f.follower_id = ? LIMIT 60`)
              .all(targetUid)
      ) as DbUserRow[];
    },

    async getLikedVideos(uid) {
      const likedVideoIds = (
        db.prepare('SELECT video_id FROM video_likes WHERE user_id = ? ORDER BY created_at DESC LIMIT 60').all(uid) as Array<{
          video_id: string;
        }>
      ).map((r) => r.video_id);
      const serverVideos = db
        .prepare(
          `SELECT v.*, u.username as creator_username, u.display_name as creator_display_name, u.avatar_url as creator_avatar_url
           FROM video_likes vl
           JOIN videos v ON v.id = vl.video_id
           JOIN users u ON u.uid = v.user_id
           WHERE vl.user_id = ? AND v.status = 'approved'
           ORDER BY vl.created_at DESC LIMIT 60`
        )
        .all(uid) as DbVideoRow[];
      return {likedVideoIds, serverVideos};
    },

    async getWatchHistory(uid) {
      const entries = db
        .prepare('SELECT video_id, watched_at FROM watch_history WHERE user_id = ? ORDER BY watched_at DESC LIMIT 50')
        .all(uid) as Array<{video_id: string; watched_at: string}>;
      const serverVideos = db
        .prepare(
          `SELECT v.*, u.username as creator_username, u.display_name as creator_display_name, u.avatar_url as creator_avatar_url, wh.watched_at
           FROM watch_history wh
           JOIN videos v ON v.id = wh.video_id
           JOIN users u ON u.uid = v.user_id
           WHERE wh.user_id = ? AND v.status = 'approved'
           ORDER BY wh.watched_at DESC LIMIT 50`
        )
        .all(uid) as Array<DbVideoRow & {watched_at: string}>;
      return {entries, serverVideos};
    },

    async clearWatchHistory(uid) {
      db.prepare('DELETE FROM watch_history WHERE user_id = ?').run(uid);
    },

    async createNotification(n) {
      const recipientExists = db.prepare('SELECT 1 FROM users WHERE uid = ?').get(n.user_id);
      if (!recipientExists) return;
      db.prepare(
        `INSERT INTO notifications (
          id, user_id, actor_id, actor_username, actor_display_name, actor_avatar_url,
          type, video_id, video_title, video_thumbnail_url, message, is_read, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        n.id,
        n.user_id,
        n.actor_id,
        n.actor_username,
        n.actor_display_name,
        n.actor_avatar_url,
        n.type,
        n.video_id,
        n.video_title,
        n.video_thumbnail_url,
        n.message,
        n.is_read,
        n.created_at
      );
    },

    async listNotifications(uid) {
      return db
        .prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 60')
        .all(uid) as DbNotificationRow[];
    },

    async markAllNotificationsRead(uid) {
      db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(uid);
    },

    async markNotificationRead(uid, notifId) {
      db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?').run(notifId, uid);
    },

    async createReport(r) {
      db.prepare(
        `INSERT INTO reports (id, reporter_id, reporter_username, video_id, video_title, video_url, video_thumbnail_url, creator_username, reason, details, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)`
      ).run(
        r.id,
        r.reporterId,
        r.reporterUsername,
        r.videoId,
        r.videoTitle,
        r.videoUrl,
        r.videoThumbnailUrl,
        r.creatorUsername,
        r.reason,
        r.details,
        r.createdAt
      );
    },

    async isFollowingInStore(followerUid, targetUid) {
      return Boolean(
        db
          .prepare('SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?')
          .get(followerUid, targetUid)
      );
    },

    async listFollowingUids(followerUid) {
      return (
        db
          .prepare('SELECT following_id FROM follows WHERE follower_id = ? LIMIT 100')
          .all(followerUid) as Array<{following_id: string}>
      ).map((r) => r.following_id);
    },

    async hasThreadMessages(threadId) {
      return Boolean(db.prepare('SELECT 1 FROM direct_messages WHERE thread_id = ? LIMIT 1').get(threadId));
    },

    async sendDirectMessage(msg) {
      db.prepare(
        `INSERT INTO direct_messages (
          id, thread_id, sender_id, recipient_id,
          sender_username, sender_display_name, sender_avatar_url,
          recipient_username, recipient_display_name, recipient_avatar_url,
          content, is_read, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        msg.id,
        msg.thread_id,
        msg.sender_id,
        msg.recipient_id,
        msg.sender_username,
        msg.sender_display_name,
        msg.sender_avatar_url,
        msg.recipient_username,
        msg.recipient_display_name,
        msg.recipient_avatar_url,
        msg.content,
        msg.is_read,
        msg.created_at
      );
    },

    async listThreadMessages(threadId) {
      return db
        .prepare('SELECT * FROM direct_messages WHERE thread_id = ? ORDER BY created_at ASC LIMIT 150')
        .all(threadId) as DbDirectMessageRow[];
    },

    async listUserDirectMessages(uid) {
      return db
        .prepare(
          'SELECT * FROM direct_messages WHERE sender_id = ? OR recipient_id = ? ORDER BY created_at DESC LIMIT 300'
        )
        .all(uid, uid) as DbDirectMessageRow[];
    },

    async markThreadMessagesRead(threadId, recipientUid) {
      const info = db
        .prepare('UPDATE direct_messages SET is_read = 1 WHERE thread_id = ? AND recipient_id = ? AND is_read = 0')
        .run(threadId, recipientUid);
      return info.changes;
    },

    async countUnreadDirectMessages(uid) {
      return (
        db
          .prepare('SELECT COUNT(*) as c FROM direct_messages WHERE recipient_id = ? AND is_read = 0')
          .get(uid) as {c: number}
      ).c;
    },
  };
  return sqliteStore;
}

// ==================== 2. PRIVATE SUPABASE BUCKET STORE (VERCEL SERVERLESS) ====================

const PRIVATE_DATA_BUCKET = 'tiktokbd-private-auth';

function emailHashKey(email: string): string {
  return crypto.createHash('sha256').update(email.trim().toLowerCase()).digest('hex');
}

let privateBucketEnsured = false;

function createSupabasePrivateStore(client: SupabaseClient): SocialDataStore {
  async function ensureBucket(): Promise<void> {
    if (privateBucketEnsured) return;
    const {data: buckets, error} = await client.storage.listBuckets();
    if (error) {
      throw new Error(`Supabase private auth store unavailable: ${error.message}`);
    }
    const exists = (buckets || []).some((b) => b.name === PRIVATE_DATA_BUCKET);
    if (!exists) {
      const {error: createErr} = await client.storage.createBucket(PRIVATE_DATA_BUCKET, {
        public: false,
      });
      if (createErr && !createErr.message.toLowerCase().includes('already exists')) {
        throw new Error(`Could not initialize private auth bucket: ${createErr.message}`);
      }
    }
    privateBucketEnsured = true;
  }

  async function readJson<T>(objectPath: string): Promise<T | null> {
    await ensureBucket();
    const {data, error} = await client.storage.from(PRIVATE_DATA_BUCKET).download(objectPath);
    if (error || !data) return null;
    try {
      const text = await data.text();
      return JSON.parse(text) as T;
    } catch {
      return null;
    }
  }

  async function writeJson(objectPath: string, payload: unknown, upsert = true): Promise<{ok: boolean; error?: string}> {
    await ensureBucket();
    const body = Buffer.from(JSON.stringify(payload), 'utf8');
    const {error} = await client.storage.from(PRIVATE_DATA_BUCKET).upload(objectPath, body, {
      contentType: 'application/json',
      upsert,
    });
    if (error) {
      return {ok: false, error: error.message};
    }
    return {ok: true};
  }

  async function removePaths(paths: string[]): Promise<void> {
    if (paths.length === 0) return;
    await ensureBucket();
    await client.storage.from(PRIVATE_DATA_BUCKET).remove(paths);
  }

  async function listFolder(prefix: string, limit = 100): Promise<string[]> {
    await ensureBucket();
    const {data, error} = await client.storage.from(PRIVATE_DATA_BUCKET).list(prefix, {
      limit,
      sortBy: {column: 'created_at', order: 'desc'},
    });
    if (error || !data) return [];
    return data
      .filter((item) => item.name && item.name !== '.emptyFolderPlaceholder')
      .map((item) => (prefix ? `${prefix}/${item.name}` : item.name));
  }

  async function readManyJson<T>(paths: string[]): Promise<T[]> {
    if (paths.length === 0) return [];
    const results = await Promise.all(paths.map((p) => readJson<T>(p)));
    return (results as Array<T | null>).filter((r): r is T => r !== null);
  }

  async function attachCreatorInfo(videos: DbVideoRow[]): Promise<DbVideoRow[]> {
    const uniqueUids = [...new Set(videos.map((v) => v.user_id))];
    const userMap = new Map<string, DbUserRow>();
    await Promise.all(
      uniqueUids.map(async (uid) => {
        const u = await readJson<DbUserRow>(`users/uid/${uid}.json`);
        if (u) userMap.set(uid, u);
      })
    );
    return videos
      .filter((v) => {
        const u = userMap.get(v.user_id);
        return !u || !u.is_banned;
      })
      .map((v) => {
        const u = userMap.get(v.user_id);
        return {
          ...v,
          creator_username: u?.username || v.creator_username || 'creator',
          creator_display_name: u?.display_name || v.creator_display_name || 'Creator',
          creator_avatar_url: u?.avatar_url || v.creator_avatar_url || '',
        };
      });
  }

  return {
    async isUsernameAvailable(username, excludeUid) {
      const ref = await readJson<{uid: string}>(`users/username/${username}.json`);
      if (!ref) return true;
      return Boolean(excludeUid && ref.uid === excludeUid);
    },

    async getUserByUid(uid) {
      return readJson<DbUserRow>(`users/uid/${uid}.json`);
    },

    async getUserByIdentifier(identifier) {
      const clean = identifier.trim().toLowerCase();
      if (clean.includes('@')) {
        const ref = await readJson<{uid: string}>(`users/email/${emailHashKey(clean)}.json`);
        if (ref?.uid) return this.getUserByUid(ref.uid);
      }
      return this.getUserByUsername(clean);
    },

    async getUserByUsername(username) {
      const clean = username.trim().toLowerCase();
      const ref = await readJson<{uid: string}>(`users/username/${clean}.json`);
      if (!ref?.uid) return null;
      return this.getUserByUid(ref.uid);
    },

    async listUsers() {
      const paths = await listFolder('users/uid', 60);
      const users = await readManyJson<DbUserRow>(paths);
      return users
        .filter((u) => !u.is_banned)
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
    },

    async createUser(user) {
      const emailPath = `users/email/${emailHashKey(user.email)}.json`;
      const usernamePath = `users/username/${user.username}.json`;
      const uidPath = `users/uid/${user.uid}.json`;

      const emailLock = await writeJson(emailPath, {uid: user.uid}, false);
      if (!emailLock.ok) {
        return {ok: false, conflict: 'email'};
      }

      const usernameLock = await writeJson(usernamePath, {uid: user.uid}, false);
      if (!usernameLock.ok) {
        await removePaths([emailPath]);
        return {ok: false, conflict: 'username'};
      }

      const userWrite = await writeJson(uidPath, user, true);
      if (!userWrite.ok) {
        await removePaths([emailPath, usernamePath]);
        throw new Error(userWrite.error || 'Could not persist user account.');
      }

      return {ok: true};
    },

    async updateUserProfile(uid, updates) {
      const currentRow = await this.getUserByUid(uid);
      if (!currentRow) return {ok: false, notFound: true};

      if (updates.username !== currentRow.username) {
        const newUnamePath = `users/username/${updates.username}.json`;
        const lock = await writeJson(newUnamePath, {uid}, false);
        if (!lock.ok) {
          const existing = await readJson<{uid: string}>(newUnamePath);
          if (!existing || existing.uid !== uid) {
            return {ok: false, conflict: 'username'};
          }
        }
        await removePaths([`users/username/${currentRow.username}.json`]);
      }

      const updated: DbUserRow = {
        ...currentRow,
        username: updates.username,
        display_name: updates.displayName,
        bio: updates.bio,
        avatar_url: updates.avatarUrl,
        updated_at: updates.updatedAt,
      };
      await writeJson(`users/uid/${uid}.json`, updated, true);
      return {ok: true, user: updated};
    },

    async getUserStats(uid, viewerUid) {
      const [followersPaths, followingPaths, userVideos, isFollowMarker] = await Promise.all([
        listFolder(`follows_by_target/${uid}`, 200),
        listFolder(`follows_by_follower/${uid}`, 200),
        this.listVideosByUser(uid, true),
        viewerUid ? readJson(`follows_by_target/${uid}/${viewerUid}.json`) : Promise.resolve(null),
      ]);
      const likeCounts = await Promise.all(
        userVideos.map(async (v) => (await listFolder(`likes/${v.id}`, 200)).length)
      );
      const likesReceivedCount = likeCounts.reduce((acc, n) => acc + n, 0);
      return {
        followersCount: followersPaths.length,
        followingCount: followingPaths.length,
        videosCount: userVideos.length,
        likesReceivedCount,
        isFollowing: Boolean(isFollowMarker),
      };
    },

    async getVideoStats(videoId, creatorUid, viewerUid) {
      const [likePaths, commentPaths, likedDoc, followDoc] = await Promise.all([
        listFolder(`likes/${videoId}`, 200),
        listFolder(`comments/${videoId}`, 200),
        viewerUid ? readJson(`likes/${videoId}/${viewerUid}.json`) : Promise.resolve(null),
        viewerUid ? readJson(`follows_by_target/${creatorUid}/${viewerUid}.json`) : Promise.resolve(null),
      ]);
      return {
        likesCount: likePaths.length,
        commentsCount: commentPaths.length,
        isLiked: Boolean(likedDoc),
        isFollowingCreator: Boolean(followDoc),
      };
    },

    async listApprovedVideos() {
      const paths = await listFolder('videos', 60);
      const raw = await readManyJson<DbVideoRow>(paths);
      const approved = raw
        .filter((v) => v.status === 'approved')
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
      return attachCreatorInfo(approved);
    },

    async listVideosByUser(userId, includeUnapproved) {
      const paths = await listFolder('videos', 100);
      const raw = await readManyJson<DbVideoRow>(paths);
      const filtered = raw
        .filter((v) => v.user_id === userId && (includeUnapproved ? v.status !== 'removed' : v.status === 'approved'))
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
      return attachCreatorInfo(filtered);
    },

    async getVideoById(videoId) {
      const v = await readJson<DbVideoRow>(`videos/${videoId}.json`);
      if (!v) return null;
      const [enriched] = await attachCreatorInfo([v]);
      return enriched || v;
    },

    async createVideo(video) {
      await writeJson(`videos/${video.id}.json`, video, true);
      return (await this.getVideoById(video.id))!;
    },

    async updateVideo(videoId, updates) {
      const existing = await readJson<DbVideoRow>(`videos/${videoId}.json`);
      if (!existing) return;
      await writeJson(
        `videos/${videoId}.json`,
        {
          ...existing,
          title: updates.title,
          description: updates.description,
          hashtags_json: updates.hashtagsJson,
          updated_at: updates.updatedAt,
        },
        true
      );
    },

    async deleteVideo(videoId) {
      const [likePaths, commentPaths] = await Promise.all([
        listFolder(`likes/${videoId}`, 200),
        listFolder(`comments/${videoId}`, 200),
      ]);
      await removePaths([`videos/${videoId}.json`, ...likePaths, ...commentPaths]);
    },

    async getFeedOverlays(viewerUid) {
      const [likeVideoFolders, commentVideoFolders, overlayPaths] = await Promise.all([
        listFolder('likes', 60),
        listFolder('comments', 60),
        listFolder('overlays', 60),
      ]);

      const extraLikes: Record<string, number> = {};
      await Promise.all(
        likeVideoFolders.map(async (folder) => {
          const videoId = folder.replace(/^likes\//, '');
          const items = await listFolder(folder, 200);
          if (items.length > 0) extraLikes[videoId] = items.length;
        })
      );

      const extraComments: Record<string, number> = {};
      await Promise.all(
        commentVideoFolders.map(async (folder) => {
          const videoId = folder.replace(/^comments\//, '');
          const items = await listFolder(folder, 200);
          if (items.length > 0) extraComments[videoId] = items.length;
        })
      );

      const overlays = await readManyJson<DbVideoOverlay>(overlayPaths);
      const extraStats: Record<string, {views: number; shares: number}> = {};
      for (const o of overlays) {
        extraStats[o.video_id] = {views: o.extra_views, shares: o.extra_shares};
      }

      const likedVideoIds: string[] = [];
      let followingUserIds: string[] = [];
      if (viewerUid) {
        const [viewerLikedFolders, viewerFollowPaths] = await Promise.all([
          Promise.all(
            likeVideoFolders.map(async (folder) => {
              const videoId = folder.replace(/^likes\//, '');
              const doc = await readJson(`likes/${videoId}/${viewerUid}.json`);
              return doc ? videoId : null;
            })
          ),
          listFolder(`follows_by_follower/${viewerUid}`, 100),
        ]);
        for (const vid of viewerLikedFolders) {
          if (vid) likedVideoIds.push(vid);
        }
        followingUserIds = viewerFollowPaths.map((p) => p.split('/').pop()!.replace(/\.json$/, ''));
      }

      return {extraLikes, extraComments, extraStats, likedVideoIds, followingUserIds};
    },

    async toggleLike(videoId, uid) {
      const likePath = `likes/${videoId}/${uid}.json`;
      const existing = await readJson(likePath);
      let liked = false;
      if (existing) {
        await removePaths([likePath]);
      } else {
        await writeJson(likePath, {video_id: videoId, user_id: uid, created_at: new Date().toISOString()}, true);
        liked = true;
      }
      const [remaining, vid] = await Promise.all([
        listFolder(`likes/${videoId}`, 200),
        readJson<DbVideoRow>(`videos/${videoId}.json`),
      ]);
      return {
        liked,
        count: remaining.length,
        videoOwner: vid ? {user_id: vid.user_id, title: vid.title, thumbnail_url: vid.thumbnail_url} : null,
      };
    },

    async listComments(videoId) {
      const paths = await listFolder(`comments/${videoId}`, 100);
      const rows = await readManyJson<DbCommentRow>(paths);
      return rows.sort((a, b) => a.created_at.localeCompare(b.created_at));
    },

    async addComment(comment) {
      await writeJson(`comments/${comment.video_id}/${comment.id}.json`, comment, true);
    },

    async getCommentById(videoId, commentId) {
      return readJson<DbCommentRow>(`comments/${videoId}/${commentId}.json`);
    },

    async deleteComment(commentId, videoId) {
      await removePaths([`comments/${videoId}/${commentId}.json`]);
    },

    async recordView(videoId, uid) {
      const vid = await readJson<DbVideoRow>(`videos/${videoId}.json`);
      if (vid) {
        await writeJson(`videos/${videoId}.json`, {...vid, views_count: Number(vid.views_count || 0) + 1}, true);
      } else {
        const cur = (await readJson<DbVideoOverlay>(`overlays/${videoId}.json`)) || {
          video_id: videoId,
          extra_views: 0,
          extra_shares: 0,
        };
        await writeJson(`overlays/${videoId}.json`, {...cur, extra_views: cur.extra_views + 1}, true);
      }
      await writeJson(`history/${uid}/${videoId}.json`, {video_id: videoId, watched_at: new Date().toISOString()}, true);
    },

    async recordShare(videoId) {
      const vid = await readJson<DbVideoRow>(`videos/${videoId}.json`);
      if (vid) {
        await writeJson(`videos/${videoId}.json`, {...vid, shares_count: Number(vid.shares_count || 0) + 1}, true);
      } else {
        const cur = (await readJson<DbVideoOverlay>(`overlays/${videoId}.json`)) || {
          video_id: videoId,
          extra_views: 0,
          extra_shares: 0,
        };
        await writeJson(`overlays/${videoId}.json`, {...cur, extra_shares: cur.extra_shares + 1}, true);
      }
    },

    async toggleFollow(followerUid, targetUid) {
      const p1 = `follows_by_target/${targetUid}/${followerUid}.json`;
      const p2 = `follows_by_follower/${followerUid}/${targetUid}.json`;
      const existing = await readJson(p1);
      if (existing) {
        await removePaths([p1, p2]);
        return {following: false, followersCountDelta: -1};
      }
      const payload = {follower_id: followerUid, following_id: targetUid, created_at: new Date().toISOString()};
      await Promise.all([writeJson(p1, payload, true), writeJson(p2, payload, true)]);
      return {following: true, followersCountDelta: 1};
    },

    async listConnections(targetUid, type) {
      const paths =
        type === 'followers'
          ? await listFolder(`follows_by_target/${targetUid}`, 60)
          : await listFolder(`follows_by_follower/${targetUid}`, 60);
      const uids = paths.map((p) => p.split('/').pop()!.replace(/\.json$/, ''));
      const users = await Promise.all(uids.map((id) => this.getUserByUid(id)));
      return users.filter((u): u is DbUserRow => u !== null);
    },

    async getLikedVideos(uid) {
      const likeVideoFolders = await listFolder('likes', 60);
      const likedIds = (
        await Promise.all(
          likeVideoFolders.map(async (folder) => {
            const videoId = folder.replace(/^likes\//, '');
            const doc = await readJson(`likes/${videoId}/${uid}.json`);
            return doc ? videoId : null;
          })
        )
      ).filter((id): id is string => id !== null);

      const videos = (await Promise.all(likedIds.map((id) => this.getVideoById(id)))).filter(
        (v): v is DbVideoRow => Boolean(v && v.status === 'approved')
      );
      return {likedVideoIds: likedIds, serverVideos: videos};
    },

    async getWatchHistory(uid) {
      const paths = await listFolder(`history/${uid}`, 50);
      const entries = (await readManyJson<{video_id: string; watched_at: string}>(paths)).sort((a, b) =>
        b.watched_at.localeCompare(a.watched_at)
      );
      const videosRaw = await Promise.all(
        entries.map(async (e) => {
          const v = await this.getVideoById(e.video_id);
          return v && v.status === 'approved' ? {...v, watched_at: e.watched_at} : null;
        })
      );
      return {
        entries,
        serverVideos: videosRaw.filter((v): v is DbVideoRow & {watched_at: string} => v !== null),
      };
    },

    async clearWatchHistory(uid) {
      const paths = await listFolder(`history/${uid}`, 100);
      await removePaths(paths);
    },

    async createNotification(notif) {
      const recipient = await this.getUserByUid(notif.user_id);
      if (!recipient) return;
      await writeJson(`notifications/${notif.user_id}/${notif.id}.json`, notif, true);
    },

    async listNotifications(uid) {
      const paths = await listFolder(`notifications/${uid}`, 60);
      const items = await readManyJson<DbNotificationRow>(paths);
      return items.sort((a, b) => b.created_at.localeCompare(a.created_at));
    },

    async markAllNotificationsRead(uid) {
      const items = await this.listNotifications(uid);
      await Promise.all(
        items
          .filter((n) => !n.is_read)
          .map((n) => writeJson(`notifications/${uid}/${n.id}.json`, {...n, is_read: 1}, true))
      );
    },

    async markNotificationRead(uid, notifId) {
      const existing = await readJson<DbNotificationRow>(`notifications/${uid}/${notifId}.json`);
      if (existing) {
        await writeJson(`notifications/${uid}/${notifId}.json`, {...existing, is_read: 1}, true);
      }
    },

    async createReport(report) {
      await writeJson(`reports/${report.id}.json`, {...report, status: 'open'}, true);
    },

    async isFollowingInStore(followerUid, targetUid) {
      const marker = await readJson(`follows_by_target/${targetUid}/${followerUid}.json`);
      return Boolean(marker);
    },

    async listFollowingUids(followerUid) {
      const paths = await listFolder(`follows_by_follower/${followerUid}`, 100);
      return paths.map((p) => p.split('/').pop()!.replace(/\.json$/, ''));
    },

    async hasThreadMessages(threadId) {
      const paths = await listFolder(`dm_threads/${threadId}`, 1);
      return paths.length > 0;
    },

    async sendDirectMessage(msg) {
      await Promise.all([
        writeJson(`dm_threads/${msg.thread_id}/${msg.id}.json`, msg, true),
        writeJson(`dm_user_threads/${msg.sender_id}/${msg.thread_id}.json`, {thread_id: msg.thread_id, updated_at: msg.created_at}, true),
        writeJson(`dm_user_threads/${msg.recipient_id}/${msg.thread_id}.json`, {thread_id: msg.thread_id, updated_at: msg.created_at}, true),
      ]);
    },

    async listThreadMessages(threadId) {
      const paths = await listFolder(`dm_threads/${threadId}`, 150);
      const msgs = await readManyJson<DbDirectMessageRow>(paths);
      return msgs.sort((a, b) => a.created_at.localeCompare(b.created_at));
    },

    async listUserDirectMessages(uid) {
      const threadRefs = await listFolder(`dm_user_threads/${uid}`, 60);
      const threadIds = threadRefs.map((p) => p.split('/').pop()!.replace(/\.json$/, ''));
      const perThread = await Promise.all(
        threadIds.map(async (tid) => {
          const paths = await listFolder(`dm_threads/${tid}`, 30);
          return readManyJson<DbDirectMessageRow>(paths);
        })
      );
      return perThread.flat().sort((a, b) => b.created_at.localeCompare(a.created_at));
    },

    async markThreadMessagesRead(threadId, recipientUid) {
      const paths = await listFolder(`dm_threads/${threadId}`, 150);
      const msgs = await readManyJson<DbDirectMessageRow>(paths);
      const unread = msgs.filter((m) => m.recipient_id === recipientUid && !m.is_read);
      await Promise.all(
        unread.map((m) => writeJson(`dm_threads/${threadId}/${m.id}.json`, {...m, is_read: 1}, true))
      );
      return unread.length;
    },

    async countUnreadDirectMessages(uid) {
      const all = await this.listUserDirectMessages(uid);
      return all.filter((m) => m.recipient_id === uid && !m.is_read).length;
    },
  };
}

let cachedSqlitePromise: Promise<SocialDataStore> | null = null;

export async function resolveSocialStore(
  getSupabaseAdmin: () => SupabaseClient | null
): Promise<SocialDataStore> {
  const isServerless = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
  if (isServerless || process.env.AUTH_STORE === 'supabase') {
    const sb = getSupabaseAdmin();
    if (!sb) {
      throw new Error(
        'Server authentication storage is not configured on Vercel yet. Add SUPABASE_URL, SUPABASE_ANON_KEY, and SUPABASE_SERVICE_ROLE_KEY in Vercel Project Settings → Environment Variables, or enable Email/Password in Firebase Console.'
      );
    }
    return createSupabasePrivateStore(sb);
  }

  if (!cachedSqlitePromise) {
    cachedSqlitePromise = createSqliteStore();
  }
  return cachedSqlitePromise;
}
