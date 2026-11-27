# 우쥬라익 (Would-U-Like)

너 마음 맞히기 밸런스게임. 모임에서 한 명(대상자)이 A/B 중 솔직하게 고르고, 나머지가 대상자의 선택을 맞힌 뒤 꼬리 질문으로 이야기를 나누는 게임입니다.

- 방장: 안드로이드 앱(공용 화면)
- 참여자: QR로 들어오는 웹 (설치 없음)
- 실시간: Supabase (Postgres + Realtime + 익명 로그인)

기획서: https://claude.ai/artifact/21SymgoS1sXcQTwk287cnY

## 구조

```
data/
  GUIDE.md            질문 작성 기준
  questions/*.json    팩별 질문 100개씩 (daily, friends, work, family, church, couple)
scripts/
  validate.py         질문 데이터 형식 검사
supabase/migrations/  DB 스키마 + RLS
docs/phase2-spec.md   2단계 명세
web/                  참여자/방장 공용 화면 웹앱 (Vite + React + TypeScript)
.github/workflows/deploy.yml  main 푸시 시 GitHub Pages 배포
```

## 질문 데이터 검사

```
python3 scripts/validate.py data/questions
```

## 웹앱 (web/)

```
cd web
npm install
```

- 개발 서버: `npm run dev` (기본 http://localhost:5173). 실제 Supabase를 쓰려면 `web/.env.local`에
  `.env.example`의 `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`를 복사해 넣는다.
- 방장 화면은 `#/host/방코드`, 참여자는 `#/j/방코드` (QR이 이 주소).
- mock 모드(서버 없이 동작): 주소 뒤에 `?mock=1` (예: http://localhost:5173/?mock=1) 또는 `VITE_BACKEND=mock npm run dev`.
  `localStorage` + `BroadcastChannel`로 같은 브라우저의 탭끼리 상태를 공유하고, 사용자는 탭(sessionStorage)별로 구분한다.
  방장 탭 하나 + 참여자 탭 여러 개를 열어 한 판을 돌려볼 수 있다. 참여자 주소는 방장 화면에 표시된 주소를 그대로 쓴다.
- 단위 테스트(점수/다음 상태/방 코드/질문 뽑기): `npm test`
- E2E(Playwright, mock 모드, 시스템 크롬 `/usr/bin/google-chrome` 사용): `npm run e2e`
- 빌드: `npm run build` (결과는 `web/dist`, base는 `./`)

UI는 `GameApi` 인터페이스만 쓰고, 구현은 `SupabaseApi`(실서비스)와 `MockApi`(테스트) 두 가지다. 게임 규칙은 `src/game/logic.ts`의 순수 함수.
