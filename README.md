# 니픽내픽

너 마음 맞히기 밸런스게임. 모임에서 한 명(대상자)이 A/B 중 솔직하게 고르고, 나머지가 대상자의 선택을 맞힌 뒤 꼬리 질문으로 이야기를 나누는 게임입니다.

- 폰 우선: 누구나 자기 폰에서 방을 만들고(만든 사람도 같이 플레이, 진행 버튼은 만든 사람 폰 아래 "진행" 바), 나머지는 QR로 들어오는 웹 (설치 없음)
- 큰 화면은 선택: 만든 사람 폰의 "TV로 보기"로 태블릿·TV·노트북에 읽기 전용 화면(`#/tv/방코드?k=열쇠`)을 띄운다
- 실시간: Supabase (Postgres + Realtime + 익명 로그인)

기획서: https://claude.ai/artifact/21SymgoS1sXcQTwk287cnY

## 구조

```
data/
  GUIDE.md            질문 작성 기준
  questions/*.json    팩별 질문 120개씩(순한맛 40·중간맛 40·매운맛 40) (daily, friends, work, family, church, couple)
scripts/
  validate.py         질문 데이터 형식 검사
supabase/migrations/  DB 스키마 + RLS
docs/phase2-spec.md   2단계 명세
web/                  참여자/방장 공용 화면 웹앱 (Vite + React + TypeScript)
.github/workflows/deploy.yml  main 푸시 시 GitHub Pages 배포
.github/workflows/android.yml main 푸시 시 안드로이드 디버그 APK 빌드·릴리스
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
- 모든 폰은 `#/j/방코드` (QR이 이 주소, 방을 만든 사람은 방장 진행 바가 추가로 붙는다). 옛 `#/host/방코드` 는 `#/j/방코드` 로 넘어간다. 큰 화면은 `#/tv/방코드?k=열쇠`.
- mock 모드(서버 없이 동작): 주소 뒤에 `?mock=1` (예: http://localhost:5173/?mock=1) 또는 `VITE_BACKEND=mock npm run dev`.
  `localStorage` + `BroadcastChannel`로 같은 브라우저의 탭끼리 상태를 공유하고, 사용자는 탭(sessionStorage)별로 구분한다.
  방 만든 탭 하나 + 참여자 탭 여러 개를 열어 한 판을 돌려볼 수 있다. 참여자 주소는 대기실에 표시된 주소를 그대로 쓴다. `&away=3000` 을 붙이면 방장 자리 비움 판정("진행 맡기")이 3초로 줄어든다.
- 단위 테스트(점수/다음 상태/방 코드/질문 뽑기): `npm test`
- E2E(Playwright, mock 모드, 시스템 크롬 `/usr/bin/google-chrome` 사용): `npm run e2e`
- 빌드: `npm run build` (결과는 `web/dist`, base는 `./`)

UI는 `GameApi` 인터페이스만 쓰고, 구현은 `SupabaseApi`(실서비스)와 `MockApi`(테스트) 두 가지다. 게임 규칙은 `src/game/logic.ts`의 순수 함수.

## 안드로이드 앱

방을 만드는 사람은 이 앱을 쓸 수 있고, **참여자는 앱 설치 없이 웹 링크/QR**(https://jiho755.github.io/nipickneapick_01/)로 들어옵니다.
앱은 `web/`을 Capacitor로 감싼 것이며 (`web/android`), 앱 안에서 만드는 공유 링크·QR은 항상 `VITE_PUBLIC_WEB_URL`(기본 위 주소) 기준입니다.

### APK 받는 법
1. 폰에서 https://github.com/jiho755/nipickneapick_01/releases/tag/android-debug 를 연다. (main에 web/ 변경이 푸시될 때마다 갱신되는 prerelease)
2. `wouldulike-debug.apk`를 내려받아 연다. (Actions 탭의 실행 결과 Artifacts `wouldulike-debug-apk`에서도 받을 수 있음)
3. '출처를 알 수 없는 앱' 설치 허용 안내가 뜨면, 사용 중인 브라우저/파일 앱에 대해 이번 설치를 허용한다. (설정 > 앱 > 특별한 앱 액세스 > 알 수 없는 앱 설치)
4. 디버그 서명 앱이라 Play 보호 경고가 나올 수 있다. '그래도 설치'를 선택한다.

디버그 APK는 GitHub Pages 웹을 직접 불러온다(`CAP_SERVER_URL`). 화면·기능 변경은 웹 배포 후 **앱을 완전히 종료했다 다시 켜면** 반영되고, APK를 다시 받을 필요가 없다. (GitHub Pages 캐시 때문에 배포 후 최대 10분쯤 걸릴 수 있음.) 앱 이름·아이콘·권한 같은 네이티브 설정을 바꿨을 때만 APK를 다시 설치한다.

### 로컬에서 앱 갱신 (Android SDK 필요)
```
cd web
npm run build && npx cap sync android
cd android && ./gradlew assembleDebug
```
