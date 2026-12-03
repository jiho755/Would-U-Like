-- 공개를 서버 한 번으로: 점수 저장 + 방을 'reveal' 로 바꾸기를 하나의 트랜잭션으로.
-- (예전: 답 읽기 → 참여자별 점수 PATCH N번 → rooms PATCH = 순차 왕복 3번)
--
-- 규칙 (web/src/game/logic.ts 의 totalScores / scoreRound 와 같다):
--   * 호출자는 그 방의 방장(auth.uid()) 이어야 한다
--   * 방 상태가 'choosing' 이고 현재 round_key 가 p_expected_round_key 와 같아야 한다
--   * 현재 라운드에 대상자의 답이 있어야 한다 (예전 클라이언트 동작: "대상자가 아직 안 냈어요")
--   * 총점은 저장된 점수에 더하지 않고, 이 방의 모든 라운드 답에서 다시 센다 (재시도해도 같은 결과)
--       - 현재 라운드(target_index, q_index) 이하의 라운드만 센다 (그 뒤 라운드의 답은 무시)
--       - 각 라운드의 대상자 = target_order[t] (배열은 1부터라 t + 1). 대상자가 없거나 그 라운드에 안 냈으면 0점
--       - 대상자와 같은 답을 낸 다른 참여자 +1, 대상자 본인은 0, 틀리거나 안 낸 사람은 0
--       - 현재 players 에 있는 사람만 점수를 갱신한다 (나간 사람의 답은 무시), 점수가 없는 사람은 0 으로 쓴다
--   * 갱신된 rooms 행을 돌려준다 (클라이언트가 바로 화면에 반영)
--
-- 오류 코드: P0002 방 없음 / 42501 방장 아님 / 55000 상태·라운드 불일치 / 23514 대상자 미제출
-- 이 함수가 아직 없으면(미적용) 클라이언트가 예전 3단계 방식으로 대신한다.

create or replace function public.reveal_round(p_code text, p_expected_round_key text)
returns public.rooms
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_room public.rooms;
  v_key  text;
  v_target uuid;
begin
  -- 같은 방의 공개가 겹쳐도 한 번에 하나씩
  select * into v_room from public.rooms where code = p_code for update;
  if not found then
    raise exception '방을 찾을 수 없어요' using errcode = 'P0002';
  end if;
  if v_room.host_id is distinct from auth.uid() then
    raise exception '방장만 공개할 수 있어요' using errcode = '42501';
  end if;

  v_key := v_room.target_index || '-' || v_room.q_index;
  if v_room.status <> 'choosing' or v_key is distinct from p_expected_round_key then
    raise exception '지금은 공개할 수 없어요 (이미 공개됐거나 질문이 바뀌었어요)' using errcode = '55000';
  end if;

  v_target := v_room.target_order[v_room.target_index + 1];
  if v_target is null or not exists (
    select 1 from public.answers a
    where a.room_code = p_code and a.round_key = v_key and a.player_id = v_target
  ) then
    raise exception '대상자가 아직 안 냈어요' using errcode = '23514';
  end if;

  with parsed as (
    select a.player_id, a.choice,
           split_part(a.round_key, '-', 1)::int as t,
           split_part(a.round_key, '-', 2)::int as q
    from public.answers a
    where a.room_code = p_code and a.round_key ~ '^[0-9]+-[0-9]+$'
  ),
  in_range as (
    select * from parsed where (t, q) <= (v_room.target_index, v_room.q_index)
  ),
  scored as (
    -- 예측자의 답 r 이 그 라운드 대상자의 답 tr 과 같으면 +1
    select r.player_id, count(*)::int as pts
    from in_range r
    join in_range tr
      on tr.t = r.t and tr.q = r.q
     and tr.player_id = v_room.target_order[r.t + 1]
    where r.player_id <> tr.player_id and r.choice = tr.choice
    group by r.player_id
  )
  update public.players p
     set score = coalesce((select s.pts from scored s where s.player_id = p.id), 0)
   where p.room_code = p_code;

  update public.rooms set status = 'reveal' where code = p_code returning * into v_room;
  return v_room;
end $$;

revoke all on function public.reveal_round(text, text) from public, anon;
grant execute on function public.reveal_round(text, text) to authenticated;
