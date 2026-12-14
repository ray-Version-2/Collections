-- =============================================================
-- 我的收藏：資料表、權限（只有自己能讀寫）、封面儲存空間
-- 用法：Supabase 後台 → SQL Editor → New query → 整份貼上 → Run
-- 重複執行也沒關係，不會刪掉已有的資料。
-- =============================================================

-- 1. 收藏資料表 -------------------------------------------------
create table if not exists public.items (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  type           text not null check (type in ('book', 'cd', 'vinyl')),   -- 類型：書 / CD / 黑膠
  barcode        text,                                                     -- 條碼（只存數字）
  title          text not null check (char_length(title) between 1 and 500), -- 書名或專輯名
  creator        text,                                                     -- 作者或歌手
  publisher      text,                                                     -- 出版社或唱片公司
  year           smallint check (year between 1000 and 2999),              -- 出版年（西元）
  edition        text,                                                     -- 版本說明（特別版、彩膠顏色…）
  cover_path     text,                                                     -- 封面：存在 Storage 的檔案路徑
  cover_url      text,                                                     -- 封面：原始來源網址（備查用）
  note           text,                                                     -- 備註
  added_at       timestamptz not null default now(),                       -- 加入日期
  updated_at     timestamptz not null default now(),
  source         text,                                                     -- 資料來源（ncl、google、musicbrainz…）
  source_id      text,                                                     -- 來源網站上的編號
  -- 第二版才會用到，先預留 ----------------------------------------
  reading_status text check (reading_status in ('unread', 'reading', 'finished')), -- 閱讀狀態（只給書）
  location       text,                                                     -- 放置地點（台南 / 屏東）
  constraint reading_status_only_for_books check (reading_status is null or type = 'book')
);

create index if not exists items_user_barcode_idx on public.items (user_id, barcode);
create index if not exists items_user_added_idx   on public.items (user_id, added_at desc);

-- 每次修改自動更新 updated_at
create or replace function public.items_set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists items_set_updated_at on public.items;
create trigger items_set_updated_at
  before update on public.items
  for each row execute function public.items_set_updated_at();

-- 2. Row Level Security：每個人只能看到、修改自己的資料 -------------
alter table public.items enable row level security;

revoke all on public.items from anon;  -- 沒登入的人完全碰不到

drop policy if exists "items_select_own" on public.items;
create policy "items_select_own" on public.items
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "items_insert_own" on public.items;
create policy "items_insert_own" on public.items
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "items_update_own" on public.items;
create policy "items_update_own" on public.items
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "items_delete_own" on public.items;
create policy "items_delete_own" on public.items
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- 3. 封面儲存空間（私人，不公開） -----------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('covers', 'covers', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- 檔案放在「自己的使用者編號/」資料夾底下，只有本人能讀寫
drop policy if exists "covers_select_own" on storage.objects;
create policy "covers_select_own" on storage.objects
  for select to authenticated
  using (bucket_id = 'covers' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "covers_insert_own" on storage.objects;
create policy "covers_insert_own" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'covers' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "covers_update_own" on storage.objects;
create policy "covers_update_own" on storage.objects
  for update to authenticated
  using (bucket_id = 'covers' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'covers' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "covers_delete_own" on storage.objects;
create policy "covers_delete_own" on storage.objects
  for delete to authenticated
  using (bucket_id = 'covers' and (storage.foldername(name))[1] = (select auth.uid())::text);
