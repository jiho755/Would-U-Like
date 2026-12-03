import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { getApi } from '../api';
import { APP_NAME } from '../brand';
import { AwardRanking, Highlights, SaveImageButton, WinnerCard } from '../EndedBoard';
import { snapshotToAwards, type ResultSnapshot } from '../game/resultSnapshot';
import { formatDate } from '../formatDate';

type State = { kind: 'loading' } | { kind: 'missing' } | { kind: 'error' } | { kind: 'ok'; snap: ResultSnapshot };

/** 결과 페이지 #/r/:id — 링크만 있으면 누구나(로그인 없이) 최종 결과를 본다 */
export default function Result() {
  const id = useParams().id ?? '';
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    setState({ kind: 'loading' });
    getApi().getResult(id).then(
      (snap) => { if (alive) setState(snap ? { kind: 'ok', snap } : { kind: 'missing' }); },
      () => { if (alive) setState({ kind: 'error' }); },
    );
    return () => { alive = false; };
  }, [id, attempt]);

  const snap = state.kind === 'ok' ? state.snap : null;
  const awards = useMemo(() => (snap ? snapshotToAwards(snap) : null), [snap]);
  const date = useMemo(() => (snap ? new Date(snap.createdAt) : null), [snap]);

  return (
    <main className="page result-page" data-testid="result-page">
      <header className="result-head">
        <Link to="/" className="result-brand">{APP_NAME}</Link>
        <span className="muted">게임 결과</span>
      </header>

      {state.kind === 'loading' && <p className="muted center result-note" data-testid="result-loading">결과를 불러오는 중...</p>}

      {state.kind === 'missing' && (
        <section className="card result-note center" data-testid="result-missing">
          <h2>결과를 찾을 수 없어요</h2>
          <p className="muted">90일이 지나 지워졌거나 잘못된 링크예요</p>
          <Link className="btn primary huge-btn" to="/">{APP_NAME} 하러 가기</Link>
        </section>
      )}

      {state.kind === 'error' && (
        <section className="card result-note center" data-testid="result-error">
          <h2>결과를 불러오지 못했어요</h2>
          <p className="muted">인터넷 연결을 확인하고 다시 시도해 주세요</p>
          <button type="button" className="btn primary huge-btn" onClick={() => setAttempt((a) => a + 1)}>다시 시도</button>
        </section>
      )}

      {snap && awards && date && (
        <div className="stack center ended result-body">
          <p className="result-meta" data-testid="result-meta">
            <span data-testid="result-date">{formatDate(date)}</span>
            <span aria-hidden="true">·</span>
            <span data-testid="result-pack">{snap.packLabel} · {snap.levelLabel}</span>
            <span aria-hidden="true">·</span>
            <span>{snap.playerCount}명</span>
          </p>
          <WinnerCard awards={awards} />
          <AwardRanking awards={awards} />
          <Highlights awards={awards} />
          <div className="result-actions">
            <Link className="btn primary huge-btn" to="/" data-testid="result-cta">나도 {APP_NAME} 하러 가기</Link>
            <SaveImageButton awards={awards} date={date} />
          </div>
        </div>
      )}
    </main>
  );
}
