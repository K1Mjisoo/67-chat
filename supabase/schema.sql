-- 67 chat / Supabase SQL Editor
-- 在目标 Supabase 项目的 SQL Editor 中以 postgres 身份执行本文件。
-- 可重复运行：不删除表，不删除消息或房间；只更新本项目的约束、函数、
-- 触发器、RLS 策略与公开读写权限。请在一个新项目中先执行一次。
--
-- legacy anon JWT 与 sb_publishable_ 公开 key 均映射为 anon 角色，
-- 不要求游客注册，也不要求启用 Supabase 的匿名 Auth 登录开关。

begin;

create table if not exists public.rooms (
  slug text primary key,
  name text not null,
  description text not null default '',
  created_by uuid not null,
  created_at timestamptz not null default now()
);

create table if not exists public.messages (
  id uuid primary key,
  room_slug text not null,
  nickname text not null,
  body text not null check (body = '67'),
  client_id uuid not null,
  created_at timestamptz not null default now()
);

-- DO 守卫让新增约束在重复执行时不会报“已存在”。
do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'public.rooms'::regclass
      and conname = 'chat67_rooms_slug_valid'
  ) then
    alter table public.rooms add constraint chat67_rooms_slug_valid check (
      slug ~ '^[a-z0-9][a-z0-9-]{0,31}$'
      and slug not in ('lobby', 'night', 'ideas')
    );
  end if;

  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'public.rooms'::regclass
      and conname = 'chat67_rooms_name_valid'
  ) then
    alter table public.rooms add constraint chat67_rooms_name_valid check (
      name = btrim(name)
      and char_length(name) between 1 and 24
      and name ~ '[^[:space:]]'
      and name !~ E'[\u0001-\u001F\u007F-\u009F]'
    );
  end if;

  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'public.rooms'::regclass
      and conname = 'chat67_rooms_description_valid'
  ) then
    alter table public.rooms add constraint chat67_rooms_description_valid check (
      description = btrim(description)
      and char_length(description) <= 80
      and description !~ E'[\u0001-\u001F\u007F-\u009F]'
    );
  end if;

  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'public.messages'::regclass
      and conname = 'chat67_messages_body_67'
  ) then
    alter table public.messages add constraint chat67_messages_body_67
      check (body = '67');
  end if;

  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'public.messages'::regclass
      and conname = 'chat67_messages_slug_valid'
  ) then
    alter table public.messages add constraint chat67_messages_slug_valid
      check (room_slug ~ '^[a-z0-9][a-z0-9-]{0,31}$');
  end if;

  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'public.messages'::regclass
      and conname = 'chat67_messages_nickname_valid'
  ) then
    alter table public.messages add constraint chat67_messages_nickname_valid check (
      nickname = btrim(nickname)
      and char_length(nickname) between 1 and 18
      and nickname ~ '[^[:space:]]'
      and nickname !~ E'[\u0001-\u001F\u007F-\u009F]'
    );
  end if;
end
$$;

-- 消息按房间与时间读取；限流按匿名 client_id 与服务器时间读取。
create index if not exists chat67_messages_room_created_idx
  on public.messages (room_slug, created_at desc);
create index if not exists chat67_messages_client_created_idx
  on public.messages (client_id, created_at desc);
create index if not exists chat67_rooms_creator_created_idx
  on public.rooms (created_by, created_at desc);
create index if not exists chat67_rooms_created_idx
  on public.rooms (created_at, slug);

-- SECURITY DEFINER 只用于执行输入校验、服务器时间和基础限流。
-- 固定空 search_path，表名全部带 schema；函数不接收或保存聊天原文。
create or replace function public.chat67_before_message_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  recent_count bigint;
begin
  if new.body is distinct from '67' then
    raise exception using
      errcode = '23514',
      message = '聊天内容只能为「67」，原文不会上传。';
  end if;

  if new.room_slug !~ '^[a-z0-9][a-z0-9-]{0,31}$' then
    raise exception using
      errcode = '23514',
      message = '房间标识需为 1–32 位小写字母、数字或短横线，并以字母或数字开头。';
  end if;

  new.nickname := btrim(new.nickname);
  if new.nickname = ''
     or new.nickname !~ '[^[:space:]]'
     or char_length(new.nickname) > 18
      or new.nickname ~ E'[\u0001-\u001F\u007F-\u009F]' then
    raise exception using
      errcode = '23514',
      message = '昵称不能为空，最多 18 个字符，且不能包含控制字符。';
  end if;

  -- 允许正常网络延迟，但不接受明显偏离的设备时钟。
  -- 最终时间使用数据库 now()，不能利用客户端时间戳绕过一分钟限流。
  if new.created_at < now() - interval '2 minutes'
     or new.created_at > now() + interval '2 minutes' then
    raise exception using
      errcode = 'P0001',
      message = '消息时间与服务器相差过大，请校准设备时间后重试。';
  end if;
  new.created_at := now();

  -- 事务级 advisory lock 让同一 client_id 的并发 INSERT 串行计数。
  -- READ COMMITTED 下，后一个事务取得锁后能看到前一个已提交的消息。
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('chat67:message:' || new.client_id::text, 67001)
  );
  select pg_catalog.count(*) into recent_count
  from public.messages
  where client_id = new.client_id
    and created_at >= now() - interval '1 minute';

  if recent_count >= 12 then
    raise exception using
      errcode = 'P0001',
      message = '发言太快了，请稍等一分钟后再试。';
  end if;

  return new;
end;
$function$;

create or replace function public.chat67_before_room_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  creator_count bigint;
  global_count bigint;
begin
  new.name := btrim(new.name);
  new.description := btrim(new.description);

  if new.slug !~ '^[a-z0-9][a-z0-9-]{0,31}$'
     or new.slug in ('lobby', 'night', 'ideas')
     or new.name = ''
     or new.name !~ '[^[:space:]]'
     or char_length(new.name) > 24
      or new.name ~ E'[\u0001-\u001F\u007F-\u009F]'
     or char_length(new.description) > 80
      or new.description ~ E'[\u0001-\u001F\u007F-\u009F]' then
    raise exception using
      errcode = '23514',
      message = '房间信息无效，请检查房间标识、名称和简介。';
  end if;

  if new.created_at < now() - interval '2 minutes'
     or new.created_at > now() + interval '2 minutes' then
    raise exception using
      errcode = 'P0001',
      message = '房间创建时间与服务器相差过大，请校准设备时间后重试。';
  end if;
  new.created_at := now();

  -- 重复创建已有 slug 必须先允许主键冲突，随后客户端 SELECT 返回旧行；
  -- 不能把重复创建误计为一次新房间，也不能因达到限额而破坏幂等性。
  if exists (select 1 from public.rooms where slug = new.slug) then
    return new;
  end if;

  -- 建房量小，一把事务级全局锁即可同时防止并发绕过两层限流。
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('chat67:rooms:create', 67002)
  );
  select pg_catalog.count(*) into global_count
  from public.rooms
  where created_at >= now() - interval '1 minute';
  if global_count >= 20 then
    raise exception using
      errcode = 'P0001',
      message = '公共建房人数较多，请稍等一分钟后再试。';
  end if;

  select pg_catalog.count(*) into creator_count
  from public.rooms
  where created_by = new.created_by
    and created_at >= now() - interval '10 minutes';
  if creator_count >= 3 then
    raise exception using
      errcode = 'P0001',
      message = '建房太频繁，请十分钟后再试。';
  end if;

  return new;
end;
$function$;

-- 仅替换本项目自己命名的触发器；不会 DROP TABLE，也不会删除任何数据。
drop trigger if exists chat67_message_insert_guard on public.messages;
create trigger chat67_message_insert_guard
before insert on public.messages
for each row execute function public.chat67_before_message_insert();

drop trigger if exists chat67_room_insert_guard on public.rooms;
create trigger chat67_room_insert_guard
before insert on public.rooms
for each row execute function public.chat67_before_room_insert();

-- 匿名与登录用户均能读公开房、提交新记录。客户端没有 UPDATE / DELETE 权限，
-- 本项目也不创建相应策略。RLS 之外同样显式撤销默认表权限。
alter table public.messages enable row level security;
alter table public.rooms enable row level security;

revoke all on table public.messages, public.rooms from public, anon, authenticated;
grant select, insert on table public.messages, public.rooms to anon, authenticated;

-- 重建本项目的四条公开策略，重复运行不会产生重复策略。
drop policy if exists chat67_messages_public_select on public.messages;
create policy chat67_messages_public_select
on public.messages for select to anon, authenticated
using (true);

drop policy if exists chat67_messages_public_insert on public.messages;
create policy chat67_messages_public_insert
on public.messages for insert to anon, authenticated
with check (true);

drop policy if exists chat67_rooms_public_select on public.rooms;
create policy chat67_rooms_public_select
on public.rooms for select to anon, authenticated
using (true);

drop policy if exists chat67_rooms_public_insert on public.rooms;
create policy chat67_rooms_public_insert
on public.rooms for insert to anon, authenticated
with check (true);

-- 触发器由 PostgreSQL 执行，不需要给公开角色额外调用校验函数的权限。
revoke all on function public.chat67_before_message_insert() from public, anon, authenticated;
revoke all on function public.chat67_before_room_insert() from public, anon, authenticated;

-- INSERT 事件足够；FULL 便于 Supabase Realtime 配置与调试。
-- 这不授予客户端更新或删除权限。
alter table public.messages replica identity full;
alter table public.rooms replica identity full;

do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_publication where pubname = 'supabase_realtime'
  ) then
    create publication supabase_realtime;
  end if;

  if not exists (
    select 1 from pg_catalog.pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public' and tablename = 'messages'
  ) then
    alter publication supabase_realtime add table public.messages;
  end if;

  if not exists (
    select 1 from pg_catalog.pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public' and tablename = 'rooms'
  ) then
    alter publication supabase_realtime add table public.rooms;
  end if;
end
$$;

comment on table public.messages is
  '67 chat 公开消息：仅固定内容 67、匿名身份与服务器时间；无客户端更新/删除权限。';
comment on table public.rooms is
  '67 chat 公开自定义房间；lobby、night、ideas 是客户端内置房间。';

commit;

-- 公开匿名写入意味着昵称和 client_id 可以伪造，基础限流不是完整防刷方案。
-- Presence 在线状态由 Supabase Realtime 管理，无需另外创建 Presence 数据表。
