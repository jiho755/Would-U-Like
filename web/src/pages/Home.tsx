import { appName, appTagline } from '../brand';
import { LangSwitch } from '../LangSwitch';
import { useLang, useT } from '../i18n';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ensureApi } from '../api';
import { ConfirmModal, LAST_HOST_KEY, forgetRoom } from '../ConfirmHome';
import { isValidRoomCode, normalizeRoomCode } from '../game/logic';
import { PACK_IDS, loadPack, setPackContext } from '../game/questions';

/** 방(폰) 화면과 API 구현 청크를 미리 받아 둔다 (이미 받았으면 아무 일도 안 한다). 실패해도 조용히 */
function prefetchRoutes() {
  void import('./Join').catch(() => {});
  void ensureApi().catch(() => {});
}

export default function Home() {
  const nav = useNavigate();
  const t = useT();
  const lang = useLang();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 방 만들기를 누르기 전에 토큰 갱신/DB 연결/실시간 소켓을 미리 데운다 (렌더를 막지 않는다)
  useEffect(() => { void ensureApi().then((a) => a.warmUp()).catch(() => {}); }, []);
  // 첫 그림이 끝난 뒤 한가할 때 다음 화면 덩어리를 받아 둔다 (누르는 순간에는 이미 와 있다)
  useEffect(() => {
    const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (h: number) => void });
    if (ric.requestIdleCallback) {
      const h = ric.requestIdleCallback(prefetchRoutes, { timeout: 1500 });
      return () => ric.cancelIdleCallback?.(h);
    }
    const h = setTimeout(prefetchRoutes, 300);
    return () => clearTimeout(h);
  }, []);

  const [resume, setResume] = useState<string | null>(null);
  useEffect(() => {
    const saved = localStorage.getItem(LAST_HOST_KEY);
    if (!saved) return;
    let alive = true;
    void (async () => {
      try {
        const api = await ensureApi();
        const [room, uid] = await Promise.all([api.getRoom(saved), api.getUserId()]);
        if (!alive) return;
        if (room && room.host_id === uid && room.status !== 'ended') setResume(saved);
        else localStorage.removeItem(LAST_HOST_KEY);
      } catch { /* 네트워크 오류면 저장값은 그대로 둔다 */ }
    })();
    return () => { alive = false; };
  }, []);

  const [closeOpen, setCloseOpen] = useState(false);
  const closeResume = async () => {
    if (!resume) return;
    setCloseOpen(false);
    setBusy(true);
    setError(null);
    try {
      await (await ensureApi()).closeRoom(resume);
      forgetRoom(resume);
      setResume(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const create = async () => {
    setBusy(true);
    setCreating(true);
    setError(null);
    try {
      const room = await (await ensureApi()).createRoom({ pack_id: PACK_IDS[0] ?? 'daily', per_target: 3, level: 2 });
      nav(`/j/${room.code}`); // 만든 사람도 폰 화면에서 닉네임을 정하고 같이 플레이한다
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
      setCreating(false);
    }
  };

  const [checking, setChecking] = useState(false);
  const join = async (e: React.FormEvent) => {
    e.preventDefault();
    if (checking) return;
    const c = normalizeRoomCode(code);
    if (!isValidRoomCode(c)) {
      setError(t('home.badCode'));
      return;
    }
    // 화면을 옮기기 전에 방이 있는지 여기서 확인한다
    setChecking(true);
    setError(null);
    let member = false;
    try {
      // 방, 내 id, (이미 참여자라면) 참여자 목록을 한 번의 왕복으로. 방은 api 캐시에 남아 Join 이 바로 그린다
      const api = await ensureApi();
      const [room, players, uid] = await Promise.all([api.getRoom(c), api.listPlayers(c).catch(() => []), api.getUserId()]);
      if (!room) {
        setError(t('home.roomNotFound', { code: c }));
        return;
      }
      setPackContext({ code: c }); // 유료 팩이면 이 방 근거로 받는다 (입장 화면이 이어서 설정/해제)
      void loadPack(room.pack_id).catch(() => {}); // 질문이 나올 때 바로 보이게 미리
      member = players.some((p) => p.id === uid);
    } catch {
      setError(t('home.checkFailed'));
      return;
    } finally {
      setChecking(false);
    }
    nav(`/j/${c}`, { state: { member } });
  };

  return (
    <main className="page narrow">
      <LangSwitch />
      <button type="button" className="guide-btn" onClick={() => nav('/guide')} data-testid="guide-btn">
        <svg viewBox="0 0 24 24" width="1.2em" height="1.2em" aria-hidden="true">
          <circle cx="12" cy="12" r="10" fill="var(--gold)" />
          <text x="12" y="17" textAnchor="middle" fontSize="14" fontWeight="800" fill="var(--gold-ink)" fontFamily="inherit">?</text>
        </svg>
        {t('home.guide')}
      </button>
      <header className="logo-area">
        <img className="logo-mark" src="./favicon.svg" alt="" width="72" height="72" />
        <h1 className={`logo${lang === 'en' ? ' is-long' : ''}`} aria-label={appName()}>
          <span className="logo-a">{t('brand.logoA')}</span><span className="logo-b">{t('brand.logoB')}</span>
        </h1>
        <p className="tagline">{appTagline()}</p>
      </header>

      {resume && (
        <button className="btn primary big" onClick={() => nav(`/j/${resume}`, { state: { member: true } })} data-testid="resume-room">
          {t('home.resume', { code: resume })}
        </button>
      )}
      {resume && (
        <button type="button" className="btn small-btn" disabled={busy} onClick={() => setCloseOpen(true)} data-testid="resume-close">
          {t('home.leaveRoom')}
        </button>
      )}
      {closeOpen && (
        <ConfirmModal
          message={t('home.leaveRoomMsg')}
          confirmLabel={t('home.leaveRoom')}
          danger
          onConfirm={() => void closeResume()}
          onCancel={() => setCloseOpen(false)}
          testIds={{ modal: 'close-modal', confirm: 'close-confirm', cancel: 'close-cancel' }}
        />
      )}

      <section className="card">
        <h2>{t('home.createTitle')}</h2>
        <p className="muted">{t('home.createDesc')}</p>
        <button className="btn primary big" onClick={create} onPointerDown={prefetchRoutes} disabled={busy} data-testid="create-room">
          {creating ? t('home.creating') : t('home.create')}
        </button>
      </section>

      <section className="card">
        <h2>{t('home.joinTitle')}</h2>
        <form onSubmit={(e) => void join(e)}>
          <input
            className="input big"
            placeholder={t('home.codePlaceholder')}
            value={code}
            maxLength={4}
            autoCapitalize="characters"
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            data-testid="code-input"
          />
          <button className="btn big" type="submit" onPointerDown={prefetchRoutes} disabled={checking} data-testid="join-by-code">
            {checking ? t('home.checking') : t('home.joinByCode')}
          </button>
        </form>
      </section>
      {error && <p className="error" role="alert">{error}</p>}
    </main>
  );
}
