import { useEffect, useRef, useState } from 'react';
import { LANGS, setLang, t, useLang, type Lang } from './i18n';

/** 홈 왼쪽 위 언어 선택: 지구본 + 현재 언어 이름 알약. 누르면 작은 목록(체크 표시), 바깥을 누르거나 Esc 로 닫는다 */
export function LangSwitch() {
  const lang = useLang();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setOpen(false); btn.current?.focus(); }
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const pick = (l: Lang) => {
    setLang(l);
    setOpen(false);
    btn.current?.focus();
  };

  return (
    <div className="lang-wrap" ref={wrap}>
      <button
        ref={btn}
        type="button"
        className="lang-btn"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${t('lang.pick')}: ${t(`lang.${lang}`)}`}
        data-testid="lang-btn"
      >
        <svg viewBox="0 0 24 24" width="1.2em" height="1.2em" aria-hidden="true" focusable="false">
          <circle cx="12" cy="12" r="9.5" fill="none" stroke="var(--gold)" strokeWidth="2" />
          <ellipse cx="12" cy="12" rx="4" ry="9.5" fill="none" stroke="var(--gold)" strokeWidth="1.8" />
          <path d="M2.5 12h19M4 7.2h16M4 16.8h16" stroke="var(--gold)" strokeWidth="1.8" fill="none" strokeLinecap="round" />
        </svg>
        <span>{t(`lang.${lang}`)}</span>
      </button>
      {open && (
        <ul className="lang-menu" role="listbox" aria-label={t('lang.menu')}>
          {LANGS.map((l) => (
            <li key={l} role="presentation">
              <button
                type="button"
                role="option"
                aria-selected={l === lang}
                className={`lang-opt${l === lang ? ' is-on' : ''}`}
                onClick={() => pick(l)}
                lang={l}
                data-testid={`lang-${l}`}
              >
                <span>{t(`lang.${l}`)}</span>
                {l === lang && (
                  <svg viewBox="0 0 24 24" width="1.1em" height="1.1em" aria-hidden="true" focusable="false">
                    <path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
