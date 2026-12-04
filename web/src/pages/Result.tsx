import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { getApi } from '../api';
import { appName } from '../brand';
import { tp, useLang, useT } from '../i18n';
import { AwardRanking, Highlights, SaveImageButton, WinnerCard } from '../EndedBoard';
import { localizeSnapshot, snapshotToAwards, type ResultSnapshot } from '../game/resultSnapshot';
import { formatDate } from '../formatDate';

type State = { kind: 'loading' } | { kind: 'missing' } | { kind: 'error' } | { kind: 'ok'; snap: ResultSnapshot };

/** 결과 페이지 #/r/:id — 링크만 있으면 누구나(로그인 없이) 최종 결과를 본다 */
export default function Result() {
  const id = useParams().id ?? '';
  const t = useT();
  const lang = useLang();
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

  const raw = state.kind === 'ok' ? state.snap : null;
  // 보는 사람 언어가 스냅샷 언어와 다르면 질문 id 로 다시 번역한다 (실패하면 저장된 문구 그대로)
  const [translated, setTranslated] = useState<{ raw: ResultSnapshot; lang: string; snap: ResultSnapshot } | null>(null);
  const needsTranslation = !!raw && (raw.lang ?? 'ko') !== lang;
  useEffect(() => {
    if (!raw || !needsTranslation) { setTranslated(null); return; }
    let alive = true;
    void localizeSnapshot(raw, lang).then((s) => { if (alive) setTranslated({ raw, lang, snap: s }); });
    return () => { alive = false; };
  }, [raw, lang, needsTranslation]);
  const snap = !raw ? null : !needsTranslation ? raw : translated && translated.raw === raw && translated.lang === lang ? translated.snap : null;
  const awards = useMemo(() => (snap ? snapshotToAwards(snap) : null), [snap]);
  const date = useMemo(() => (snap ? new Date(snap.createdAt) : null), [snap]);

  return (
    <main className="page result-page" data-testid="result-page">
      <header className="result-head">
        <Link to="/" className="result-brand">{appName()}</Link>
        <span className="muted">{t('result.title')}</span>
      </header>

      {(state.kind === 'loading' || (raw && !snap)) && <p className="muted center result-note" data-testid="result-loading">{t('result.loading')}</p>}

      {state.kind === 'missing' && (
        <section className="card result-note center" data-testid="result-missing">
          <h2>{t('result.missingTitle')}</h2>
          <p className="muted">{t('result.missingDesc')}</p>
          <Link className="btn primary huge-btn" to="/">{t('result.goPlay', { app: appName() })}</Link>
        </section>
      )}

      {state.kind === 'error' && (
        <section className="card result-note center" data-testid="result-error">
          <h2>{t('result.errorTitle')}</h2>
          <p className="muted">{t('result.errorDesc')}</p>
          <button type="button" className="btn primary huge-btn" onClick={() => setAttempt((a) => a + 1)}>{t('result.retry')}</button>
        </section>
      )}

      {snap && awards && date && (
        <div className="stack center ended result-body">
          <p className="result-meta" data-testid="result-meta">
            <span data-testid="result-date">{formatDate(date)}</span>
            <span aria-hidden="true">·</span>
            <span data-testid="result-pack">{snap.packLabel} · {snap.levelLabel}</span>
            <span aria-hidden="true">·</span>
            <span>{tp('result.players', snap.playerCount)}</span>
          </p>
          <WinnerCard awards={awards} />
          <AwardRanking awards={awards} />
          <Highlights awards={awards} />
          <div className="result-actions">
            <Link className="btn primary huge-btn" to="/" data-testid="result-cta">{t('result.cta', { app: appName() })}</Link>
            <SaveImageButton awards={awards} date={date} />
          </div>
        </div>
      )}
    </main>
  );
}
