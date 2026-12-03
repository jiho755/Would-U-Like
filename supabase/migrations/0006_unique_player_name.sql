-- 같은 방 안에서 닉네임 중복 금지 (앞뒤 공백 제거 + 안쪽 공백 합치기 + 대소문자 무시)
-- 이미 같은 이름이 있는 방이 있으면 인덱스 생성이 실패하므로 적용 전에 확인할 것.
create unique index if not exists players_room_name_unique
  on public.players (room_code, lower(regexp_replace(btrim(name), '\s+', ' ', 'g')));
