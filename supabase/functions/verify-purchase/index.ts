// 니픽내픽 인앱 결제 검증 Edge Function (Deno)
// POST { productId, purchaseToken } + Authorization: 사용자 JWT(익명 로그인)
// 응답: 200 {status:'ok', packs} | 202 {status:'pending'} | 400 bad_request | 401 unauthorized
//       402 not_purchased | 502 google_error(+google_status) | 503 not_configured
// 보유 팩 계산은 DB RPC 대신 purchases 행을 읽어 logic.ts 에서 같은 규칙으로 한다(private 스키마는 API 로 노출되지 않으므로).
import { createClient } from 'npm:@supabase/supabase-js@2';
import { interpretPurchase, isProductId, packsFromProducts } from './logic.ts';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}

// ── Google OAuth (서비스 계정 JWT, RS256) ──
interface ServiceAccount { client_email: string; private_key: string; token_uri?: string }

let cachedToken: { value: string; expiresAt: number } | null = null; // 모듈 스코프 캐시 (워밍된 인스턴스에서 재사용)

function b64url(data: ArrayBuffer | string): string {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

async function importKey(pem: string): Promise<CryptoKey> {
  const body = pem.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '').replace(/\s+/g, '');
  const der = Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
  return crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
}

class GoogleError extends Error {
  constructor(public googleStatus: number, message: string) { super(message); }
}

async function getAccessToken(sa: ServiceAccount): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (cachedToken && cachedToken.expiresAt - 60 > now) return cachedToken.value;
  const tokenUri = sa.token_uri ?? 'https://oauth2.googleapis.com/token';
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(JSON.stringify({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/androidpublisher',
    aud: tokenUri,
    iat: now,
    exp: now + 3600,
  }));
  const key = await importKey(sa.private_key);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${header}.${claims}`));
  const res = await fetch(tokenUri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${header}.${claims}.${b64url(sig)}`,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) throw new GoogleError(res.status, `oauth: ${data.error ?? 'failed'}`);
  cachedToken = { value: data.access_token, expiresAt: now + Number(data.expires_in ?? 3600) };
  return cachedToken.value;
}

const PLAY = 'https://androidpublisher.googleapis.com/androidpublisher/v3/applications';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'bad_request', message: 'POST only' }, 400);

  const url = Deno.env.get('SUPABASE_URL');
  // 새 API 키 체계(sb_secret_…)만 쓰는 프로젝트는 SUPABASE_SERVICE_ROLE_KEY 가 없을 수 있다 → SUPABASE_SECRET_KEYS 로 대체
  let serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!serviceKey) {
    try {
      const keys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}') as Record<string, string>;
      serviceKey = keys.default ?? Object.values(keys)[0];
    } catch { /* 없음 */ }
  }
  const saJson = Deno.env.get('GOOGLE_SERVICE_ACCOUNT_JSON');
  const pkg = Deno.env.get('PLAY_PACKAGE_NAME') || 'com.zihozium.nipicknaepick';
  if (!url || !serviceKey || !saJson) {
    const missing = [!url && 'SUPABASE_URL', !serviceKey && 'SUPABASE_SERVICE_ROLE_KEY', !saJson && 'GOOGLE_SERVICE_ACCOUNT_JSON'].filter(Boolean);
    console.error('not_configured: missing env', missing);
    return json({ error: 'not_configured', reason: 'missing_env', missing }, 503);
  }

  // 1) 호출자 확인 (사용자 JWT)
  const auth = req.headers.get('Authorization') ?? '';
  if (!auth.toLowerCase().startsWith('bearer ')) return json({ error: 'unauthorized' }, 401);
  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: userData, error: userErr } = await admin.auth.getUser(auth.slice(7).trim());
  const uid = userData?.user?.id;
  if (userErr || !uid) { console.error('unauthorized', userErr?.message); return json({ error: 'unauthorized' }, 401); }

  // 2) 입력 검사
  let body: { productId?: unknown; purchaseToken?: unknown };
  try { body = await req.json(); } catch { return json({ error: 'bad_request', message: 'invalid json' }, 400); }
  const { productId, purchaseToken } = body;
  if (!isProductId(productId)) return json({ error: 'bad_request', message: 'unknown productId' }, 400);
  if (typeof purchaseToken !== 'string' || purchaseToken.length < 10 || purchaseToken.length > 2000) {
    return json({ error: 'bad_request', message: 'invalid purchaseToken' }, 400);
  }

  // 값은 절대 로그에 남기지 않는다: 길이·첫 글자·키 이름만 남겨 원인을 구분한다
  let sa: ServiceAccount;
  let parsed: unknown;
  const trimmed = saJson.trim();
  try { parsed = JSON.parse(trimmed); } catch {
    console.error('not_configured: invalid_json', { length: trimmed.length, firstChar: trimmed.slice(0, 1) });
    return json({ error: 'not_configured', reason: 'invalid_json' }, 503);
  }
  if (typeof parsed === 'string') { // 따옴표로 한 번 더 감싸 붙여넣은 경우
    try { parsed = JSON.parse(parsed); } catch { /* 아래에서 처리 */ }
  }
  sa = parsed as ServiceAccount;
  if (!sa || typeof sa !== 'object' || !sa.client_email || !sa.private_key) {
    const keys = sa && typeof sa === 'object' ? Object.keys(sa) : [];
    console.error('not_configured: missing_fields', { keys });
    return json({ error: 'not_configured', reason: 'missing_fields', keys }, 503);
  }

  try {
    // 3) Play 에 구매 확인
    const token = await getAccessToken(sa);
    const base = `${PLAY}/${encodeURIComponent(pkg)}/purchases/products/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(purchaseToken)}`;
    const gres = await fetch(base, { headers: { Authorization: `Bearer ${token}` } });
    if (gres.status === 401) cachedToken = null; // 토큰이 거부되면 다음 호출에서 새로 받는다
    if (gres.status === 400 || gres.status === 404 || gres.status === 410) {
      // 존재하지 않거나 이 상품/앱의 토큰이 아님
      console.error('not_purchased', { google_status: gres.status, productId });
      return json({ error: 'not_purchased', google_status: gres.status }, 402);
    }
    if (!gres.ok) throw new GoogleError(gres.status, 'products.get failed');
    const verdict = interpretPurchase(await gres.json());
    if (verdict.kind === 'pending') return json({ status: 'pending' }, 202);
    if (verdict.kind === 'invalid') return json({ error: 'not_purchased' }, 402);

    // 4) 아직 acknowledge 안 했으면 처리 (3일 안에 안 하면 자동 환불된다). 소모(consume)는 하지 않는다.
    if (verdict.needsAck) {
      const ack = await fetch(`${base}:acknowledge`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: '{}',
      });
      if (!ack.ok) throw new GoogleError(ack.status, 'acknowledge failed');
    }

    // 5) 기록. 같은 토큰이 이미 있으면 user_id 를 현재 호출자로 옮긴다 (재설치/복원 시 새 익명 계정에 연결)
    const { error: upErr } = await admin.from('purchases').upsert({
      purchase_token: purchaseToken,
      product_id: productId,
      order_id: verdict.orderId,
      user_id: uid,
      purchase_time: verdict.purchaseTime,
      test: verdict.test,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'purchase_token' });
    if (upErr) { console.error('db_error', upErr.message); return json({ error: 'db_error', message: upErr.message }, 500); }

    // 6) 보유 팩 응답
    const { data: rows, error: selErr } = await admin.from('purchases').select('product_id').eq('user_id', uid);
    if (selErr) return json({ error: 'db_error', message: selErr.message }, 500);
    return json({ status: 'ok', packs: packsFromProducts((rows ?? []).map((r: { product_id: string }) => r.product_id)) });
  } catch (e) {
    console.error('google_error', e instanceof GoogleError ? { status: e.googleStatus, message: e.message } : String(e));
    if (e instanceof GoogleError) return json({ error: 'google_error', google_status: e.googleStatus, message: e.message }, 502);
    return json({ error: 'google_error', message: String(e) }, 502);
  }
});
