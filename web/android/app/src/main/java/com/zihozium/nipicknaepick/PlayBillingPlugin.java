package com.zihozium.nipicknaepick;

import android.app.Activity;
import android.os.Handler;
import android.os.Looper;

import com.android.billingclient.api.BillingClient;
import com.android.billingclient.api.BillingClientStateListener;
import com.android.billingclient.api.BillingFlowParams;
import com.android.billingclient.api.BillingResult;
import com.android.billingclient.api.PendingPurchasesParams;
import com.android.billingclient.api.ProductDetails;
import com.android.billingclient.api.Purchase;
import com.android.billingclient.api.PurchasesUpdatedListener;
import com.android.billingclient.api.QueryProductDetailsParams;
import com.android.billingclient.api.QueryPurchasesParams;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONException;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * Google Play 결제 (일회성 상품 INAPP). 설계: docs/billing-design.md §4
 * - getProducts({ids}) → {products:[{id,title,price,priceMicros,currency,fullPrice?,fullPriceMicros?,offerToken?}]}
 *   (할인 제안이 있으면 가장 싼 제안의 가격이 price, 정가가 fullPrice. 구매도 그 제안 토큰으로 띄운다)
 * - purchase({productId}) → {status:'purchased'|'pending'|'cancelled'|'error', purchaseToken?, orderId?, message?}
 * - getPurchases() → {purchases:[{productId,purchaseToken,state,acknowledged}]}
 * consume / acknowledge 는 하지 않는다: 서버(verify-purchase)가 구매를 확인한 뒤 acknowledge 한다.
 * 모든 상태는 메인 스레드에서만 만진다 (Billing 콜백이 메인 스레드로 온다).
 */
@CapacitorPlugin(name = "PlayBilling")
public class PlayBillingPlugin extends Plugin implements PurchasesUpdatedListener {

    private interface Ready { void run(BillingClient client); }
    private interface Fail { void run(String message); }
    private interface PurchasesDone { void run(List<Purchase> purchases); }

    private final Handler main = new Handler(Looper.getMainLooper());
    private BillingClient client;
    private boolean connecting = false;
    private final List<Ready> waitReady = new ArrayList<>();
    private final List<Fail> waitFail = new ArrayList<>();

    /** 결제 창을 띄운 purchase 호출 (onPurchasesUpdated 에서 마무리) */
    private PluginCall pendingCall;
    private String pendingProductId;

    @Override
    public void load() {
        client = BillingClient.newBuilder(getContext())
            .setListener(this)
            .enablePendingPurchases(PendingPurchasesParams.newBuilder().enableOneTimeProducts().build())
            .build();
    }

    @Override
    protected void handleOnDestroy() {
        if (client != null) {
            try { client.endConnection(); } catch (Exception ignored) { }
        }
        super.handleOnDestroy();
    }

    // ---- 연결 (끊기면 다음 호출에서 다시 연결) --------------------------------

    private void withClient(Ready ready, Fail fail) {
        if (client == null) { fail.run("billing client not created"); return; }
        if (client.isReady()) { ready.run(client); return; }
        waitReady.add(ready);
        waitFail.add(fail);
        if (connecting) return;
        connecting = true;
        client.startConnection(new BillingClientStateListener() {
            @Override
            public void onBillingSetupFinished(BillingResult result) {
                connecting = false;
                List<Ready> rs = new ArrayList<>(waitReady);
                List<Fail> fs = new ArrayList<>(waitFail);
                waitReady.clear();
                waitFail.clear();
                if (result.getResponseCode() == BillingClient.BillingResponseCode.OK) {
                    for (Ready r : rs) r.run(client);
                } else {
                    String msg = describe(result);
                    for (Fail f : fs) f.run(msg);
                }
            }

            @Override
            public void onBillingServiceDisconnected() {
                // 연결이 끊겼다: 다음 호출이 withClient 에서 다시 연결한다
                connecting = false;
            }
        });
    }

    private static String describe(BillingResult r) {
        String name;
        switch (r.getResponseCode()) {
            case BillingClient.BillingResponseCode.SERVICE_DISCONNECTED: name = "SERVICE_DISCONNECTED"; break;
            case BillingClient.BillingResponseCode.SERVICE_UNAVAILABLE: name = "SERVICE_UNAVAILABLE"; break;
            case BillingClient.BillingResponseCode.BILLING_UNAVAILABLE: name = "BILLING_UNAVAILABLE"; break;
            case BillingClient.BillingResponseCode.ITEM_UNAVAILABLE: name = "ITEM_UNAVAILABLE"; break;
            case BillingClient.BillingResponseCode.DEVELOPER_ERROR: name = "DEVELOPER_ERROR"; break;
            case BillingClient.BillingResponseCode.NETWORK_ERROR: name = "NETWORK_ERROR"; break;
            case BillingClient.BillingResponseCode.FEATURE_NOT_SUPPORTED: name = "FEATURE_NOT_SUPPORTED"; break;
            case BillingClient.BillingResponseCode.ITEM_ALREADY_OWNED: name = "ITEM_ALREADY_OWNED"; break;
            case BillingClient.BillingResponseCode.ITEM_NOT_OWNED: name = "ITEM_NOT_OWNED"; break;
            case BillingClient.BillingResponseCode.USER_CANCELED: name = "USER_CANCELED"; break;
            default: name = "ERROR_" + r.getResponseCode();
        }
        String dbg = r.getDebugMessage();
        return dbg == null || dbg.isEmpty() ? name : name + ": " + dbg;
    }

    // ---- 조회 ------------------------------------------------------------------

    private void queryDetails(BillingClient c, List<String> ids, final ProductDetailsListener done) {
        List<QueryProductDetailsParams.Product> products = new ArrayList<>();
        for (String id : ids) {
            products.add(
                QueryProductDetailsParams.Product.newBuilder()
                    .setProductId(id)
                    .setProductType(BillingClient.ProductType.INAPP)
                    .build()
            );
        }
        QueryProductDetailsParams params = QueryProductDetailsParams.newBuilder().setProductList(products).build();
        c.queryProductDetailsAsync(params, (result, queryResult) -> {
            if (result.getResponseCode() != BillingClient.BillingResponseCode.OK) {
                done.done(null, describe(result));
            } else {
                done.done(queryResult.getProductDetailsList(), null);
            }
        });
    }

    private interface ProductDetailsListener { void done(List<ProductDetails> list, String error); }

    private void queryOwned(BillingClient c, PurchasesDone done, Fail fail) {
        QueryPurchasesParams params = QueryPurchasesParams.newBuilder().setProductType(BillingClient.ProductType.INAPP).build();
        c.queryPurchasesAsync(params, (result, purchases) -> {
            if (result.getResponseCode() != BillingClient.BillingResponseCode.OK) fail.run(describe(result));
            else done.run(purchases == null ? Collections.<Purchase>emptyList() : purchases);
        });
    }

    /** 고른 제안 (offerToken 은 null 일 수 있다) + 정가(목록의 최고가) */
    private static final class ChosenOffer {
        final String token;
        final String formattedPrice;
        final long priceMicros;
        final String currency;
        final String fullFormattedPrice;
        final long fullPriceMicros;
        ChosenOffer(String token, String formattedPrice, long priceMicros, String currency, String fullFormattedPrice, long fullPriceMicros) {
            this.token = token;
            this.formattedPrice = formattedPrice;
            this.priceMicros = priceMicros;
            this.currency = currency;
            this.fullFormattedPrice = fullFormattedPrice;
            this.fullPriceMicros = fullPriceMicros;
        }
    }

    /**
     * 일회성 상품의 제안 고르기: 받을 수 있는 제안(할인 포함) 중 가장 싼 것. 정가 = 목록의 최고가.
     * 목록이 없거나 비면 기본 구매 옵션(getOneTimePurchaseOfferDetails)으로, 토큰 없이. 둘 다 없으면 null.
     */
    private static ChosenOffer pickOffer(ProductDetails details) {
        List<ProductDetails.OneTimePurchaseOfferDetails> offers = details.getOneTimePurchaseOfferDetailsList();
        if (offers == null || offers.isEmpty()) {
            ProductDetails.OneTimePurchaseOfferDetails base = details.getOneTimePurchaseOfferDetails();
            if (base == null) return null;
            return new ChosenOffer(null, base.getFormattedPrice(), base.getPriceAmountMicros(), base.getPriceCurrencyCode(),
                base.getFormattedPrice(), base.getPriceAmountMicros());
        }
        ProductDetails.OneTimePurchaseOfferDetails lowest = offers.get(0);
        ProductDetails.OneTimePurchaseOfferDetails highest = offers.get(0);
        for (ProductDetails.OneTimePurchaseOfferDetails o : offers) {
            if (o.getPriceAmountMicros() < lowest.getPriceAmountMicros()) lowest = o;
            if (o.getPriceAmountMicros() > highest.getPriceAmountMicros()) highest = o;
        }
        return new ChosenOffer(lowest.getOfferToken(), lowest.getFormattedPrice(), lowest.getPriceAmountMicros(), lowest.getPriceCurrencyCode(),
            highest.getFormattedPrice(), highest.getPriceAmountMicros());
    }

    @PluginMethod
    public void getProducts(final PluginCall call) {
        final List<String> ids = new ArrayList<>();
        JSArray arr = call.getArray("ids");
        if (arr != null) {
            for (int i = 0; i < arr.length(); i++) {
                try {
                    String id = arr.getString(i);
                    if (id != null && !id.isEmpty()) ids.add(id);
                } catch (JSONException ignored) { }
            }
        }
        if (ids.isEmpty()) {
            JSObject out = new JSObject();
            out.put("products", new JSArray());
            call.resolve(out);
            return;
        }
        main.post(() -> withClient(
            c -> queryDetails(c, ids, (list, error) -> {
                if (error != null) { call.reject(error); return; }
                JSArray products = new JSArray();
                for (ProductDetails d : list) {
                    ChosenOffer offer = pickOffer(d);
                    if (offer == null) continue;
                    JSObject o = new JSObject();
                    o.put("id", d.getProductId());
                    o.put("title", d.getTitle());
                    o.put("price", offer.formattedPrice);
                    o.put("priceMicros", offer.priceMicros);
                    o.put("currency", offer.currency);
                    if (offer.fullPriceMicros > offer.priceMicros) {
                        o.put("fullPrice", offer.fullFormattedPrice);
                        o.put("fullPriceMicros", offer.fullPriceMicros);
                    }
                    if (offer.token != null) o.put("offerToken", offer.token);
                    products.put(o);
                }
                JSObject out = new JSObject();
                out.put("products", products);
                call.resolve(out);
            }),
            call::reject
        ));
    }

    @PluginMethod
    public void getPurchases(final PluginCall call) {
        main.post(() -> withClient(
            c -> queryOwned(c, purchases -> {
                JSArray arr = new JSArray();
                for (Purchase p : purchases) {
                    for (String productId : p.getProducts()) {
                        JSObject o = new JSObject();
                        o.put("productId", productId);
                        o.put("purchaseToken", p.getPurchaseToken());
                        o.put("state", stateName(p));
                        o.put("acknowledged", p.isAcknowledged());
                        arr.put(o);
                    }
                }
                JSObject out = new JSObject();
                out.put("purchases", arr);
                call.resolve(out);
            }, call::reject),
            call::reject
        ));
    }

    private static String stateName(Purchase p) {
        switch (p.getPurchaseState()) {
            case Purchase.PurchaseState.PURCHASED: return "purchased";
            case Purchase.PurchaseState.PENDING: return "pending";
            default: return "unspecified";
        }
    }

    // ---- 구매 ------------------------------------------------------------------

    @PluginMethod
    public void purchase(final PluginCall call) {
        final String productId = call.getString("productId");
        if (productId == null || productId.isEmpty()) {
            call.reject("productId is required");
            return;
        }
        main.post(() -> {
            if (pendingCall != null) {
                resolveStatus(call, "error", "purchase already in progress", null);
                return;
            }
            withClient(
                c -> queryDetails(c, Collections.singletonList(productId), (list, error) -> {
                    if (error != null) { resolveStatus(call, "error", error, null); return; }
                    ProductDetails details = null;
                    for (ProductDetails d : list) if (productId.equals(d.getProductId())) details = d;
                    if (details == null) { resolveStatus(call, "error", "product not found: " + productId, null); return; }
                    Activity activity = getActivity();
                    if (activity == null) { resolveStatus(call, "error", "no activity", null); return; }
                    List<BillingFlowParams.ProductDetailsParams> pdp = new ArrayList<>();
                    BillingFlowParams.ProductDetailsParams.Builder pdpBuilder = BillingFlowParams.ProductDetailsParams.newBuilder().setProductDetails(details);
                    ChosenOffer offer = pickOffer(details);
                    if (offer != null && offer.token != null) pdpBuilder.setOfferToken(offer.token);
                    pdp.add(pdpBuilder.build());
                    BillingFlowParams flow = BillingFlowParams.newBuilder().setProductDetailsParamsList(pdp).build();
                    pendingCall = call;
                    pendingProductId = productId;
                    BillingResult launched = c.launchBillingFlow(activity, flow);
                    if (launched.getResponseCode() != BillingClient.BillingResponseCode.OK) {
                        // 결제 창이 안 떴다: onPurchasesUpdated 는 오지 않는다
                        pendingCall = null;
                        pendingProductId = null;
                        finishWithResult(call, productId, launched, null);
                    }
                }),
                msg -> resolveStatus(call, "error", msg, null)
            );
        });
    }

    /** 결제 창 결과 (Play 가 메인 스레드로 호출) */
    @Override
    public void onPurchasesUpdated(BillingResult result, List<Purchase> purchases) {
        final PluginCall call = pendingCall;
        final String productId = pendingProductId;
        pendingCall = null;
        pendingProductId = null;
        if (call == null) return; // 우리가 띄운 결제가 아님 (대기 중이던 구매의 완료 등): 복원 때 getPurchases 로 처리
        finishWithResult(call, productId, result, purchases);
    }

    private void finishWithResult(PluginCall call, String productId, BillingResult result, List<Purchase> purchases) {
        switch (result.getResponseCode()) {
            case BillingClient.BillingResponseCode.OK: {
                Purchase mine = null;
                if (purchases != null) {
                    for (Purchase p : purchases) if (p.getProducts().contains(productId)) mine = p;
                }
                if (mine == null) { resolveStatus(call, "error", "no purchase returned", null); return; }
                if (mine.getPurchaseState() == Purchase.PurchaseState.PURCHASED) resolveStatus(call, "purchased", null, mine);
                else if (mine.getPurchaseState() == Purchase.PurchaseState.PENDING) resolveStatus(call, "pending", null, mine);
                else resolveStatus(call, "error", "unexpected purchase state", null);
                return;
            }
            case BillingClient.BillingResponseCode.USER_CANCELED:
                resolveStatus(call, "cancelled", null, null);
                return;
            case BillingClient.BillingResponseCode.ITEM_ALREADY_OWNED:
                // 이미 산 상품: 보유 구매를 찾아 그 토큰으로 서버 확인을 이어간다 (구매 복원과 같은 경로)
                resolveOwned(call, productId);
                return;
            default:
                resolveStatus(call, "error", describe(result), null);
        }
    }

    private void resolveOwned(final PluginCall call, final String productId) {
        withClient(
            c -> queryOwned(c, purchases -> {
                for (Purchase p : purchases) {
                    if (!p.getProducts().contains(productId)) continue;
                    if (p.getPurchaseState() == Purchase.PurchaseState.PURCHASED) { resolveStatus(call, "purchased", null, p); return; }
                    if (p.getPurchaseState() == Purchase.PurchaseState.PENDING) { resolveStatus(call, "pending", null, p); return; }
                }
                resolveStatus(call, "error", "ITEM_ALREADY_OWNED but purchase not found", null);
            }, msg -> resolveStatus(call, "error", msg, null)),
            msg -> resolveStatus(call, "error", msg, null)
        );
    }

    private static void resolveStatus(PluginCall call, String status, String message, Purchase p) {
        JSObject out = new JSObject();
        out.put("status", status);
        if (message != null) out.put("message", message);
        if (p != null) {
            out.put("purchaseToken", p.getPurchaseToken());
            if (p.getOrderId() != null) out.put("orderId", p.getOrderId());
        }
        call.resolve(out);
    }
}
