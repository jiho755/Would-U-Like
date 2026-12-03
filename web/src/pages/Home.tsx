import { APP_NAME } from '../brand';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ensureApi } from '../api';
import { ConfirmModal, LAST_HOST_KEY, forgetRoom } from '../ConfirmHome';
import { isValidRoomCode, normalizeRoomCode } from '../game/logic';
import { PACK_IDS } from '../game/questions';

export default function Home() {
  const nav = useNavigate();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 방 만들기를 누르기 전에 토큰 갱신/DB 연결/실시간 소켓을 미리 데운다 (렌더를 막지 않는다)
  useEffect(() => { void ensureApi().then((a) => a.warmUp()).catch(() => {}); }, []);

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
      nav(`/host/${room.code}`);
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
      setError('방 코드는 4자리예요 (0, O, 1, I 는 없어요)');
      return;
    }
    // 화면을 옮기기 전에 방이 있는지 여기서 확인한다
    setChecking(true);
    setError(null);
    try {
      const room = await (await ensureApi()).getRoom(c);
      if (!room) {
        setError(`${c} 방을 찾을 수 없어요. 코드를 다시 확인해 주세요.`);
        return;
      }
    } catch {
      setError('방을 확인하지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요.');
      return;
    } finally {
      setChecking(false);
    }
    nav(`/j/${c}`);
  };

  return (
    <main className="page narrow">
      <button type="button" className="guide-btn" onClick={() => nav('/guide')} data-testid="guide-btn">
        <svg viewBox="0 0 24 24" width="1.2em" height="1.2em" aria-hidden="true">
          <circle cx="12" cy="12" r="10" fill="var(--gold)" />
          <text x="12" y="17" textAnchor="middle" fontSize="14" fontWeight="800" fill="var(--gold-ink)" fontFamily="inherit">?</text>
        </svg>
        가이드
      </button>
      <header className="logo-area">
        <img className="logo-mark" src="./favicon.svg" alt="" width="72" height="72" />
        <h1 className="logo" aria-label={APP_NAME}>
          <span className="logo-a">{APP_NAME.slice(0, 2)}</span><span className="logo-b">{APP_NAME.slice(2)}</span>
        </h1>
        <p className="tagline">너 마음 맞히기 밸런스게임</p>
      </header>

      {resume && (
        <button className="btn primary big" onClick={() => nav(`/host/${resume}`)} data-testid="resume-room">
          진행 중인 방 {resume}로 돌아가기
        </button>
      )}
      {resume && (
        <button type="button" className="btn small-btn" disabled={busy} onClick={() => setCloseOpen(true)} data-testid="resume-close">
          방 나가기
        </button>
      )}
      {closeOpen && (
        <ConfirmModal
          message="방에서 나갈까요? 방장이 나가면 방이 닫혀서 참여자 모두 나가게 되고, 이 방은 다시 열 수 없어요."
          confirmLabel="방 나가기"
          danger
          onConfirm={() => void closeResume()}
          onCancel={() => setCloseOpen(false)}
          testIds={{ modal: 'close-modal', confirm: 'close-confirm', cancel: 'close-cancel' }}
        />
      )}

      <section className="card">
        <h2>방장이에요</h2>
        <p className="muted">큰 화면(공용 화면)에서 방을 만들어요.</p>
        <button className="btn primary big" onClick={create} disabled={busy} data-testid="create-room">
          {creating ? '만드는 중...' : '방 만들기'}
        </button>
      </section>

      <section className="card">
        <h2>참여자예요</h2>
        <form onSubmit={(e) => void join(e)}>
          <input
            className="input big"
            placeholder="방 코드 4자리"
            value={code}
            maxLength={4}
            autoCapitalize="characters"
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            data-testid="code-input"
          />
          <button className="btn big" type="submit" disabled={checking} data-testid="join-by-code">
            {checking ? '확인 중...' : '코드로 입장'}
          </button>
        </form>
      </section>
      {error && <p className="error" role="alert">{error}</p>}
    </main>
  );
}
