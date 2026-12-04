-- TikTok BD — Supabase Storage Setup (Free Plan)
-- Run this SQL once in Supabase Dashboard -> SQL Editor -> New Query.

-- 1. Create public-read buckets with Free Plan safe file size & MIME limits
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  (
    'videos',
    'videos',
    true,
    52428800, -- 50 MB max per video (Supabase Free Plan limit)
    array['video/mp4', 'video/webm', 'video/quicktime', 'video/x-m4v', 'video/ogg']
  ),
  (
    'images',
    'images',
    true,
    5242880, -- 5 MB max per thumbnail or avatar
    array['image/jpeg', 'image/png', 'image/webp']
  )
on conflict (id) do update
set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- 2. Public read policy for video playback, thumbnails, and creator avatars
drop policy if exists "TikTok BD public read videos and images" on storage.objects;
create policy "TikTok BD public read videos and images"
on storage.objects
for select
to public
using (bucket_id in ('videos', 'images'));

-- 3. Upload policy enabling server-side uploads using SUPABASE_ANON_KEY (publishable key)
-- Uploads are authenticated and path-scoped on the Express backend via Firebase Auth before reaching Supabase.
drop policy if exists "TikTok BD upload videos and images" on storage.objects;
create policy "TikTok BD upload videos and images"
on storage.objects
for insert
to anon, authenticated
with check (bucket_id in ('videos', 'images'));

-- 4. Thumbnail upsert policy on images bucket
drop policy if exists "TikTok BD update thumbnails" on storage.objects;
create policy "TikTok BD update thumbnails"
on storage.objects
for update
to anon, authenticated
using (bucket_id = 'images' and name like 'thumbnails/%')
with check (bucket_id = 'images' and name like 'thumbnails/%');
