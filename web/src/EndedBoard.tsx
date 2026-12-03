import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { Awards, PlayerAward } from './game/awards';
import { APP_NAME } from './brand';
import { buildCardModel, renderCardPng, shareImage } from './shareCard';
import { shareResult } from './share';

export function WinnerCard({ awards }: { awards: Awards }) {
  return (
    <section className="winner-card" data-testid="winner-card">
      <p className="winner-headline" data-testid="winner-headline">{awards.headline}</p>
      {awards.winnerNames.length > 0 && (
        <p className="winner-names" data-testid="winner-names">{awards.winnerNames.join(', ')}</p>
      )}
      {awards.subline && <p className="winner-sub" data-testid="winner-sub">{awards.subline}</p>}
    </section>
  );
}

export function AwardRanking({ awards, meId }: { awards: Awards; meId?: string | null }) {
  return (
    <ol className="ranking award-ranking" data-testid="ranking">
      {awards.players.map((p) => (
        <li key={p.playerId} className={p.playerId === meId ? 'me' : undefined} data-rank={p.rank} data-testid={`rank-${p.name}`}>
          <span className={`rank${p.rank <= 3 ? ` r${p.rank}` : ''}`}>{p.rank}등</span>
          <span className="rank-name">{p.name}</span>
          <strong className="rank-score">{p.score}점</strong>
        </li>
      ))}
    </ol>
  );
}

export function MyAward({ me }: { me: PlayerAward }) {
  return (
    <section className="my-award" data-testid="my-award">
      <p className="my-rank" data-testid="my-rank">{me.rank}등</p>
      <p className="my-score" data-testid="my-award-score">{me.score}점</p>
    </section>
  );
}

export function Highlights({ awards }: { awards: Awards }) {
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
}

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
    else if (r === 'failed') setMsg({ text: '링크를 복사하지 못했어요. "결과 페이지 열기"에서 주소를 복사해 주세요', error: true });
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

/** "결과 페이지 열기": 같은 탭에서 #/r/<id> 로 */
export function ResultLink({ resultId }: { resultId: string | null | undefined }) {
  if (!resultId) return null;
  return <Link className="btn" to={`/r/${resultId}`} data-testid="open-result">결과 페이지 열기</Link>;
}

/** 결과 페이지 전용 "이미지로 저장": 결과 카드 PNG 를 만들어 공유/저장한다 (사용자가 직접 고른 동작). */
export function SaveImageButton({ awards, date }: { awards: Awards; date: Date }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ url: string; note: string } | null>(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview.url); }, [preview]);

  const onClick = async () => {
    if (busy) return;
    setBusy(true);
    setMsg(null);
    try {
      const blob = await renderCardPng(buildCardModel(awards, date));
      const r = await shareImage(blob, {
        fileName: `result-card-${Date.now()}.png`,
        title: `${APP_NAME} 결과`,
        text: `${awards.headline}: ${awards.winnerNames.join(', ') || '다음 판에!'}`,
      });
      if (!alive.current) return;
      if (r === 'downloaded') setPreview({ url: URL.createObjectURL(blob), note: '이미지를 저장했어요. 안 보이면 이미지를 길게 눌러 저장해 주세요.' });
      else if (r === 'preview') setPreview({ url: URL.createObjectURL(blob), note: '이미지를 길게 눌러 저장해 주세요.' });
      else if (r === 'failed') setMsg('결과 카드를 만들지 못했어요. 잠시 후 다시 해 주세요.');
    } catch {
      if (alive.current) setMsg('결과 카드를 만들지 못했어요. 잠시 후 다시 해 주세요.');
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  return (
    <>
      <button type="button" className="btn" disabled={busy} onClick={() => void onClick()} data-testid="save-image">
        {busy ? '만드는 중...' : '이미지로 저장'}
      </button>
      {msg && <p className="error" role="alert" data-testid="save-image-msg">{msg}</p>}
      {preview && (
        <div className="modal-backdrop" onClick={() => setPreview(null)}>
          <div className="modal card-modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()} data-testid="share-preview-modal">
            <img className="card-preview" src={preview.url} alt="결과 카드" data-testid="share-preview" />
            <p className="modal-msg">{preview.note}</p>
            <div className="modal-actions">
              <button type="button" className="btn primary" onClick={() => setPreview(null)} data-testid="share-preview-close">닫기</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
