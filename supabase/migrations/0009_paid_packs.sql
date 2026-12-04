-- 유료 질문 팩 (일상팩 daily 는 무료, 앱 번들 포함)
--   * 유료 팩 질문 원문은 pack_questions 에만 두고 get_pack RPC 로만 읽는다.
--   * 구매 기록(purchases)은 Edge Function(verify-purchase, service_role)만 쓴다.
--   * 유료 팩은 그 팩을 보유한 사람이 방장일 때 열 수 있고, 한 번 열면 rooms.unlocked_packs 에 남는다.
-- 적용 순서는 0008 다음. 그 다음 시드(scripts/make-paid-seed.py) → Edge Function 배포.

-- ───────────────────────── 1. 테이블 ─────────────────────────
create table if not exists public.pack_questions (
  id         text primary key,
  pack       text not null,
  level      int  not null check (level between 1 and 3),
  ko         jsonb not null,            -- {a, b, followWrong, followTarget}
  en         jsonb,
  updated_at timestamptz not null default now()
);
create index if not exists pack_questions_pack_idx on public.pack_questions (pack);

alter table public.pack_questions enable row level security;
-- 정책을 두지 않는다 + 권한 전부 회수: get_pack RPC(security definer)로만 읽는다.
revoke all on public.pack_questions from public, anon, authenticated;

create table if not exists public.purchases (
  purchase_token text primary key,
  product_id     text not null,
  order_id       text,
  user_id        uuid not null,
  purchase_time  timestamptz,
  test           boolean not null default false,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index if not exists purchases_user_idx on public.purchases (user_id);

alter table public.purchases enable row level security;
revoke all on public.purchases from public, anon, authenticated;
grant select on public.purchases to authenticated;
-- 쓰기(insert/update/delete)는 정책도 권한도 없다. Edge Function 이 service_role 로만 쓴다.
grant select, insert, update, delete on public.purchases to service_role;
grant select, insert, update, delete on public.pack_questions to service_role;

drop policy if exists purchases_select_own on public.purchases;
create policy purchases_select_own on public.purchases
  for select to authenticated using (user_id = auth.uid());

-- ───────────────────────── 2. 도우미 함수 (private) ─────────────────────────
create or replace function private.paid_pack_ids() returns text[]
language sql immutable set search_path = '' as $$
  select array['friends', 'work', 'family', 'church', 'couple']::text[];
$$;

-- 그 사용자가 보유한 유료 팩. pack_all 이면 전부, 아니면 pack_<id> 구매분.
create or replace function private.owned_packs(uid uuid) returns text[]
language sql stable security definer set search_path = '' as $$
  select case
    when uid is null then '{}'::text[]
    when exists (select 1 from public.purchases p where p.user_id = uid and p.product_id = 'pack_all')
      then private.paid_pack_ids()
    else coalesce(
      array(
        select pk
        from unnest(private.paid_pack_ids()) as pk
        where exists (select 1 from public.purchases p where p.user_id = uid and p.product_id = 'pack_' || pk)
      ),
      '{}'::text[]
    )
  end;
$$;

-- API 로 노출되지 않는 내부 함수: security definer 함수들만 부른다.
revoke execute on function private.paid_pack_ids() from public, anon, authenticated;
revoke execute on function private.owned_packs(uuid) from public, anon, authenticated;

-- ───────────────────────── 3. rooms.unlocked_packs + 가드 트리거 ─────────────────────────
alter table public.rooms
  add column if not exists unlocked_packs text[] not null default '{}';

create or replace function public.rooms_pack_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
begin
  -- unlocked_packs 는 클라이언트가 직접 못 바꾼다.
  if tg_op = 'INSERT' then
    new.unlocked_packs := '{}';
  else
    new.unlocked_packs := old.unlocked_packs;
  end if;

  -- 서버 내부 작업(auth.uid() 없음)은 팩 검사를 건너뛴다.
  if v_uid is null then
    return new;
  end if;

  if new.pack_id = any (private.paid_pack_ids())
     and (tg_op = 'INSERT' or new.pack_id is distinct from old.pack_id)
     and not (new.pack_id = any (new.unlocked_packs)) then
    if new.pack_id = any (private.owned_packs(v_uid)) then
      new.unlocked_packs := array_append(new.unlocked_packs, new.pack_id);
    else
      raise exception 'pack_locked' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;

revoke execute on function public.rooms_pack_guard() from public, anon, authenticated;

drop trigger if exists rooms_pack_guard on public.rooms;
create trigger rooms_pack_guard before insert or update on public.rooms
for each row execute function public.rooms_pack_guard();

-- ───────────────────────── 4. RPC ─────────────────────────
-- 질문 받기. 허용: 무료 팩 / 내가 보유한 팩 / (방 코드 + 그 방에서 열린 팩 + 방 멤버 또는 display_key)
create or replace function public.get_pack(p_pack text, p_code text default null, p_key text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_room    public.rooms;
  v_allowed boolean := false;
begin
  if not (p_pack = any (private.paid_pack_ids())) then
    v_allowed := true;
  elsif p_pack = any (private.owned_packs(auth.uid())) then
    v_allowed := true;
  elsif p_code is not null then
    select * into v_room from public.rooms where code = p_code;
    if found and p_pack = any (v_room.unlocked_packs) then
      if private.is_room_player(p_code)
         or private.is_room_host(p_code)
         or (p_key is not null and p_key = v_room.display_key) then
        v_allowed := true;
      end if;
    end if;
  end if;

  if not v_allowed then
    raise exception 'pack_locked' using errcode = 'P0001';
  end if;

  return coalesce((
    select jsonb_agg(
      jsonb_build_object('id', q.id, 'level', q.level, 'ko', q.ko, 'en', q.en)
      order by q.id)
    from public.pack_questions q
    where q.pack = p_pack
  ), '[]'::jsonb);
end $$;

revoke all on function public.get_pack(text, text, text) from public;
grant execute on function public.get_pack(text, text, text) to anon, authenticated;

-- 내가 보유한 유료 팩 목록
create or replace function public.my_packs() returns text[]
language sql stable security definer set search_path = '' as $$
  select private.owned_packs(auth.uid());
$$;

revoke all on function public.my_packs() from public, anon;
grant execute on function public.my_packs() to authenticated;
