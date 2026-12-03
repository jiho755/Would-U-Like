import { memo, useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import type { Awards, PlayerAward } from './game/awards';
import { CountUp } from './fx';
import { APP_NAME } from './brand';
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
  return (
    <ol className="ranking award-ranking" data-testid="ranking">
      {awards.players.map((p, i) => (
        <li key={p.playerId} className={p.playerId === meId ? 'me' : undefined} style={{ '--i': i } as CSSProperties} data-rank={p.rank} data-testid={`rank-${p.name}`}>
          <span className={`rank${p.rank <= 3 ? ` r${p.rank}` : ''}`}>{p.rank}등</span>
          <span className="rank-name">{p.name}</span>
          <strong className="rank-score"><CountUp from={0} to={p.score} />점</strong>
        </li>
      ))}
    </ol>
  );
});

export function MyAward({ me }: { me: PlayerAward }) {
  return (
    <section className="my-award" data-testid="my-award">
      <p className="my-rank" data-testid="my-rank">{me.rank}등</p>
      <p className="my-score" data-testid="my-award-score">{me.score}점</p>
    </section>
  );
}

export const Highlights = memo(function Highlights({ awards }: { awards: Awards }) {
  if (awards.highlights.length === 0) return null;
  return (
    <section className="highlights" data-testid="highlights">
      {awards.highlights.map((h) => (
        <article key={h.roundKey} className={`highlight ${h.kind}`} data-testid={`highlight-${h.kind}`}>
          <h3>{h.label}</h3>
          <p className="hl-q"><span className="hl-a">A. {h.a}</span> <span className="hl-vs">vs</span> <span className="hl-b">B. {h.b}</span></p>
          <p className="hl-pick"><strong>{h.targetName}</strong>의 선택: <strong>{h.targetChoice}. {h.choiceText}</strong></p>
          <p className="hl-count muted">
            {h.kind === 'fooled' ? `${h.guessers}명 모두 못 맞혔어요` : `${h.guessers}명 모두 맞혔어요`}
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
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const onClick = async () => {
    if (!resultId) return;
    const winner = {
      appName: APP_NAME,
      winner: { names: awards.winnerNames, noWinner: awards.winnerNames.length === 0, coWinner: awards.isTie },
    };
    const r = await shareResult(resultId, winner);
    if (timer.current) clearTimeout(timer.current);
    if (r === 'copied') setMsg({ text: '결과 링크를 복사했어요. 단톡방에 붙여넣어 주세요' });
    else if (r === 'failed') setMsg({ text: '링크를 복사하지 못했어요. 잠시 후 다시 해 주세요', error: true });
    else { setMsg(null); return; }
    timer.current = setTimeout(() => setMsg(null), 4000);
  };

  return (
    <>
      <button type="button" className="btn huge-btn share-card-btn" disabled={!resultId} onClick={() => void onClick()} data-testid="share-result">
        {resultId ? '결과 공유하기' : '결과 준비 중...'}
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
      if (alive.current) setRes({ status: 'failed', message: '결과 카드를 만들지 못했어요. 잠시 후 다시 해 주세요' });
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  return (
    <>
      <button type="button" className="btn" disabled={busy} onClick={() => void onClick()} data-testid="save-image">
        {busy ? '만드는 중...' : '이미지로 저장'}
      </button>
      {res?.status === 'saved' && <p className="share-toast" role="status" data-testid="save-image-msg">{res.message}</p>}
      {res?.status === 'failed' && <p className="share-toast error" role="alert" data-testid="save-image-msg">{res.message}</p>}
      {res?.status === 'panel' && (
        <div className="save-panel" data-testid="save-panel">
          <img className="card-preview" src={res.dataUrl} alt="결과 카드" data-testid="save-panel-img" />
          <p className="share-toast" role="status" data-testid="save-image-msg">{res.message}</p>
          {res.externalUrl && (
            <a className="btn" href={res.externalUrl} data-testid="open-external">다른 브라우저로 열기</a>
          )}
        </div>
      )}
    </>
  );
}
