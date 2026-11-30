-- 라운드별로 어떤 질문이 나왔는지 기록한다 (마지막 결과 화면의 "명장면"용).
-- 형식: { "<targetIndex>-<qIndex>": "<questionId>" }
-- rooms_update/rooms_select 정책이 그대로 적용된다 (방장만 쓰고, 방 코드를 아는 사람은 읽는다).
alter table public.rooms add column round_questions jsonb not null default '{}'::jsonb;
