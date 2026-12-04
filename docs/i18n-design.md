# 다국어(한국어/영어) 설계

## 목표
- 홈 화면 왼쪽 위(가이드 버튼 반대편)에 언어 선택: 한국어 / English
- 화면 문구 전체 + 질문 721개 영어 지원
- 같은 방 안에서도 폰마다 자기 언어로 본다 (방에는 질문 id만 저장되므로 서버 변경 없음)

## 1. 언어 상태 — `web/src/i18n/`
- `type Lang = 'ko' | 'en'`
- 저장: localStorage `wul:lang` (try/catch). 저장값 없으면 `navigator.languages`에서 `ko*`가 있으면 ko, 아니면 en.
  `navigator`가 없는 환경(vitest node)에서는 ko.
- `getLang()`, `setLang(l)`, `subscribeLang(fn)`, React 훅 `useLang()` (useSyncExternalStore), `useT()`.
- setLang 시 `document.documentElement.lang`, `document.title` 갱신.
- 사전: `ko.ts`가 원본(`as const`), `en.ts`는 `Record<keyof typeof ko, string>` 타입 → 키 누락이 tsc 에러.
- `t(key, vars?)`: `{name}` 치환. 영어 복수형은 `plural(n, one, other)` 헬퍼 또는 키 분리 (`…_one`/`…_other`).
- 두 사전 모두 번들 (약 600문구라 lazy 불필요).

## 2. 질문 번역 — `data/questions/en/<pack>.json`
- 형식: 한국어 파일과 같은 순서의 배열 `{ id, a, b, followWrong, followTarget }` (pack/level은 한국어 원본에서).
- `questions.ts`: 별도 glob `../../../data/questions/en/*.json`.
  `loadPack(packId)`는 ko 원본 + (현재 언어가 en이면) en 덮어쓰기 파일을 읽는다.
  `getQuestion(id)` / `getPackSync`는 현재 언어 기준으로 병합된 객체 반환 (언어별 캐시). 번역이 없는 id는 한국어로 대체.
  언어가 바뀌면 listeners 알림 → `usePack`/`useQuestion`이 `useLang()`을 구독해 다시 그림.
- 글자 수 기준(영어): a/b ≤ 32자, follow ≤ 80자. 질문 카드 UI가 2줄 줄바꿈을 버티는지 확인.

## 3. 라벨
- 팩: daily Everyday · friends Friends · work Work · family Family · church Church · couple Couples
- 수위: 순한맛 Mild · 중간맛 Medium · 매운맛 Spicy
- 앱 이름: ko `니픽내픽` / en `Nipick Naepick`. 태그라인 en: `Guess what your friend picks — a balance game`
- 홈 로고는 두 색으로 나눠 칠함 → 언어별로 앞/뒤 조각을 사전에 둔다 (`니픽`+`내픽`, `Nipick `+`Naepick`).

## 4. 결과 스냅샷 (`/r/:id`, 서버에 얼려 저장)
- 추가 필드(선택, v는 1 유지): `lang`, `highlights[].questionId`.
- 결과 페이지: 보는 사람 언어 == 스냅샷 lang(없으면 ko)이면 저장된 문구 그대로.
  다르면 팩/수위 라벨·명장면 라벨은 id/kind로 다시 번역하고, questionId가 있으면 그 언어로 질문을 읽어 a/b/choiceText를 바꾼다. 실패하면 저장 문구.
- 이름(닉네임)은 사용자 입력이라 그대로.

## 5. 그 밖에 바꿀 것
- 공유 문구(share.ts), 결과 카드 이미지(shareCard.ts), 날짜(formatDate: en은 `Dec 4, 2026`), aria-label, 확인 팝업, 오류 문구, 가이드 페이지 전체, TV 화면.
- privacy.html은 이번 범위 밖 (한국어 유지).
- 안드로이드 런처 이름은 그대로 (다음 릴리스 때 values-en 고려).

## 6. 테스트
- Playwright 설정에 `locale: 'ko-KR'` (기존 e2e는 한국어 문구로 찾음).
- 새 unit: 언어 감지/저장/치환, en 사전 완전성(빈 문자열 없음, 한글 없음), 질문 덮어쓰기·대체, 스냅샷 재번역.
- 새 e2e: 홈에서 English 선택 → 문구 영어, 새로고침 후 유지, 방 만들기 후 질문 영어.
- `scripts/validate.py`: en 파일 id/순서/키/한글 없음/글자 수 검사 추가.
