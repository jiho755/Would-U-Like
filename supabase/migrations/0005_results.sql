-- 결과 페이지(브라우저에서 링크로 보는 최종 결과) 저장소
-- 방장이 게임이 끝나면 결과 스냅샷(JSON)을 results 에 넣고, rooms.result_id 에 그 id 를 적어 참여자에게 알린다.
-- 읽기는 get_result RPC 로만 한다 (방에 없던 사람도 로그인 없이 링크를 열 수 있게). 90일 뒤 자동 삭제.

create table public.results (
  id text primary key,
  created_at timestamptz not null default now(),
  room_code text not null,
  host_id uuid not null default auth.uid(),
  payload jsonb not null
);

alter table public.results enable row level security;

-- 넣기: 내 방(방장)에 대해서만. select/update/delete 정책은 없다 (테이블 직접 조회 불가).
create policy results_insert_host on public.results
  for insert to authenticated
  with check (
    host_id = auth.uid()
    and exists (select 1 from public.rooms r where r.code = results.room_code and r.host_id = auth.uid())
  );

grant insert on public.results to authenticated;

-- 방에 결과 id 를 적어 둔다 ("한 판 더"에서 null 로 되돌림). rooms_update 정책이 그대로 적용된다.
alter table public.rooms add column if not exists result_id text;

-- 링크로 열기: id 를 아는 사람만. 로그인(anon 포함) 없이도 호출 가능.
create or replace function public.get_result(p_id text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('id', r.id, 'created_at', r.created_at, 'payload', r.payload)
  from public.results r
  where r.id = p_id
$$;

revoke all on function public.get_result(text) from public;
grant execute on function public.get_result(text) to anon, authenticated;

-- 90일 지난 결과 정리: 매일 04:23
create extension if not exists pg_cron;

select cron.unschedule(jobid) from cron.job where jobname = 'cleanup-old-results';

select cron.schedule(
  'cleanup-old-results',
  '23 4 * * *',
  $$ delete from public.results where created_at < now() - interval '90 days' $$
);
