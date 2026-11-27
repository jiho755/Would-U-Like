import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { getApi } from '../api';
import { isValidRoomCode, normalizeRoomCode } from '../game/logic';
import { PACK_IDS } from '../game/questions';

export default function Home() {
  const nav = useNavigate();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const room = await getApi().createRoom({ pack_id: PACK_IDS[0] ?? 'daily', per_target: 3, level: 2 });
      nav(`/host/${room.code}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  const join = (e: React.FormEvent) => {
    e.preventDefault();
    const c = normalizeRoomCode(code);
    if (!isValidRoomCode(c)) {
      setError('방 코드는 4자리예요 (0, O, 1, I 는 없어요)');
      return;
    }
    nav(`/j/${c}`);
  };

  return (
    <main className="page narrow">
      <h1 className="logo">우쥬라익</h1>
      <p className="muted">너 마음 맞히기 밸런스게임</p>

      <section className="card">
        <h2>방장이에요</h2>
        <p className="muted">큰 화면(공용 화면)에서 방을 만들어요.</p>
        <button className="btn primary big" onClick={create} disabled={busy} data-testid="create-room">
          방 만들기
        </button>
      </section>

      <section className="card">
        <h2>참여자예요</h2>
        <form onSubmit={join}>
          <input
            className="input big"
            placeholder="방 코드 4자리"
            value={code}
            maxLength={4}
            autoCapitalize="characters"
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            data-testid="code-input"
          />
          <button className="btn big" type="submit" data-testid="join-by-code">코드로 입장</button>
        </form>
      </section>
      {error && <p className="error" role="alert">{error}</p>}
    </main>
  );
}
