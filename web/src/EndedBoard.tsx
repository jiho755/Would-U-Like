import { memo, useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import type { Awards, PlayerAward } from './game/awards';
import { CountUp } from './fx';
import { appName } from './brand';
import { tNodes, tp, tpNodes, useT } from './i18n';
import type { SaveResult } from './saveImage';
import { shareResult } from './share';

export const WinnerCard = memo(function WinnerCard({ awards }: { awards: Awards }) {
  return (
    <section className="winner-card" data-testid="winner-card">
      <p className="winner-headline" data-testid="winner-headline">{awards.headline}</p>
      {awards.winnerNames.length > 0 && (
        <p className="winner-names" data-testid="winner-names">{awards.winnerNames.join(', ')}</p>
      )}
      {awards.subline && <p className="winner-sub" data-testid="winner-sub">{awards.subline}</p>}
    </section>
  );
});

export const AwardRanking = memo(function AwardRanking({ awards, meId }: { awards: Awards; meId?: string | null }) {
  const t = useT();
  return (
    <ol className="ranking award-ranking" data-testid="ranking">
      {awards.players.map((p, i) => (
        <li key={p.playerId} className={p.playerId === meId ? 'me' : undefined} style={{ '--i': i } as CSSProperties} data-rank={p.rank} data-testid={`rank-${p.name}`}>
          <span className={`rank${p.rank <= 3 ? ` r${p.rank}` : ''}`}>{t('common.rank', { rank: p.rank })}</span>
          <span className="rank-name">{p.name}</span>
          <strong className="rank-score">{tpNodes('common.points', p.score, { n: <CountUp from={0} to={p.score} /> })}</strong>
        </li>
      ))}
    </ol>
  );
});

export function MyAward({ me }: { me: PlayerAward }) {
  const t = useT();
  return (
    <section className="my-award" data-testid="my-award">
      <p className="my-rank" data-testid="my-rank">{t('common.rank', { rank: me.rank })}</p>
      <p className="my-score" data-testid="my-award-score">{tp('common.points', me.score)}</p>
    </section>
  );
}

export const Highlights = memo(function Highlights({ awards }: { awards: Awards }) {
  const t = useT();
  if (awards.highlights.length === 0) return null;
  return (
    <section className="highlights" data-testid="highlights">
      {awards.highlights.map((h) => (
        <article key={h.roundKey} className={`highlight ${h.kind}`} data-testid={`highlight-${h.kind}`}>
          <h3>{h.label}</h3>
          <p className="hl-q"><span className="hl-a">A. {h.a}</span> <span className="hl-vs">{t('ended.vs')}</span> <span className="hl-b">B. {h.b}</span></p>
          <p className="hl-pick">{tNodes('ended.pick', { name: <strong>{h.targetName}</strong>, choice: <strong>{h.targetChoice}. {h.choiceText}</strong> })}</p>
          <p className="hl-count muted">
            {tp(h.kind === 'fooled' ? 'ended.fooled' : 'ended.telepathy', h.guessers)}
          </p>
        </article>
      ))}
    </section>
  );
});

/**
 * "결과 공유하기": 결과 페이지 링크를 공유한다 (이미지 아님).
 * 공유 시트(앱: Capacitor Share, 웹: Web Share) → 안 되면 링크 복사 + 작은 안내 문구 (모달/다운로드 없음).
 * 결과가 아직 저장 중(resultId 없음)이면 비활성.
 */
export function ResultShare({ awards, resultId }: { awards: Awards; resultId: string | null | undefined }) {
  const t = useT();
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const onClick = async () => {
    if (!resultId) return;
    const winner = {
      appName: appName(),
      winner: { names: awards.winnerNames, noWinner: awards.winnerNames.length === 0, coWinner: awards.isTie },
    };
    const r = await shareResult(resultId, winner);
    if (timer.current) clearTimeout(timer.current);
    if (r === 'copied') setMsg({ text: t('ended.shareCopied') });
    else if (r === 'failed') setMsg({ text: t('ended.shareFailed'), error: true });
    else { setMsg(null); return; }
    timer.current = setTimeout(() => setMsg(null), 4000);
  };

  return (
    <>
      <button type="button" className="btn huge-btn share-card-btn" disabled={!resultId} onClick={() => void onClick()} data-testid="share-result">
        {resultId ? t('ended.shareBtn') : t('ended.sharePreparing')}
      </button>
      {msg && <p className={`share-toast${msg.error ? ' error' : ''}`} role="status" data-testid="share-toast">{msg.text}</p>}
    </>
  );
}

/**
 * "이미지로 저장": 결과 카드 PNG 를 만들어 환경에 맞게 저장한다 (saveCardImage).
 * 결과는 인라인 문구 한 줄. 내려받기가 안 되는 환경이면 같은 자리에 이미지 패널(길게 눌러 저장).
 */
export function SaveImageButton({ awards, date }: { awards: Awards; date: Date }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<SaveResult | null>(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const onClick = async () => {
    if (busy) return;
    setBusy(true);
    setRes(null);
    try {
      // 캔버스/저장 코드는 버튼을 눌렀을 때만 받는다
      const [card, save] = await Promise.all([import('./shareCard'), import('./saveImage')]);
      const blob = await card.renderCardPng(card.buildCardModel(awards, date));
      const r = await save.saveCardImage(blob, save.buildFileName(new Date()));
      if (alive.current) setRes(r.status === 'cancelled' ? null : r);
    } catch {
      if (alive.current) setRes({ status: 'failed', message: t('ended.cardFailed') });
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  return (
    <>
      <button type="button" className="btn" disabled={busy} onClick={() => void onClick()} data-testid="save-image">
        {busy ? t('ended.saving') : t('ended.saveImage')}
      </button>
      {res?.status === 'saved' && <p className="share-toast" role="status" data-testid="save-image-msg">{res.message}</p>}
      {res?.status === 'failed' && <p className="share-toast error" role="alert" data-testid="save-image-msg">{res.message}</p>}
      {res?.status === 'panel' && (
        <div className="save-panel" data-testid="save-panel">
          <img className="card-preview" src={res.dataUrl} alt={t('ended.cardAlt')} data-testid="save-panel-img" />
          <p className="share-toast" role="status" data-testid="save-image-msg">{res.message}</p>
          {res.externalUrl && (
            <a className="btn" href={res.externalUrl} data-testid="open-external">{t('ended.openExternal')}</a>
          )}
        </div>
      )}
    </>
  );
}
