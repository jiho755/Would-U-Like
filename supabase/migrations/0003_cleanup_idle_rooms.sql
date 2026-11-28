-- 오래 쓰지 않은 방 자동 정리
-- 방(rooms)이 24시간 넘게 바뀌지 않았으면 지운다. players/answers는 on delete cascade로 같이 지워진다.
-- updated_at은 rooms_touch 트리거가 방이 바뀔 때마다 갱신한다 (게임이 진행되면 매 라운드 갱신).
-- 매시 13분에 한 번 돈다.

create extension if not exists pg_cron;

select cron.unschedule(jobid) from cron.job where jobname = 'cleanup-idle-rooms';

select cron.schedule(
  'cleanup-idle-rooms',
  '13 * * * *',
  $$ delete from public.rooms where updated_at < now() - interval '24 hours' $$
);
