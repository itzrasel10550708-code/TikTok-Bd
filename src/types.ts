export type UserRole = 'user' | 'admin';

export interface UserProfile {
  id: string;
  uid: string;
  email?: string;
  username: string;
  display_name: string;
  bio: string;
  avatar_url: string;
  role: UserRole;
  is_banned: boolean;
  followers_count: number;
  following_count: number;
  likes_received_count: number;
  videos_count: number;
  is_following?: boolean;
  created_at: string;
}

export type VideoStatus = 'approved' | 'pending' | 'flagged' | 'removed';

export interface VideoItem {
  id: string;
  user_id: string;
  title: string;
  description: string;
  hashtags: string;
  hashtag_list: string[];
  video_url: string;
  storage_path: string;
  thumbnail_url: string;
  views_count: number;
  shares_count: number;
  likes_count: number;
  comments_count: number;
  status: VideoStatus;
  moderation_note: string;
  created_at: string;
  updated_at: string;
  creator_username: string;
  creator_display_name: string;
  creator_avatar_url: string;
  is_liked: boolean;
  is_following_creator: boolean;
  watched_at?: string;
}

export interface CommentReply {
  id: string;
  video_id: string;
  user_id: string;
  parent_id: string | null;
  content: string;
  created_at: string;
  username: string;
  display_name: string;
  avatar_url: string;
}

export interface CommentItem extends CommentReply {
  replies: CommentReply[];
}

export type NotificationType = 'like' | 'comment' | 'reply' | 'follow' | 'moderation' | 'system';

export interface NotificationItem {
  id: string;
  user_id: string;
  actor_id: string | null;
  type: NotificationType;
  video_id: string | null;
  message: string;
  is_read: boolean;
  created_at: string;
  actor_username?: string;
  actor_display_name?: string;
  actor_avatar_url?: string;
  video_title?: string;
  video_thumbnail_url?: string;
}

export type ReportStatus = 'open' | 'resolved' | 'dismissed';

export interface ReportItem {
  id: string;
  reporter_id: string;
  video_id: string;
  reason: string;
  details: string;
  status: ReportStatus;
  resolved_by: string | null;
  created_at: string;
  resolved_at: string | null;
  reporter_username: string;
  video_title: string;
  video_url: string;
  video_thumbnail_url: string;
  video_status: VideoStatus;
  creator_username: string;
}

export interface AdminStats {
  total_users: number;
  total_videos: number;
  pending_videos: number;
  flagged_videos: number;
  open_reports: number;
  total_likes: number;
  total_comments: number;
  total_views: number;
}

export interface ChatPartnerInfo {
  uid: string;
  username: string;
  display_name: string;
  avatar_url: string;
  is_following?: boolean;
}

export interface DirectMessage {
  id: string;
  thread_id: string;
  sender_id: string;
  recipient_id: string;
  content: string;
  is_read: boolean;
  created_at: string;
}

export interface ChatThreadSummary {
  thread_id: string;
  partner: ChatPartnerInfo;
  last_message: string;
  last_message_at: string;
  last_sender_id: string;
  unread_count: number;
  can_message: boolean;
}
