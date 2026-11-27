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
```

## 질문 데이터 검사

```
python3 scripts/validate.py data/questions
```
