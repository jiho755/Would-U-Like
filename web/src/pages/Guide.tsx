import { useNavigate } from 'react-router-dom';
import { appName } from '../brand';
import { useT, type Key } from '../i18n';

// 사전의 guide.s<N>.title / guide.s<N>.i<M> 키를 순서대로 읽는다 (항목 수만 여기서 정한다)
const SECTIONS: { n: number; items: number; ab?: boolean }[] = [
  { n: 0, items: 3 },
  { n: 1, items: 3 },
  { n: 2, items: 2 },
  { n: 3, items: 4, ab: true },
  { n: 4, items: 5 },
  { n: 5, items: 4 },
  { n: 6, items: 2 },
  { n: 7, items: 2 },
  { n: 8, items: 3 },
  { n: 10, items: 4 },
  { n: 9, items: 6 },
];

export default function Guide() {
  const nav = useNavigate();
  const t = useT();
  return (
    <main className="guide">
      <header className="guide-bar">
        <button type="button" className="home-btn" onClick={() => nav('/')} data-testid="guide-back">{t('guide.back')}</button>
        <h1 className="guide-title">{t('guide.title', { app: appName() })}</h1>
      </header>

      <section className="card guide-intro">
        <img src="./favicon.svg" alt="" width="56" height="56" className="guide-logo" />
        <h2>{t('guide.introTitle')}</h2>
        <p>{t('guide.introText')}</p>
      </section>

      {SECTIONS.map((s) => (
        <section className="card" key={s.n} data-testid="guide-section">
          <h2>{t(`guide.s${s.n}.title` as Key)}</h2>
          {s.ab && (
            <div className="guide-ab" aria-hidden="true">
              <span className="ab-item"><span className="tag">A</span></span>
              <span className="ab-item b"><span className="tag">B</span></span>
            </div>
          )}
          <ul>{Array.from({ length: s.items }, (_, i) => <li key={i}>{t(`guide.s${s.n}.i${i}` as Key)}</li>)}</ul>
        </section>
      ))}

      <footer className="guide-foot">
        <a href="./privacy.html" target="_blank" rel="noopener noreferrer" data-testid="privacy-link">{t('guide.privacy')}</a>
        <span aria-hidden="true"> · </span>
        <a href="./terms.html" target="_blank" rel="noopener noreferrer" data-testid="terms-link">{t('guide.terms')}</a>
      </footer>
    </main>
  );
}
