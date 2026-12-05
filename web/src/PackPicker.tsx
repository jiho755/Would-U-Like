import { useEffect, useState } from 'react';
import { useT } from './i18n';
import { packLabel } from './game/questions';
import type { Room } from './game/types';
import { ALL_PACKS, BUNDLE_PRODUCT, PLAY_URL, FALLBACK_PRICES, isFreePack, ownsAllPaid, productOf } from './billing/catalog';
import { buyProduct, getBilling, loadPriceInfo, restorePurchases, type BuyOutcome } from './billing/billing';
import { refreshOwnedPacks, useOwnedPacks } from './billing/useOwnedPacks';

type PackState = 'free' | 'opened' | 'owned' | 'locked';
type Msg = { tone: 'ok' | 'error' | 'info'; text: string };
type View = { kind: 'list' } | { kind: 'confirm'; product: string; pack: string | null };

/**
 * 대기실의 팩 선택 (방장): 현재 팩 버튼 → 팩 목록 시트.
 * 상태: 무료 / 이 방에서 열림 / 보유 / 잠김(가격). 잠긴 팩은 앱에서는 구매 확인 → 결제 → 서버 확인 → 그 팩으로 변경,
 * 웹에서는 "앱에서 방을 만들면 쓸 수 있어요" 안내 + Play 스토어 버튼.
 */
export function PackPicker({ room, onPick }: { room: Room; onPick: (packId: string) => void }) {
  const t = useT();
  const billing = getBilling();
  const { owned } = useOwnedPacks();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View>({ kind: 'list' });
  const [prices, setPrices] = useState<Record<string, string>>(FALLBACK_PRICES);
  const [fullPrices, setFullPrices] = useState<Record<string, string>>({});
  const [stage, setStage] = useState<null | 'paying' | 'verifying' | 'restoring'>(null);
  const [notice, setNotice] = useState(false); // 웹: 앱 안내
  const [msg, setMsg] = useState<Msg | null>(null);

  const unlocked = room.unlocked_packs ?? [];
  const stateOf = (id: string): PackState =>
    isFreePack(id) ? 'free' : unlocked.includes(id) ? 'opened' : owned.includes(id) ? 'owned' : 'locked';
  const priceOf = (product: string) => prices[product] ?? FALLBACK_PRICES[product] ?? '';
  const fullPriceOf = (product: string) => fullPrices[product] ?? '';
  const busy = stage !== null;

  useEffect(() => {
    if (!open) return;
    void refreshOwnedPacks(); // 열 때마다 최신 보유 팩 (다른 기기에서 산 것 등)
    if (billing.kind !== 'none') void loadPriceInfo().then((i) => { setPrices(i.prices); setFullPrices(i.fullPrices); });
  }, [open, billing.kind]);

  const openSheet = () => { setView({ kind: 'list' }); setNotice(false); setMsg(null); setOpen(true); };
  const close = () => { if (!busy) { setOpen(false); setView({ kind: 'list' }); } };

  const pick = (id: string) => {
    const st = stateOf(id);
    if (st !== 'locked') {
      setOpen(false);
      if (id !== room.pack_id) onPick(id);
      return;
    }
    setMsg(null);
    if (billing.kind === 'none') { setNotice(true); return; }
    setView({ kind: 'confirm', product: productOf(id)!, pack: id });
  };

  const bundle = () => {
    setMsg(null);
    if (billing.kind === 'none') { setNotice(true); return; }
    setView({ kind: 'confirm', product: BUNDLE_PRODUCT, pack: null });
  };

  const outcomeMsg = (o: BuyOutcome): Msg | null => {
    if (o.status === 'pending') return { tone: 'info', text: t('pack.pending') };
    if (o.status === 'cancelled') return { tone: 'info', text: t('pack.cancelled') };
    if (o.status === 'error') {
      if (o.code === 'not_configured') return { tone: 'error', text: t('pack.notConfigured') };
      if (o.code === 'not_purchased') return { tone: 'error', text: t('pack.notPurchased') };
      return { tone: 'error', text: t('pack.payError') };
    }
    return null;
  };

  const buy = async () => {
    if (view.kind !== 'confirm' || busy) return;
    const { product, pack } = view;
    setMsg(null);
    const o = await buyProduct(product, (s) => setStage(s));
    setStage(null);
    if (o.status === 'ok') {
      if (pack) {
        // 산 팩으로 바로 바꾼다 (서버가 방에 열어 준다). 실패하면 방장 화면이 되돌리고 안내한다
        setMsg({ tone: 'ok', text: t('pack.bought', { name: packLabel(pack) }) });
        setOpen(false);
        setView({ kind: 'list' });
        if (pack !== room.pack_id) onPick(pack);
      } else {
        setMsg({ tone: 'ok', text: t('pack.boughtBundle') });
        setView({ kind: 'list' });
      }
      return;
    }
    setMsg(outcomeMsg(o));
    if (o.status === 'pending') setView({ kind: 'list' });
  };

  const restore = async () => {
    if (busy) return;
    setMsg(null);
    setStage('restoring');
    const r = await restorePurchases();
    setStage(null);
    if (r.status === 'ok' && r.packs.length > 0) setMsg({ tone: 'ok', text: t('pack.restored') });
    else if (r.pending > 0) setMsg({ tone: 'info', text: t('pack.pending') });
    else if (r.status === 'error') setMsg({ tone: 'error', text: r.code === 'not_configured' ? t('pack.notConfigured') : t('pack.payError') });
    else setMsg({ tone: 'info', text: t('pack.restoreNone') });
  };

  const stageText = stage === 'paying' ? t('pack.buying') : stage === 'verifying' ? t('pack.verifying') : stage === 'restoring' ? t('pack.restoring') : null;
  const msgEl = (stageText || msg) && (
    <p className={`pack-msg ${stageText ? 'info' : msg!.tone}`} role={msg?.tone === 'error' ? 'alert' : 'status'} data-testid="pack-msg">
      {stageText ?? msg!.text}
    </p>
  );

  const confirmName = view.kind === 'confirm' ? (view.pack ? packLabel(view.pack) : '') : '';

  return (
    <div className="pack-field">
      <span className="pack-field-label">{t('join.settingPack')}</span>
      <button type="button" className="pack-btn" onClick={openSheet} aria-haspopup="dialog" aria-label={`${t('pack.choose')}: ${packLabel(room.pack_id)}`} data-testid="pack-btn">
        <span data-testid="pack-current">{packLabel(room.pack_id)}</span>
        <span className="pack-caret" aria-hidden="true">▾</span>
      </button>
      {!open && msgEl}
      {open && (
        <div className="modal-backdrop" onClick={close}>
          <div className="modal pack-sheet" role="dialog" aria-modal="true" aria-label={t('pack.sheetTitle')} onClick={(e) => e.stopPropagation()} data-testid="pack-sheet">
            {view.kind === 'list' ? (
              <>
                <h2 className="pack-title">{t('pack.sheetTitle')}</h2>
                {notice && (
                  <div className="pack-notice" data-testid="pack-web-notice">
                    <p>{t('pack.webNotice')}</p>
                    <a className="btn primary" href={PLAY_URL} target="_blank" rel="noopener noreferrer" data-testid="pack-play-link">{t('pack.playStore')}</a>
                  </div>
                )}
                <ul className="pack-list">
                  {ALL_PACKS.map((id) => {
                    const st = stateOf(id);
                    const selected = id === room.pack_id;
                    return (
                      <li key={id}>
                        <button
                          type="button" className={`pack-row${selected ? ' is-selected' : ''}${st === 'locked' ? ' is-locked' : ''}`}
                          onClick={() => pick(id)} disabled={busy} data-state={st} aria-current={selected ? 'true' : undefined} data-testid={`pack-opt-${id}`}
                        >
                          <span className="pack-row-name">{selected ? '✓ ' : ''}{packLabel(id)}</span>
                          <span className={`pack-row-state ${st}`}>
                            {st === 'free' ? t('pack.free') : st === 'opened' ? t('pack.opened') : st === 'owned' ? t('pack.owned') : (
                              <>
                                {priceOf(productOf(id)!)}
                                {fullPriceOf(productOf(id)!) && <> <s className="pack-full-price" data-testid={`pack-full-${id}`} aria-label={t('pack.fullPrice', { price: fullPriceOf(productOf(id)!) })}>{fullPriceOf(productOf(id)!)}</s></>}
                              </>
                            )}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
                {!ownsAllPaid(owned) && (
                  <button type="button" className="pack-row pack-bundle" onClick={bundle} disabled={busy} data-testid="pack-bundle">
                    <span className="pack-row-text">
                      <span className="pack-row-name">{t('pack.bundleTitle')}</span>
                      <span className="pack-row-desc">
                        {t('pack.bundleDesc', { price: priceOf(BUNDLE_PRODUCT) })}
                        {fullPriceOf(BUNDLE_PRODUCT) && <> <s className="pack-full-price" data-testid="pack-bundle-full" aria-label={t('pack.fullPrice', { price: fullPriceOf(BUNDLE_PRODUCT) })}>{fullPriceOf(BUNDLE_PRODUCT)}</s></>}
                      </span>
                    </span>
                  </button>
                )}
                {billing.kind !== 'none' && (
                  <button type="button" className="pack-row pack-restore" onClick={() => void restore()} disabled={busy} data-testid="pack-restore">
                    <span className="pack-row-text">
                      <span className="pack-row-name">{t('pack.restore')}</span>
                      <span className="pack-row-desc">{t('pack.restoreDesc')}</span>
                    </span>
                  </button>
                )}
                {msgEl}
                <div className="modal-actions">
                  <button type="button" className="btn" onClick={close} disabled={busy} data-testid="pack-close">{t('pack.close')}</button>
                </div>
              </>
            ) : (
              <>
                <h2 className="pack-title">{view.pack ? t('pack.confirmTitle', { name: confirmName }) : t('pack.confirmBundleTitle')}</h2>
                <p className="pack-confirm-desc">{view.pack ? t('pack.confirmDesc') : t('pack.confirmBundleDesc')}</p>
                <p className="pack-refund-note" data-testid="pack-refund-note">
                  {t('pack.refundNote')} <a href="./terms.html" target="_blank" rel="noopener noreferrer">{t('pack.refundTerms')}</a>
                </p>
                {msgEl}
                <div className="modal-actions">
                  <button type="button" className="btn" onClick={() => { setMsg(null); setView({ kind: 'list' }); }} disabled={busy} data-testid="pack-back">{t('pack.back')}</button>
                  <button type="button" className="btn primary" onClick={() => void buy()} disabled={busy} data-testid="pack-buy">
                    {t('pack.buy', { price: priceOf(view.product) })}
                    {fullPriceOf(view.product) && (
                      <small className="pack-buy-full"><s className="pack-full-price" data-testid="pack-buy-full" aria-label={t('pack.fullPrice', { price: fullPriceOf(view.product) })}>{fullPriceOf(view.product)}</s></small>
                    )}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
