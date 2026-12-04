# verify-purchase (Edge Function)

Google Play 인앱 구매(유료 질문 팩)를 서버에서 확인하고 `public.purchases`에 기록한다.
요청: `POST { productId, purchaseToken }`, `Authorization: Bearer <사용자 JWT>` (익명 로그인도 가능). `verify_jwt = true`로 배포한다.

## 필요한 시크릿
| 이름 | 설명 |
|---|---|
| `GOOGLE_SERVICE_ACCOUNT_JSON` | Google Cloud 서비스 계정 키(JSON 전체). 없거나 형식이 틀리면 503 `not_configured`. Play Console > 사용자 및 권한에서 이 계정에 해당 앱의 "주문 및 구독 관리" 권한을 줘야 한다. Android Publisher API도 사용 설정할 것. |
| `PLAY_PACKAGE_NAME` | 선택. 기본값 `com.zihozium.nipicknaepick` |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Supabase가 자동 주입한다. 따로 넣지 않는다. |

```
supabase secrets set GOOGLE_SERVICE_ACCOUNT_JSON="$(cat key.json)"
supabase functions deploy verify-purchase
```

## 응답
- 200 `{status:'ok', packs:[...]}`: 구매 확인됨. packs는 현재 계정이 보유한 유료 팩 (`pack_all`이면 5개 전부).
- 202 `{status:'pending'}`: 결제 대기 중 (나중에 다시 확인).
- 400 `bad_request`: 잘못된 입력 / 401 `unauthorized`: 로그인 없음.
- 402 `not_purchased`: 구매가 없거나 취소/환불됨 (Google 400/404/410 포함, `google_status` 동봉 가능).
- 502 `google_error`: Google 호출 실패 (`google_status` 포함). 다시 시도하면 된다.
- 503 `not_configured`: 시크릿 미설정.

## 동작 메모
- 구매는 소모(consume)하지 않고 acknowledge만 한다 (미확인 시 3일 뒤 자동 환불).
- 같은 `purchaseToken`이 다시 오면 `user_id`를 현재 호출자로 바꾼다 (재설치 후 복원).
- `purchaseType == 0` (라이선스 테스터 구매)는 `test = true`로 저장한다.
- 보유 팩 계산은 `logic.ts`(`packsFromProducts`)에서 한다. DB의 `private.owned_packs`와 같은 규칙이다.
- 순수 로직 테스트: `node --experimental-strip-types logic.test.ts` (또는 `deno test`).
