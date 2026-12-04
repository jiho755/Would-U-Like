-- 폰 우선(phone-first) 모델
--   * 방을 만든 사람도 참여자로 같이 플레이한다 → 방장도 공개 전에는 남의 답을 볼 수 없다.
--   * 큰 화면(TV)은 선택 사항: 방 멤버가 아니어도 display_key 를 아는 화면이 get_board 로 읽기만 한다.
--   * 방장이 자리를 비우면 다른 참여자가 진행을 맡거나(take_over_host), 방장이 직접 넘길 수 있다(transfer_host).
-- 이 파일을 적용하기 전에도 앱은 동작한다 (클라이언트가 PGRST202/42883 을 감지해 예전 방식으로 대신한다).
-- 적용 순서는 0007 다음.

-- ───────────────────────── 1. 답 읽기 규칙 ─────────────────────────
-- 예전: 방장은 언제나 모든 답을 읽었다.
-- 이제: 공개 전에는 누구나(방장 포함) 자기 답만. 공개 이후(reveal/talk/ended)에는 방 멤버(방장 포함)가 전부.
drop policy if exists answers_select on public.answers;
create policy answers_select on public.answers
  for select to authenticated
  using (
    player_id = auth.uid()
    or (
      (private.is_room_player(room_code) or private.is_room_host(room_code))
      and private.room_status(room_code) in ('reveal', 'talk', 'ended')
    )
  );
-- answers_insert / answers_update / answers_delete 는 그대로 (넣기·고치기는 본인, 지우기는 현재 방장).
-- 방장이 바뀌어도 위 정책들은 모두 host_id = auth.uid() / private.is_room_host() 로 현재 방장을 보므로 그대로 동작한다.

-- ───────────────────────── 2. 컬럼 ─────────────────────────
-- display_key: TV 화면용 읽기 열쇠. 기본값이 volatile 이라 기존 행도 각자 다른 값으로 채워진다.
-- host_seen_at: 방장 화면이 열려 있는 동안 15초마다 갱신 (host_heartbeat)
alter table public.rooms
  add column if not exists display_key text not null default replace(gen_random_uuid()::text, '-', ''),
  add column if not exists host_seen_at timestamptz;

-- ───────────────────────── 3. 제출 현황 (선택지는 안 알려준다) ─────────────────────────
-- 호출자는 그 방의 멤버(참여자) 또는 방장. 방의 "현재" round_key 에 답을 낸 참여자 id 만 돌려준다.
create or replace function public.round_submissions(p_code text)
returns uuid[]
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_key text;
begin
  select r.target_index || '-' || r.q_index into v_key from public.rooms r where r.code = p_code;
  if v_key is null then
    raise exception '방을 찾을 수 없어요' using errcode = 'P0002';
  end if;
  if not (private.is_room_player(p_code) or private.is_room_host(p_code)) then
    raise exception '방 참여자만 볼 수 있어요' using errcode = '42501';
  end if;
  return coalesce(
    array(
      select a.player_id
      from public.answers a
      join public.players p on p.room_code = a.room_code and p.id = a.player_id
      where a.room_code = p_code and a.round_key = v_key
    ),
    '{}'::uuid[]
  );
end $$;

revoke all on function public.round_submissions(text) from public, anon;
grant execute on function public.round_submissions(text) to authenticated;

-- ───────────────────────── 4. TV(큰 화면) 읽기 ─────────────────────────
-- 로그인 없이 호출 가능 (anon). 코드 + display_key 가 맞아야만 돌려준다 (틀리면 null: 방이 없는 것과 구분하지 않는다).
-- answers 는 공개 이후(reveal/talk/ended)에만 담는다. display_key 는 응답에서 뺀다.
create or replace function public.get_board(p_code text, p_key text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_room public.rooms;
  v_key  text;
begin
  select * into v_room from public.rooms where code = p_code;
  if not found or p_key is null or v_room.display_key is distinct from p_key then
    return null;
  end if;
  v_key := v_room.target_index || '-' || v_room.q_index;
  return jsonb_build_object(
    'room', to_jsonb(v_room) - 'display_key',
    'players', coalesce((
      select jsonb_agg(
        jsonb_build_object('id', p.id, 'name', p.name, 'score', p.score, 'joined_at', p.joined_at)
        order by p.joined_at, p.id)
      from public.players p where p.room_code = p_code
    ), '[]'::jsonb),
    'submitted', to_jsonb(coalesce(
      array(
        select a.player_id
        from public.answers a
        join public.players p on p.room_code = a.room_code and p.id = a.player_id
        where a.room_code = p_code and a.round_key = v_key
      ),
      '{}'::uuid[]
    )),
    'answers', case
      when v_room.status in ('reveal', 'talk', 'ended') then coalesce((
        select jsonb_agg(jsonb_build_object(
          'room_code', a.room_code, 'round_key', a.round_key, 'player_id', a.player_id, 'choice', a.choice))
        from public.answers a where a.room_code = p_code
      ), '[]'::jsonb)
      else '[]'::jsonb
    end
  );
end $$;

revoke all on function public.get_board(text, text) from public;
grant execute on function public.get_board(text, text) to anon, authenticated;

-- ───────────────────────── 5. 방장 넘기기 ─────────────────────────
-- 방장 화면이 열려 있다는 신호. 방장이 아니면 아무 일도 안 한다.
create or replace function public.host_heartbeat(p_code text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.rooms set host_seen_at = now() where code = p_code and host_id = auth.uid();
end $$;

revoke all on function public.host_heartbeat(text) from public, anon;
grant execute on function public.host_heartbeat(text) to authenticated;

-- 방장이 45초 넘게 안 보이면 참여자(players 행이 있는 사람)가 진행을 맡는다.
-- 오류: P0002 방 없음 / 42501 참여자 아님 / 55000 방장이 아직 접속 중
create or replace function public.take_over_host(p_code text)
returns public.rooms
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_room public.rooms;
begin
  select * into v_room from public.rooms where code = p_code for update;
  if not found then
    raise exception '방을 찾을 수 없어요' using errcode = 'P0002';
  end if;
  if auth.uid() is null or not exists (
    select 1 from public.players p where p.room_code = p_code and p.id = auth.uid()
  ) then
    raise exception '방 참여자만 진행을 맡을 수 있어요' using errcode = '42501';
  end if;
  if v_room.host_id = auth.uid() then
    return v_room; -- 이미 내가 방장
  end if;
  -- 신호가 한 번도 없었던 방(예전 클라이언트)은 마지막 변경 시각을 기준으로 본다
  if coalesce(v_room.host_seen_at, v_room.updated_at) > now() - interval '45 seconds' then
    raise exception '방장이 아직 접속 중이에요' using errcode = '55000';
  end if;
  update public.rooms set host_id = auth.uid(), host_seen_at = now() where code = p_code returning * into v_room;
  return v_room;
end $$;

revoke all on function public.take_over_host(text) from public, anon;
grant execute on function public.take_over_host(text) to authenticated;

-- 현재 방장이 다른 참여자(players 행이 있는 사람)에게 진행을 넘긴다.
-- 오류: P0002 방 없음 / 42501 방장 아님 / 23503 받는 사람이 참여자가 아님
create or replace function public.transfer_host(p_code text, p_player uuid)
returns public.rooms
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_room public.rooms;
begin
  select * into v_room from public.rooms where code = p_code for update;
  if not found then
    raise exception '방을 찾을 수 없어요' using errcode = 'P0002';
  end if;
  if v_room.host_id is distinct from auth.uid() then
    raise exception '방장만 진행을 넘길 수 있어요' using errcode = '42501';
  end if;
  if not exists (select 1 from public.players p where p.room_code = p_code and p.id = p_player) then
    raise exception '그 사람은 이 방 참여자가 아니에요' using errcode = '23503';
  end if;
  if p_player = v_room.host_id then
    return v_room;
  end if;
  update public.rooms set host_id = p_player, host_seen_at = now() where code = p_code returning * into v_room;
  return v_room;
end $$;

revoke all on function public.transfer_host(text, uuid) from public, anon;
grant execute on function public.transfer_host(text, uuid) to authenticated;

-- 참고: reveal_round(0007)는 그대로다. 호출자가 현재 방장인지, 대상자가 이번 라운드에 답했는지를 서버에서 확인하고
-- 모든 라운드의 답으로 점수를 다시 계산한다 (security definer 라서 공개 전 답 읽기 제한과 무관하게 동작).
-- 참고: rooms_select 는 로그인한 누구나(방 코드를 알면) 읽을 수 있으므로 display_key 도 그 사람들에게는 보인다.
-- display_key 는 "로그인 없이 코드를 마구 넣어 보는" 접근을 막는 열쇠이지, 이미 방 코드를 아는 로그인 사용자를 막는 장치는 아니다.
-- (클라이언트는 Broadcast 로 방 행을 보낼 때 display_key 를 빼고 보낸다.)
