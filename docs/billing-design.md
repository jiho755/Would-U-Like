# 유료 팩 결제 설계 (2단계 + 3단계)

## 정책 (확정)
- 일상팩(daily): 무료, 앱 번들에 포함 (ko + en).
- 유료 팩: friends, work, family, church, couple — 각 ₩1,000. 묶음 `pack_all` ₩3,900 (5팩 전부).
- Play 상품 ID: `pack_friends`, `pack_work`, `pack_family`, `pack_church`, `pack_couple`, `pack_all`. 모두 일회성, 소모되지 않음 (consume 하지 않고 acknowledge만).
- 유료 팩은 **앱에서 만든 방**에서만, 그 팩을 산 사람이 방장일 때 열 수 있다. 한 번 연 팩은 방의 `unlocked_packs`에 남아 방장이 바뀌어도 그 방에서 계속 쓴다.
- 웹(브라우저)에서는 구매 불가. 방장의 익명 계정에 구매 기록이 없으므로 서버가 일상팩만 허용한다.
- 방 참여자(플레이어)와 TV 화면은 그 방에서 열린 팩의 질문을 받을 수 있다.
- 구매 복원: Play의 보유 구매 목록을 서버에 다시 확인해 현재 익명 계정에 연결한다. 재설치하면 앱 시작 때 자동으로 복원하고, 수동 버튼도 있다.

## 1. 데이터베이스 — `supabase/migrations/0009_paid_packs.sql`
- `public.pack_questions(id text pk, pack text not null, level int not null check 1..3, ko jsonb not null, en jsonb, updated_at timestamptz default now())`
  - ko/en 형식: `{a, b, followWrong, followTarget}`
  - RLS를 켜고 정책은 두지 않는다. anon/authenticated 권한은 모두 회수하고, 아래 RPC로만 읽는다.
- `public.purchases(purchase_token text pk, product_id text not null, order_id text, user_id uuid not null, purchase_time timestamptz, test boolean default false, created_at, updated_at)`
  - RLS: `select` 자기 행만(user_id = auth.uid()). insert/update/delete 정책은 두지 않는다. 쓰기는 Edge Function(service_role)만 한다.
- `private.paid_pack_ids()` → `{friends,work,family,church,couple}` (immutable)
- `private.owned_packs(uid uuid) returns text[]`: 그 uid의 purchases에서 `pack_all`이면 전부, 아니면 `pack_<id>`에 해당하는 팩
- `alter table rooms add column unlocked_packs text[] not null default '{}'`
- 트리거 `rooms_pack_guard` (BEFORE INSERT OR UPDATE ON rooms, security definer):
  - INSERT: 클라이언트가 보낸 unlocked_packs는 무시하고 `'{}'`에서 시작한다.
  - UPDATE: `new.unlocked_packs := old.unlocked_packs` (클라이언트는 직접 못 바꾼다)
  - pack_id가 유료이고 (INSERT이거나 pack_id가 바뀌었고) 이미 unlocked_packs에 없으면:
    - auth.uid()가 그 팩을 보유하면 unlocked_packs에 추가
    - 아니면 `raise exception 'pack_locked' using errcode = 'P0001'`
  - auth.uid()가 null(서버 내부 작업)이면 pack 검사를 건너뛴다. reveal_round 같은 security definer RPC는 pack_id를 바꾸지 않으므로 영향이 없다.
- RPC `public.get_pack(p_pack text, p_code text default null, p_key text default null) returns jsonb` (security definer, stable)
  - 허용 조건은 다음 중 하나:
    - 팩이 유료가 아님
    - p_pack ∈ owned_packs(auth.uid())
    - p_code의 방이 있고, p_pack ∈ room.unlocked_packs이며, (호출자가 방 플레이어/방장이거나 p_key = room.display_key)
  - 반환: `[{id, level, ko:{...}, en:{...}|null}]` (id 순)
  - 거부: `raise exception 'pack_locked'`
  - grant execute to anon, authenticated
- RPC `public.my_packs() returns text[]` (security definer) → owned_packs(auth.uid()). grant to authenticated.

## 2. 질문 원문 이전
- `data/questions/{friends,work,family,church,couple}.json`과 `data/questions/en/` 같은 이름 파일 → `data/private/questions/…`(gitignore)로 옮긴다. 저장소에는 daily(ko/en)만 남긴다.
- `scripts/make-paid-seed.py <private_dir>` → `pack_questions` upsert SQL을 stdout으로 출력 (ko+en 병합). 시드는 MCP execute_sql로 넣고 커밋하지 않는다.
- `scripts/validate.py`: 공개 dir + (있으면) private dir 모두 검사한다.

## 3. Edge Function — `supabase/functions/verify-purchase/index.ts` (Deno)
- POST `{ productId, purchaseToken }`, Authorization: 사용자 JWT (익명 로그인). verify_jwt = true.
- 시크릿:
  - `GOOGLE_SERVICE_ACCOUNT_JSON`: 없으면 503 `{error:'not_configured'}`
  - `PLAY_PACKAGE_NAME`: 기본값 `com.zihozium.nipicknaepick`
- 처리 순서:
  1. productId가 목록에 있는지 확인
  2. 서비스 계정으로 OAuth 토큰 발급 (RS256 JWT, WebCrypto, scope androidpublisher)
  3. `GET https://androidpublisher.googleapis.com/androidpublisher/v3/applications/{pkg}/purchases/products/{productId}/tokens/{token}`
  4. `purchaseState`:
     - 0 = 구매 완료 → 다음 단계
     - 2 = 대기 → `{status:'pending'}`
     - 그 밖 → 402
  5. `acknowledgementState == 0`이면 `:acknowledge` POST
  6. purchases upsert (on conflict purchase_token → user_id = 호출자. 복원 시 재연결)
  7. `{status:'ok', packs: owned_packs}` 반환
- `purchaseType == 0`(테스트 구매)은 test=true로 저장하고 허용한다.

## 4. Android 플러그인 — `PlayBillingPlugin.java` (로컬, MainActivity에 등록)
- 의존성: `com.android.billingclient:billing:9.1.0` (BILLING 권한은 라이브러리 매니페스트로 병합)
- 메서드:
  - `getProducts({ids})` → `{products:[{id,title,price,priceMicros,currency}]}`
  - `purchase({productId})` → `{status:'purchased'|'pending'|'cancelled'|'error', purchaseToken?, orderId?, message?}`
  - `getPurchases()` → `{purchases:[{productId,purchaseToken,state,acknowledged}]}` (INAPP)
- consume/acknowledge는 하지 않는다 (서버가 acknowledge). `enablePendingPurchases(PendingPurchasesParams…enableOneTimeProducts())`

## 5. 클라이언트
- `web/src/billing/catalog.ts`:
  - FREE_PACKS = ['daily'], PAID_PACKS
  - productOf(pack), packsOf(product)
  - 대체 가격 ₩1,000 / ₩3,900
  - PLAY_URL = `https://play.google.com/store/apps/details?id=com.zihozium.nipicknaepick`
- `web/src/billing/billing.ts`:
  - 네이티브면 플러그인을 쓰고, `?mock=1&mockBilling=1`이면 가짜, 그 밖(웹)은 unavailable
  - `startupRestore()`: 네이티브 앱 시작 시 getPurchases → 각 토큰 verify (조용히)
- GameApi 추가:
  - `myPacks(): Promise<string[]>`
  - `getPack(pack, ctx?:{code?,key?}): Promise<RemoteQ[]>`
  - `verifyPurchase(productId, token): Promise<{status, packs?}>`
  - mockApi도 구현한다 (가짜 보유 목록, unlocked_packs, pack_locked 오류 재현)
- `game/questions.ts`:
  - PACK_IDS는 catalog 상수로 정한다 (glob 아님)
  - daily는 번들
  - 유료 팩은 `getPack`으로 받아 ko/en 모두 캐시한다
  - 컨텍스트는 `setPackContext({code,key})` (Join/Tv가 마운트 시 설정)
  - 실패하면 'pack_locked' 오류로 reject한다. 호출 쪽에서 로딩 표시 또는 안내를 띄운다.
- `useOwnedPacks()`: myPacks 캐시, 구매/복원 후 새로고침
- 대기실 팩 선택 (Join.tsx의 select 교체): 팩 목록 시트(카드형)
  - 상태: 무료 / 이 방에서 열림 / 보유 / 잠김(가격)
  - 잠긴 팩을 누르면:
    - 앱: 구매 확인 시트 → purchase → verify → 성공 시 그 팩으로 변경
    - 웹: "유료 팩은 니픽내픽 앱에서 방을 만들면 쓸 수 있어요" + Play 스토어 버튼
  - 시트 아래: "전체 팩 3,900원"(5팩 미보유일 때), "구매 복원"(앱만)
  - updateRoom이 pack_locked로 실패하면 안내하고 이전 팩으로 되돌린다
- 진행 중 방장 넘김은 그대로 동작한다 (unlocked_packs 덕분)
- 결과 페이지 재번역: 유료 팩 get_pack이 실패하면 저장 문구를 쓴다 (이미 대체 동작)
- 가이드에 "질문 팩" 섹션 추가 (ko/en)
- 새 문구는 모두 i18n

## 6. 테스트
- unit:
  - catalog 매핑
  - questions 원격 로딩, 캐시, 컨텍스트, 거부
  - 결제 흐름 상태 (mock billing)
- e2e (mock):
  - 웹에서 잠긴 팩 → 앱 안내
  - mockBilling 구매 → 팩 열림
  - 방장 넘김 후에도 팩 유지
  - pack_locked 되돌림
- SQL은 적용 후 실제 DB에서 시나리오 검증 (Opus가 직접)

## 7. 적용 순서 (운영)
1. 마이그레이션 0009
2. 시드
3. Edge Function 배포
4. 웹 배포
5. AAB 빌드
- 사용자 할 일: Google Cloud 서비스 계정 + Play Console 권한 + Supabase 시크릿 입력, 인앱 상품 6개 생성
