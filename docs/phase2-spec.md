# 2단계 명세: 실시간 뼈대 (방 만들기 → 입장 → 질문 하나 투표 → 공개)

기획서: https://claude.ai/artifact/21SymgoS1sXcQTwk287cnY
DB 스키마: `supabase/migrations/0001_init.sql` (이미 서울 프로젝트에 적용됨. 수정 금지)

## 목표

브라우저 탭 여러 개(방장 1 + 참여자 3)로 한 라운드를 끝까지 돌릴 수 있다.
방 만들기 → 참여자 QR/코드 입장 → 시작 → 대상자 소개 → 선택(대상자는 본인 선택, 나머지는 예측) → 공개(맞힌 사람 +1점) → 이야기 타임(꼬리 질문) → 다음 질문.
대상자 순환과 최종 결과 화면은 3단계에서 다듬지만, 상태 흐름은 끝까지 이어지게 만든다(대상자당 질문 수가 끝나면 다음 대상자, 모두 끝나면 ended).

## 기술 스택

- Vite + React + TypeScript, 프로젝트 루트는 `web/`
- 라우팅: HashRouter (GitHub Pages에서 새로고침 404 방지)
  - `#/` 홈: "방 만들기"(방장) / "코드로 입장"
  - `#/host/:code` 방장 공용 화면
  - `#/j/:code` 참여자 화면 (QR이 이 주소를 담음)
- `@supabase/supabase-js` v2, `qrcode` (QR 그리기)
- 질문 데이터: 저장소의 `data/questions/*.json`을 빌드 때 import (복사본 만들지 말 것)
- 환경변수: `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` (`.env.example` 값). service_role 키 사용 금지.

## 백엔드 추상화 (중요)

이 개발 환경은 Supabase 서버에 접속할 수 없다. 그래서 `GameApi` 인터페이스 하나에 구현을 두 개 둔다.

- `SupabaseApi`: 실제 서비스용. 익명 로그인(`signInAnonymously`, 세션 있으면 재사용) → 테이블 CRUD + Realtime `postgres_changes` 구독.
- `MockApi`: 테스트용. `localStorage` + `BroadcastChannel`로 같은 출처의 탭끼리 상태를 공유. 사용자 id는 탭마다 `sessionStorage`에 저장한 uuid. **RLS와 같은 규칙을 코드로 흉내 낸다**: 방 상태는 방장만 변경, 답은 choosing 상태의 현재 round_key에만, 공개 전 남의 답은 방장만 조회.
- 선택: URL에 `?mock=1`이 있거나 `VITE_BACKEND=mock`이면 MockApi.

UI 컴포넌트는 `GameApi`만 쓴다. Supabase를 직접 부르지 않는다.

## 데이터와 상태 (DB 스키마와 동일)

- `rooms`: code(대문자·숫자 4자리, 헷갈리는 0/O/1/I 제외), host_id, status(lobby→intro→choosing→reveal→talk→…→ended), pack_id, per_target(기본 3), level(1~3, 이하 수위만 출제), target_order(uuid[]), target_index, q_index, question_id
- `players`: room_code, id, name(1~10자), score
- `answers`: room_code, round_key(`${target_index}-${q_index}`), player_id, choice('A'|'B')

### 상태 전이 (전부 방장이 수행)

1. lobby: 참여자 입장. 2명 이상(대상자 1 + 예측 1)일 때 시작 가능. 권장 3명 이상.
2. 시작: target_order = 참여자 id 무작위 순서, target_index=0, q_index=0 → intro
3. intro → choosing: 질문 뽑기(팩, 수위 ≤ level, 이 방에서 아직 안 나온 질문 중 무작위) → question_id 저장
4. choosing: 모든 참여자 제출 시 방장 화면에 "모두 제출" 표시. 60초 지나면 "안 낸 사람 빼고 공개" 버튼.
5. reveal: 방장이 점수 계산(대상자와 같은 답을 낸 예측자 +1, 대상자 점수 없음) 후 players.score 갱신
6. talk: 틀린 사람 강조 + followWrong, 모두 맞혔으면 followTarget
7. 다음: q_index+1 < per_target → q_index+1 후 choosing / 아니면 target_index+1, q_index=0 → intro / 대상자 다 돌았으면 ended

점수 계산과 다음 상태 계산은 **순수 함수**로 분리해 단위 테스트한다 (`src/game/logic.ts`).

## 화면

방장(공용 화면, 멀리서 보이게 큰 글씨):
- 대기실: QR(참여자 주소), 방 코드, 입장한 사람 목록, 시작 버튼, 팩/수위/대상자당 질문 수 선택
- 대상자 소개: "이번 주인공은 ○○!"
- 선택 중: 질문 A/B, 제출 현황(n/m), 안 낸 사람 이름
- 공개: 대상자의 선택, 맞힌 사람·틀린 사람
- 이야기 타임: 꼬리 질문, 다음 버튼
- 종료: 점수 순위(간단히)

참여자(폰, 버튼 크게):
- 입장(이름 입력) → 대기
- 대상자일 때: "솔직하게 골라주세요" + A/B
- 예측자일 때: "○○는 뭘 골랐을까?" + A/B
- 제출 후: "제출 완료, 공용 화면을 봐주세요"
- 공개 후: 맞았어요/틀렸어요 + 내 점수

방장 본인도 플레이하려면 같은 QR로 자기 폰에서 참여자로 들어온다 (방장 화면은 공용 화면 전용).

## 재접속

- 참여자: 같은 브라우저로 다시 열면 익명 세션(또는 Mock의 저장된 id)으로 같은 자리 복귀
- 방장: 방장 화면을 다시 열면 현재 상태부터 이어서

## 테스트

- 단위 테스트(vitest): 점수 계산, 다음 상태 계산, 방 코드 생성, 질문 뽑기(중복 없음, 수위 필터)
- E2E(Playwright, MockApi): 시스템 크롬 `/usr/bin/google-chrome` 사용. 방장 1 + 참여자 3 페이지로 한 라운드(입장→시작→선택→공개→이야기→다음 질문) 진행, 공개 전 참여자 화면에 남의 답이 안 보이는지, 점수가 맞는지 확인. 같은 브라우저 컨텍스트에서 탭을 열어야 BroadcastChannel이 통한다(참여자 구분은 sessionStorage).
- `npm run build` 통과, `npm test` 통과, `npm run e2e` 통과

## 배포

`.github/workflows/deploy.yml`: main 푸시 시 `web/` 빌드 → GitHub Pages 배포. Vite `base: './'`. 환경변수는 워크플로에 `.env.example`의 공개 값을 넣는다(공개용 키라 저장소에 있어도 됨).

## 하지 말 것

- DB 스키마 수정, service_role 키 사용
- 질문 JSON 수정
- 원격 저장소에 push (커밋까지만)
