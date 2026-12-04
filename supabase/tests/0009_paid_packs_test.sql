-- 0009_paid_packs.sql 시나리오 테스트. 0009 적용 후 psql 로 실행한다 (예: psql "$DB_URL" -f 이 파일).
-- 전체가 트랜잭션이고 마지막에 ROLLBACK 하므로 데이터가 남지 않는다. 실패하면 'FAIL: ...' 메시지로 즉시 멈춘다.
-- 사용자는 auth.users 없이 JWT claims 만 흉내 낸다 (rooms/players/purchases 는 auth.users FK 가 없다).
--   A = 11111111-... (friends 보유자)   B = 22222222-... (미보유)   C = 33333333-... (참여자)
--   E = 55555555-... (pack_all 보유)    D = 44444444-... (방과 무관한 사람)

begin;

-- ── 준비 (슈퍼유저) ──
insert into public.pack_questions (id, pack, level, ko, en) values
  ('zz-test-001', 'friends', 1, '{"a":"가","b":"나","followWrong":"w","followTarget":"t"}', '{"a":"A","b":"B","followWrong":"w","followTarget":"t"}'),
  ('zz-test-002', 'work',    2, '{"a":"다","b":"라","followWrong":"w","followTarget":"t"}', null)
on conflict (id) do nothing;

insert into public.purchases (purchase_token, product_id, user_id, test) values
  ('zz-tok-a', 'pack_friends', '11111111-1111-1111-1111-111111111111', true),
  ('zz-tok-e', 'pack_all',     '55555555-5555-5555-5555-555555555555', true);

-- ── 1. 비보유자(B)는 유료 팩 방을 만들 수 없다 ──
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);

do $$
begin
  begin
    insert into public.rooms (code, host_id, pack_id) values ('ZT01', '22222222-2222-2222-2222-222222222222', 'friends');
    raise exception 'FAIL: 비보유자가 유료 팩 방을 만들 수 있다';
  exception when others then
    if sqlerrm <> 'pack_locked' then raise exception 'FAIL: pack_locked 가 아니라 "%" 발생', sqlerrm; end if;
  end;
  raise notice 'OK 1: 비보유자 유료 팩 방 생성 거부 (pack_locked)';
end $$;

-- B 가 daily 방은 만들 수 있고, 거기서 유료 팩으로 바꾸는 것은 거부된다. 직접 unlocked_packs 를 넣어도 무시된다.
do $$
declare v text[];
begin
  insert into public.rooms (code, host_id, pack_id, unlocked_packs) values ('ZT02', '22222222-2222-2222-2222-222222222222', 'daily', '{friends}');
  select unlocked_packs into v from public.rooms where code = 'ZT02';
  if v <> '{}' then raise exception 'FAIL: insert 시 클라이언트가 unlocked_packs 를 넣을 수 있다: %', v; end if;
  begin
    update public.rooms set pack_id = 'friends' where code = 'ZT02';
    raise exception 'FAIL: 비보유자가 유료 팩으로 전환할 수 있다';
  exception when others then
    if sqlerrm <> 'pack_locked' then raise exception 'FAIL: pack_locked 가 아니라 "%" 발생', sqlerrm; end if;
  end;
  update public.rooms set unlocked_packs = '{friends}' where code = 'ZT02';
  select unlocked_packs into v from public.rooms where code = 'ZT02';
  if v <> '{}' then raise exception 'FAIL: update 로 unlocked_packs 를 바꿀 수 있다: %', v; end if;
  begin
    update public.rooms set pack_id = 'friends' where code = 'ZT02';
    raise exception 'FAIL: unlocked_packs 직접 쓰기 후 유료 팩 전환이 통과했다';
  exception when others then
    if sqlerrm <> 'pack_locked' then raise exception 'FAIL: pack_locked 가 아니라 "%" 발생', sqlerrm; end if;
  end;
  raise notice 'OK 2: 비보유자 전환 거부, 클라이언트의 unlocked_packs 직접 쓰기 무시';
end $$;

-- ── 2. 보유자(A)는 만들고 전환할 수 있다 + unlocked_packs 가 기록된다 ──
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);

do $$
declare v text[];
begin
  insert into public.rooms (code, host_id, pack_id) values ('ZT03', '11111111-1111-1111-1111-111111111111', 'friends');
  select unlocked_packs into v from public.rooms where code = 'ZT03';
  if v <> '{friends}' then raise exception 'FAIL: 보유자 방 생성 후 unlocked_packs 가 {friends} 가 아니다: %', v; end if;

  insert into public.rooms (code, host_id, pack_id) values ('ZT04', '11111111-1111-1111-1111-111111111111', 'daily');
  update public.rooms set pack_id = 'friends' where code = 'ZT04';
  select unlocked_packs into v from public.rooms where code = 'ZT04';
  if v <> '{friends}' then raise exception 'FAIL: 보유자 전환 후 unlocked_packs 가 {friends} 가 아니다: %', v;  end if;

  -- 보유하지 않은 팩(work)은 A 도 못 연다
  begin
    update public.rooms set pack_id = 'work' where code = 'ZT04';
    raise exception 'FAIL: 미보유 팩(work) 전환이 통과했다';
  exception when others then
    if sqlerrm <> 'pack_locked' then raise exception 'FAIL: pack_locked 가 아니라 "%" 발생', sqlerrm; end if;
  end;

  -- 보유자가 직접 unlocked_packs 를 늘려 보려 해도 무시
  update public.rooms set unlocked_packs = '{friends,work}' where code = 'ZT04';
  select unlocked_packs into v from public.rooms where code = 'ZT04';
  if v <> '{friends}' then raise exception 'FAIL: 보유자의 unlocked_packs 직접 쓰기가 반영됐다: %', v; end if;
  raise notice 'OK 3: 보유자 생성/전환 허용, unlocked_packs 기록, 직접 쓰기 무시';
end $$;

-- ── 3. 방장이 바뀌어도 열린 팩은 유지 ──
reset role;
select set_config('request.jwt.claims', '', true);  -- 서버 내부 작업 흉내 (auth.uid() = null)
update public.rooms set host_id = '22222222-2222-2222-2222-222222222222' where code = 'ZT04';
insert into public.players (room_code, id, name) values
  ('ZT04', '22222222-2222-2222-2222-222222222222', 'B'),
  ('ZT04', '33333333-3333-3333-3333-333333333333', 'C');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);

do $$
declare v text[];
begin
  update public.rooms set pack_id = 'daily' where code = 'ZT04';
  update public.rooms set pack_id = 'friends' where code = 'ZT04';   -- B 는 미보유지만 방에서 이미 열렸다
  select unlocked_packs into v from public.rooms where code = 'ZT04';
  if v <> '{friends}' then raise exception 'FAIL: 방장 변경 후 unlocked_packs 유실: %', v; end if;
  begin
    update public.rooms set pack_id = 'work' where code = 'ZT04';
    raise exception 'FAIL: 새 방장이 미보유 팩(work)을 열 수 있다';
  exception when others then
    if sqlerrm <> 'pack_locked' then raise exception 'FAIL: pack_locked 가 아니라 "%" 발생', sqlerrm; end if;
  end;
  raise notice 'OK 4: 방장 변경 후에도 열린 팩 재선택 가능, 다른 유료 팩은 거부';
end $$;

-- ── 4. get_pack ──
-- 보유자 A: 방 없이도 가능
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
do $$
declare r jsonb;
begin
  r := public.get_pack('friends');
  if jsonb_array_length(r) < 1 or not (r @> '[{"id":"zz-test-001"}]'::jsonb) then raise exception 'FAIL: 보유자 get_pack 결과 이상: %', r; end if;
  if (r -> 0) ->> 'id' is null or not (r -> 0 ? 'ko') or not (r -> 0 ? 'en') or not (r -> 0 ? 'level') then
    raise exception 'FAIL: get_pack 항목 모양(id/level/ko/en) 이상: %', r -> 0;
  end if;
  -- 무료 팩은 누구나 (빈 배열이어도 거부되지 않는다)
  perform public.get_pack('daily');
  begin
    perform public.get_pack('work');
    raise exception 'FAIL: 미보유 팩 work get_pack 이 통과했다';
  exception when others then
    if sqlerrm <> 'pack_locked' then raise exception 'FAIL: pack_locked 가 아니라 "%" 발생', sqlerrm; end if;
  end;
  raise notice 'OK 5: get_pack 보유자 허용 / 무료 허용 / 미보유 거부';
end $$;

-- 방 참여자 C (보유자 아님)
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"33333333-3333-3333-3333-333333333333","role":"authenticated"}', true);
do $$
declare r jsonb;
begin
  r := public.get_pack('friends', 'ZT04');
  if jsonb_array_length(r) < 1 then raise exception 'FAIL: 방 참여자 get_pack 이 비었다'; end if;
  begin
    perform public.get_pack('friends');   -- 방 코드 없이는 안 된다
    raise exception 'FAIL: 코드 없이 참여자가 get_pack 통과';
  exception when others then
    if sqlerrm <> 'pack_locked' then raise exception 'FAIL: pack_locked 가 아니라 "%" 발생', sqlerrm; end if;
  end;
  begin
    perform public.get_pack('work', 'ZT04');   -- 그 방에서 열리지 않은 팩
    raise exception 'FAIL: 방에서 열리지 않은 팩이 참여자에게 열렸다';
  exception when others then
    if sqlerrm <> 'pack_locked' then raise exception 'FAIL: pack_locked 가 아니라 "%" 발생', sqlerrm; end if;
  end;
  raise notice 'OK 6: 방 참여자는 열린 팩만 허용';
end $$;

-- 방과 무관한 로그인 사용자 D: 코드만 / 틀린 키는 거부
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"44444444-4444-4444-4444-444444444444","role":"authenticated"}', true);
do $$
begin
  begin
    perform public.get_pack('friends', 'ZT04');
    raise exception 'FAIL: 무관한 사용자가 코드만으로 get_pack 통과';
  exception when others then
    if sqlerrm <> 'pack_locked' then raise exception 'FAIL: pack_locked 가 아니라 "%" 발생', sqlerrm; end if;
  end;
  begin
    perform public.get_pack('friends', 'ZT04', 'wrong-key');
    raise exception 'FAIL: 틀린 display_key 로 get_pack 통과';
  exception when others then
    if sqlerrm <> 'pack_locked' then raise exception 'FAIL: pack_locked 가 아니라 "%" 발생', sqlerrm; end if;
  end;
  raise notice 'OK 7: 무관한 사용자 / 틀린 키 거부';
end $$;

-- display_key 를 아는 TV(anon, 로그인 없음)
reset role;
select set_config('app.zt_key', (select display_key from public.rooms where code = 'ZT04'), true);
set local role anon;
select set_config('request.jwt.claims', '', true);
do $$
declare r jsonb;
begin
  r := public.get_pack('friends', 'ZT04', current_setting('app.zt_key'));
  if jsonb_array_length(r) < 1 then raise exception 'FAIL: display_key 로 get_pack 이 비었다'; end if;
  begin
    perform public.get_pack('friends', 'ZT04');
    raise exception 'FAIL: anon 이 키 없이 get_pack 통과';
  exception when others then
    if sqlerrm <> 'pack_locked' then raise exception 'FAIL: pack_locked 가 아니라 "%" 발생', sqlerrm; end if;
  end;
  begin
    perform public.get_pack('work', 'ZT04', current_setting('app.zt_key'));
    raise exception 'FAIL: 열리지 않은 팩이 display_key 로 열렸다';
  exception when others then
    if sqlerrm <> 'pack_locked' then raise exception 'FAIL: pack_locked 가 아니라 "%" 발생', sqlerrm; end if;
  end;
  raise notice 'OK 8: display_key 허용 (열린 팩만)';
end $$;

-- pack_questions / purchases 는 직접 읽거나 쓸 수 없다
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
do $$
declare n int;
begin
  begin
    perform 1 from public.pack_questions limit 1;
    raise exception 'FAIL: authenticated 가 pack_questions 를 직접 읽을 수 있다';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.purchases (purchase_token, product_id, user_id) values ('zz-fake', 'pack_all', '22222222-2222-2222-2222-222222222222');
    raise exception 'FAIL: authenticated 가 purchases 에 쓸 수 있다';
  exception when insufficient_privilege then null;
  end;
  select count(*) into n from public.purchases;   -- RLS: 자기 행만 → B 는 0
  if n <> 0 then raise exception 'FAIL: B 가 남의 purchases 를 본다 (%건)', n; end if;
  raise notice 'OK 9: pack_questions/purchases 직접 접근 차단';
end $$;

-- ── 5. my_packs ──
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"55555555-5555-5555-5555-555555555555","role":"authenticated"}', true);
do $$
declare r text[];
begin
  r := public.my_packs();
  if cardinality(r) <> 5 or not (r @> array['friends','work','family','church','couple']) then
    raise exception 'FAIL: pack_all 의 my_packs 가 5팩이 아니다: %', r;
  end if;
  raise notice 'OK 10: pack_all 보유자 my_packs = 5팩';
end $$;

select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
do $$
declare r text[];
begin
  r := public.my_packs();
  if r <> array['friends'] then raise exception 'FAIL: friends 보유자의 my_packs: %', r; end if;
  raise notice 'OK 11: 개별 구매 my_packs = {friends}';
end $$;

reset role;
do $$ begin raise notice '모든 0009 테스트 통과 (ROLLBACK 합니다)'; end $$;
rollback;
