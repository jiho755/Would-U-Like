-- 앱에 필요 없는 테이블 권한 정리 (기본 부여분 중 TRUNCATE/REFERENCES/TRIGGER)
revoke truncate, references, trigger on public.rooms, public.players, public.answers from anon, authenticated;
