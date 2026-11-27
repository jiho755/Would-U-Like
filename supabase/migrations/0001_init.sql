-- 우쥬라익 초기 스키마
-- 방 상태(rooms)는 방장만 바꾸고, 참여자는 자기 답(answers)만 쓴다.
-- 모든 사용자는 Supabase 익명 로그인(auth.uid())으로 식별한다.

-- ───────────────────────── 테이블 ─────────────────────────

create table public.rooms (
  code          text primary key check (code ~ '^[A-Z0-9]{4}$'),
  host_id       uuid not null default auth.uid(),
  status        text not null default 'lobby'
                check (status in ('lobby', 'intro', 'choosing', 'reveal', 'talk', 'ended')),
  pack_id       text not null,
  per_target    int  not null default 3 check (per_target between 1 and 10),
  level         int  not null default 2 check (level between 1 and 3),
  target_order  uuid[] not null default '{}',
  target_index  int  not null default 0,
  q_index       int  not null default 0,
  question_id   text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table public.players (
  room_code  text not null references public.rooms(code) on delete cascade,
  id         uuid not null default auth.uid(),
  name       text not null check (char_length(name) between 1 and 10),
  score      int  not null default 0,
  joined_at  timestamptz not null default now(),
  primary key (room_code, id)
);

create table public.answers (
  room_code  text not null references public.rooms(code) on delete cascade,
  round_key  text not null,                 -- '{target_index}-{q_index}'
  player_id  uuid not null default auth.uid(),
  choice     text not null check (choice in ('A', 'B')),
  created_at timestamptz not null default now(),
  primary key (room_code, round_key, player_id)
);

create index answers_room_round_idx on public.answers (room_code, round_key);

-- updated_at 자동 갱신 (버려진 방 정리에 사용)
create function public.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

create trigger rooms_touch before update on public.rooms
for each row execute function public.touch_updated_at();

-- ───────────────────────── 도우미 함수 (private 스키마) ─────────────────────────
-- RLS 정책 안에서 rooms/players를 다시 읽을 때 재귀를 피하려고 security definer로 두고,
-- API로 노출되지 않는 private 스키마에 둔다.

create schema if not exists private;
grant usage on schema private to authenticated;

create function private.is_room_host(p_room text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from rooms where code = p_room and host_id = auth.uid());
$$;

create function private.is_room_player(p_room text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from players where room_code = p_room and id = auth.uid());
$$;

create function private.room_status(p_room text) returns text
language sql stable security definer set search_path = public as $$
  select status from rooms where code = p_room;
$$;

create function private.current_round_key(p_room text) returns text
language sql stable security definer set search_path = public as $$
  select target_index || '-' || q_index from rooms where code = p_room;
$$;

revoke execute on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated;

-- ───────────────────────── 권한 · RLS ─────────────────────────
-- 새 프로젝트는 테이블 권한이 자동으로 열리지 않으므로 로그인 사용자에게만 부여한다.
grant select, insert, update, delete on public.rooms, public.players, public.answers to authenticated;


alter table public.rooms   enable row level security;
alter table public.players enable row level security;
alter table public.answers enable row level security;

-- rooms: 방 코드를 아는 사람은 읽을 수 있고, 만들기·수정·삭제는 방장만
create policy rooms_select on public.rooms
  for select to authenticated using (true);
create policy rooms_insert on public.rooms
  for insert to authenticated with check (host_id = auth.uid());
create policy rooms_update on public.rooms
  for update to authenticated using (host_id = auth.uid()) with check (host_id = auth.uid());
create policy rooms_delete on public.rooms
  for delete to authenticated using (host_id = auth.uid());

-- players: 같은 방 사람끼리 보기, 대기실에서만 자기 자신으로 입장
create policy players_select on public.players
  for select to authenticated
  using (private.is_room_player(room_code) or private.is_room_host(room_code));
create policy players_insert on public.players
  for insert to authenticated
  with check (id = auth.uid() and private.room_status(room_code) = 'lobby');
create policy players_update_self on public.players      -- 이름 바꾸기
  for update to authenticated using (id = auth.uid()) with check (id = auth.uid());
create policy players_update_host on public.players      -- 점수 저장
  for update to authenticated
  using (private.is_room_host(room_code)) with check (private.is_room_host(room_code));
create policy players_delete on public.players
  for delete to authenticated using (id = auth.uid() or private.is_room_host(room_code));

-- answers: 선택 중에 현재 라운드에만 자기 답 쓰기.
-- 남의 답은 방장만 보고, 참여자는 공개 이후에만 본다.
create policy answers_select on public.answers
  for select to authenticated
  using (
    private.is_room_host(room_code)
    or player_id = auth.uid()
    or (private.is_room_player(room_code)
        and private.room_status(room_code) in ('reveal', 'talk', 'ended'))
  );
create policy answers_insert on public.answers
  for insert to authenticated
  with check (
    player_id = auth.uid()
    and private.is_room_player(room_code)
    and private.room_status(room_code) = 'choosing'
    and round_key = private.current_round_key(room_code)
  );
create policy answers_update on public.answers
  for update to authenticated
  using (player_id = auth.uid() and private.room_status(room_code) = 'choosing')
  with check (player_id = auth.uid() and round_key = private.current_round_key(room_code));
create policy answers_delete on public.answers
  for delete to authenticated using (private.is_room_host(room_code));

-- ───────────────────────── Realtime ─────────────────────────
-- postgres_changes는 RLS를 따르므로, 참여자는 공개 전 남의 답 변경을 받지 못한다.
alter publication supabase_realtime add table public.rooms, public.players, public.answers;

-- 버려진 방 정리는 나중에 pg_cron으로:
-- select cron.schedule('cleanup-rooms', '0 * * * *',
--   $$ delete from public.rooms where updated_at < now() - interval '12 hours' $$);
