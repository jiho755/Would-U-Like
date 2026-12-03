import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { fireConfetti, prefersReducedMotion } from '../confetti';
import { Cue, CountUp, EndFx } from '../fx';
import { playSfx, stopSfx } from '../sfx';
import { SoundToggle } from '../SoundToggle';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { getApi } from '../api';
import {
  REVEAL_WAIT_SEC, RECOMMENDED_PLAYERS, allSubmittedOnline, canStart, requiredSubmitters,
  nextPosition, normalizeRoomCode, pickQuestion, roundAnswers, roundKey, scoreRound, skipTargetPatch, startGamePatch, totalScores, withRoundQuestion,
} from '../game/logic';
import { LEVEL_LABELS, PACK_IDS, getQuestion, loadPack, packLabel } from '../game/questions';
import { usePack, useQuestion, useRoomPacksReady } from '../usePacks';
import type { Room, RoomPatch } from '../game/types';
import { useRoomData } from '../useRoomData';
import { useOfflinePlayers } from '../usePresence';
import { CLOSE_MESSAGE, ConfirmModal, HomeButton, LAST_HOST_KEY, forgetRoom, usedKey } from '../ConfirmHome';
import { copyInvite, joinUrl, shareInvite } from '../share';
import { useKeepAwake } from '../keepAwake';
import { computeAwards } from '../game/awards';
import { WaitCards } from '../WaitCards';
import { AwardRanking, Highlights, ResultShare, SaveImageButton, WinnerCard } from '../EndedBoard';
import { useResultCreation } from '../useResultCreation';

/** 공개 버튼을 누른 뒤 카드가 흔들리며 뜸을 들이는 시간 (두 번째 탭으로 건너뛸 수 있다) */
const SUSPENSE_MS = 1200;

const loadUsed = (code: string): string[] => {
  try { return JSON.parse(localStorage.getItem(usedKey(code)) ?? '[]') as string[]; } catch { return []; }
};

function Qr({ url }: { url: string }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    let alive = true;
    // QR 라이브러리는 방장 로비에서만 필요하다 (홈/참여자 번들에 넣지 않는다)
    void import('qrcode')
      .then((m) => m.default.toDataURL(url, { margin: 1, width: 360 }))
      .then((d) => alive && setSrc(d))
      .catch(() => {});
    return () => { alive = false; };
  }, [url]);
  return src ? <img className="qr" src={src} alt="참여 QR" data-testid="qr" /> : <div className="qr" />;
}

export default function Host() {
  useKeepAwake(); // 방장 화면은 로비부터 결과까지 계속 켜 둔다
  const code = normalizeRoomCode(useParams().code ?? '');
  const { room, players, answers, allAnswers, myId, error, refresh, refreshing, reload, epoch, applyRoom } = useRoomData(code);
  const { offline, synced } = useOfflinePlayers(code, players.map((p) => p.id), room != null, epoch);
  const [kickTarget, setKickTarget] = useState<{ id: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [copied, setCopied] = useState(false);
  const [shareMsg, setShareMsg] = useState<string | null>(null);
  const nav = useNavigate();
  const [closeOpen, setCloseOpen] = useState(false);
  const seenRoom = useRef(false); // 방을 한 번이라도 본 뒤 사라지면 "닫힘"
  const closingByMe = useRef(false);
  if (room) seenRoom.current = true;
  const roomClosed = room === null && seenRoom.current;
  useEffect(() => {
    if (roomClosed && !closingByMe.current) forgetRoom(code);
  }, [roomClosed, code]);

  const isMyRoom = !!room && !!myId && room.host_id === myId;
  useEffect(() => {
    if (isMyRoom) localStorage.setItem(LAST_HOST_KEY, code);
  }, [isMyRoom, code]);

  const key = room ? roundKey(room.target_index, room.q_index) : '';
  const status = room?.status;

  // 선택 중 경과 시간 (방장 화면이 켜진 시점부터)
  useEffect(() => {
    if (status !== 'choosing') return;
    setElapsed(0);
    const t = setInterval(() => setElapsed((e) => e + 1), 1000);
    return () => clearInterval(t);
  }, [status, key]);

  const nameOf = useMemo(() => {
    const m = new Map(players.map((p) => [p.id, p.name]));
    return (id: string) => m.get(id) ?? '(나간 사람)';
  }, [players]);

  // 선택한 팩은 로비에서 바꿀 때마다 미리 읽어 둔다. 질문은 읽힌 팩에서 찾는다
  usePack(room?.pack_id);
  const question = useQuestion(room?.question_id);
  const packsReady = useRoomPacksReady(room, room?.status === 'ended');
  const awards = useMemo(
    () => (room && room.status === 'ended' && packsReady ? computeAwards(room, players, allAnswers, getQuestion) : null),
    [room, players, allAnswers, packsReady],
  );

  useResultCreation(code, room, applyRoom);

  // ---- 공개 서스펜스 (화면 연출만. 공개 신호/점수는 바로 보낸다) ----
  const [suspense, setSuspense] = useState<{ t0: number; skipped: boolean } | null>(null);
  const flipRef = useRef({ allCorrect: false });
  const scoreBefore = useRef<Record<string, number> | undefined>(undefined);
  useEffect(() => {
    if (!suspense) return;
    const end = () => { stopSfx('drumroll'); setSuspense(null); };
    let timer: ReturnType<typeof setTimeout>;
    if (status === 'reveal') {
      const wait = suspense.skipped ? 0 : Math.max(0, SUSPENSE_MS - (Date.now() - suspense.t0));
      timer = setTimeout(() => {
        end();
        playSfx('reveal', 'host');
        if (flipRef.current.allCorrect) void fireConfetti('reveal');
      }, wait);
    } else {
      timer = setTimeout(end, 4000); // 공개 신호가 안 오면(실패 등) 연출을 접는다
    }
    return () => clearTimeout(timer);
  }, [suspense, status]);
  useEffect(() => () => stopSfx('drumroll'), []);
  const skipSuspense = () => {
    if (!suspense || suspense.skipped) return;
    stopSfx('drumroll');
    setSuspense({ ...suspense, skipped: true });
  };

  const flashCopied = () => {
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  const onCopy = async () => {
    if (await copyInvite(code)) { setShareMsg(null); flashCopied(); } else setShareMsg('복사하지 못했어요. 주소를 길게 눌러 복사해 주세요');
  };
  const onShare = async () => {
    const r = await shareInvite(code);
    if (r === 'copied') { setShareMsg(null); flashCopied(); }
    else setShareMsg(r === 'failed' ? '공유하지 못했어요. 주소를 길게 눌러 복사해 주세요' : null);
  };

  /** fn 이 갱신된 방 행을 돌려주면 구독을 기다리지 않고 바로 반영(다른 데이터는 백그라운드로 다시 읽음). 아니면 바로 전부 다시 읽는다. */
  const run = async (fn: () => Promise<Room | void>) => {
    setBusy(true);
    setActionError(null);
    try {
      const r = await fn();
      if (r) applyRoom(r);
      else await refresh();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  if (room === undefined) return <main className="page host"><p className="muted">{error ?? '불러오는 중...'}</p></main>;
  if (roomClosed && !closingByMe.current)
    return (
      <main className="page host" data-testid="room-closed">
        <h1>방이 닫혔어요</h1>
        <Link className="btn big" to="/" data-testid="closed-home">홈</Link>
      </main>
    );
  if (room === null)
    return (
      <main className="page host">
        <h1>방을 찾을 수 없어요</h1>
        <Link className="btn big" to="/">처음으로</Link>
      </main>
    );
  if (myId && room.host_id !== myId)
    return (
      <main className="page host">
        <h1>이 방의 방장이 아니에요</h1>
        <p className="muted">방장이 만든 브라우저에서 열어야 해요. 참여자는 QR로 입장해 주세요.</p>
        <Link className="btn big" to={`/j/${code}`}>참여자로 입장</Link>
      </main>
    );

  const closeRoom = async () => {
    setCloseOpen(false);
    setBusy(true);
    setActionError(null);
    closingByMe.current = true;
    try {
      await getApi().closeRoom(code);
      forgetRoom(code);
      nav('/');
    } catch (e) {
      closingByMe.current = false;
      setActionError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  const update = (patch: RoomPatch) => run(() => getApi().updateRoom(code, patch));

  /** 질문을 뽑아 choosing 으로 (이 방에서 안 나온 질문 우선, 다 쓰면 처음부터) */
  const beginChoosing = async (targetIndex: number, qIndex: number, r: Room) => {
    const used = loadUsed(code);
    const opts = { pack: r.pack_id, level: r.level };
    const pool = await loadPack(r.pack_id);
    const q = pickQuestion(pool, { ...opts, usedIds: used }) ?? pickQuestion(pool, { ...opts, usedIds: [] });
    if (!q) throw new Error('이 팩/수위에 맞는 질문이 없어요');
    localStorage.setItem(usedKey(code), JSON.stringify([...used, q.id]));
    // 질문 id 와 라운드별 기록(명장면용)을 한 번에 쓴다
    return getApi().updateRoom(code, {
      status: 'choosing', target_index: targetIndex, q_index: qIndex, question_id: q.id,
      round_questions: withRoundQuestion(r.round_questions, targetIndex, qIndex, q.id),
    });
  };

  const playerIds = players.map((p) => p.id);
  const targetId = room.target_order[room.target_index];
  const target = players.find((p) => p.id === targetId);

  const reveal = () => {
    // 연출: 드럼롤 + 카드 흔들림 (모션 줄이기면 뜸 없이 바로). 아래 데이터 흐름은 그대로 즉시 진행한다
    const reduced = prefersReducedMotion();
    scoreBefore.current = Object.fromEntries(players.map((p) => [p.id, p.score]));
    if (!reduced) playSfx('drumroll', 'host');
    setSuspense({ t0: Date.now(), skipped: reduced });
    return doReveal();
  };
  const doReveal = () =>
    run(async () => {
      const api = getApi();
      // 한 번 읽은 전체 답으로 대상자 답 확인과 총점 계산을 함께 한다 (방장은 전부 보인다)
      const all = await api.listAllAnswers(code);
      const result = scoreRound(targetId, playerIds, roundAnswers(all, key));
      if (!result.targetChoice) throw new Error('대상자가 아직 안 냈어요');
      // 저장된 점수에 더하지 않고 답 기록 전체에서 총점을 다시 계산 → 재시도해도 결과가 같다
      await api.setScores(code, totalScores(room.target_order, playerIds, all, key)); // 점수 먼저 (내부에서 병렬)
      return api.updateRoom(code, { status: 'reveal' });
    });

  const position = {
    targetIndex: room.target_index, qIndex: room.q_index,
    perTarget: room.per_target, targetCount: room.target_order.length,
  };

  const next = () =>
    run(async () => {
      const n = nextPosition(position);
      if (n.status === 'choosing') return beginChoosing(n.targetIndex, n.qIndex, room);
      if (n.status === 'intro')
        return getApi().updateRoom(code, { status: 'intro', target_index: n.targetIndex, q_index: 0, question_id: null });
      return getApi().updateRoom(code, { status: 'ended' });
    });

  const result = scoreRound(targetId ?? '', playerIds, answers);
  flipRef.current.allCorrect = result.wrong.length === 0 && result.correct.length > 0;
  const suspended = !!suspense && room.status === 'reveal';
  const submittedIds = new Set(answers.map((a) => a.player_id));
  // 오프라인 참여자는 기다리지 않는다 (대상자는 예외: 반드시 제출해야 함)
  const required = new Set(requiredSubmitters(targetId ?? '', playerIds, offline));
  const notSubmitted = players.filter((p) => required.has(p.id) && !submittedIds.has(p.id));
  const goneNotSubmitted = players.filter((p) => !required.has(p.id) && !submittedIds.has(p.id));
  const submittedRequired = answers.filter((a) => required.has(a.player_id)).length;
  const everyone = allSubmittedOnline(targetId ?? '', playerIds, offline, answers);
  const targetGone = !!target && offline.has(target.id);
  const goneBadge = (id: string) =>
    offline.has(id) ? <span className="gone" data-testid={`gone-${nameOf(id)}`}>나감</span> : null;
  const skipTarget = () =>
    update(skipTargetPatch({ targetIndex: room.target_index, targetCount: room.target_order.length }));
  const targetGoneBanner = targetGone && room.status !== 'lobby' && room.status !== 'ended' && (
    <div className="target-gone" data-testid="target-gone">
      <span><strong>{target?.name}</strong>님이 나갔어요</span>
      <button className="btn" disabled={busy} onClick={() => void skipTarget()} data-testid="skip-target">이 대상자 건너뛰기</button>
    </div>
  );
  // 한 판 더: 접속 상태가 아직 동기화 전이면 아무도 지우지 않는다(null)
  const playAgain = () =>
    run(() => getApi().resetRoom(code, synced ? new Set(playerIds.filter((id) => !offline.has(id))) : null));
  const nextStatus = nextPosition(position).status;
  const nextLabel = nextStatus === 'choosing' ? '다음 질문' : nextStatus === 'intro' ? '다음 주인공' : '결과 보기';

  let body: React.ReactNode;

  if (room.status === 'lobby') {
    const url = joinUrl(code);
    body = (
      <div className="lobby">
        <div className="lobby-left">
          <Qr url={url} />
          <div className="code-col">
            <p className="code" data-testid="room-code">{code}</p>
            <div className="share-row">
              <button className="btn primary" onClick={() => void onShare()} data-testid="share-link">링크 공유하기</button>
              <button className="btn" onClick={() => void onCopy()} data-testid="copy-link">링크 복사</button>
            </div>
            {copied && <p className="ok" role="status" data-testid="copied-msg">복사됐어요!</p>}
            {shareMsg && <p className="error" role="alert">{shareMsg}</p>}
          </div>
          <p className="muted small join-url" data-testid="join-url">{url}</p>
        </div>
        <div className="lobby-right">
          <h2>참여자 {players.length}명</h2>
          <ul className="names" data-testid="player-list">
            {players.map((p) => (
              <li key={p.id} className={offline.has(p.id) ? 'is-gone' : undefined} data-testid={`player-${p.name}`}>
                {p.name}
                {goneBadge(p.id)}
                <button
                  type="button" className="kick-btn" aria-label={`${p.name} 내보내기`} title="내보내기"
                  onClick={() => setKickTarget({ id: p.id, name: p.name })} data-testid={`kick-${p.name}`}
                >✕</button>
              </li>
            ))}
            {players.length === 0 && <li className="muted">QR을 찍거나 코드를 입력해 입장해 주세요</li>}
          </ul>
          <div className="settings">
            <label>
              팩
              <select value={room.pack_id} onChange={(e) => void update({ pack_id: e.target.value })} data-testid="pack-select">
                {PACK_IDS.map((id) => <option key={id} value={id}>{packLabel(id)}</option>)}
              </select>
            </label>
            <label>
              수위
              <select value={room.level} onChange={(e) => void update({ level: Number(e.target.value) })} data-testid="level-select">
                {[1, 2, 3].map((l) => <option key={l} value={l}>{LEVEL_LABELS[l]}</option>)}
              </select>
            </label>
            <label>
              대상자당 질문
              <select value={room.per_target} onChange={(e) => void update({ per_target: Number(e.target.value) })} data-testid="per-target-select">
                {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}개</option>)}
              </select>
            </label>
          </div>
          <button
            className="btn primary huge-btn"
            disabled={busy || !canStart(players.length)}
            onClick={() => void update(startGamePatch(playerIds))}
            data-testid="start-game"
          >
            시작하기
          </button>
          {players.length < RECOMMENDED_PLAYERS && (
            <p className="muted">{canStart(players.length) ? '3명 이상이면 더 재밌어요' : '2명 이상 모이면 시작할 수 있어요'}</p>
          )}
        </div>
      </div>
    );
  } else if (room.status === 'intro') {
    body = (
      <div className="center-col">
        <WaitCards />
        <p className="muted">이번 주인공은</p>
        <Cue trigger={`intro-${room.target_index}`} sfx="deal" role="host" />
        <h1 className="giant pop-bounce" key={room.target_index} data-testid="intro-target">{target?.name ?? '?'}!</h1>
        {targetGoneBanner}
        <button className="btn primary huge-btn" disabled={busy} onClick={() => void run(() => beginChoosing(room.target_index, 0, room))} data-testid="show-question">
          질문 보기
        </button>
      </div>
    );
  } else if (room.status === 'choosing') {
    const targetDone = submittedIds.has(targetId);
    const canForce = !everyone && elapsed >= REVEAL_WAIT_SEC && targetDone;
    body = (
      <div className="center-col">
        <Cue trigger={`deal-${key}`} sfx="deal" role="host" />
        <p className="muted">{target?.name}의 선택은?</p>
        {targetGoneBanner}
        {question && (
          <div className={`ab${suspense ? ' suspense' : ''}`}>
            <div className="ab-item a"><span className="tag">A</span>{question.a}</div>
            <div className="ab-item b"><span className="tag">B</span>{question.b}</div>
          </div>
        )}
        <p className="progress" data-testid="progress">제출 {submittedRequired}/{required.size}</p>
        {everyone ? (
          <p className="ok lead" data-testid="all-submitted">모두 제출!</p>
        ) : (
          <p className="muted lead" data-testid="waiting">
            기다리는 중: {notSubmitted.map((p) => p.name).join(', ')}
          </p>
        )}
        {goneNotSubmitted.length > 0 && (
          <p className="muted small" data-testid="gone-list">
            안 기다려요: {goneNotSubmitted.map((p) => <span key={p.id}>{p.name}{goneBadge(p.id)} </span>)}
          </p>
        )}
        {everyone && (
          <button className="btn primary huge-btn" disabled={busy} onClick={() => void reveal()} data-testid="reveal">공개하기</button>
        )}
        {canForce && (
          <button className="btn huge-btn" disabled={busy} onClick={() => void reveal()} data-testid="reveal-partial">안 낸 사람 빼고 공개</button>
        )}
        {!everyone && !canForce && (
          <p className="muted small">
            {targetDone ? `${Math.max(REVEAL_WAIT_SEC - elapsed, 0)}초 뒤 안 낸 사람 빼고 공개할 수 있어요` : '대상자가 제출해야 공개할 수 있어요'}
          </p>
        )}
      </div>
    );
  } else if (room.status === 'reveal' || room.status === 'talk') {
    const talk = room.status === 'talk';
    body = (
      <div className={`center-col reveal-col${talk ? ' is-talk' : ''}${suspended ? ' is-suspense' : ''}`}>
        {targetGoneBanner}
        <p className="muted">{target?.name}의 선택</p>
        <div className="reveal-main">
        {question && (
          <>
            <div className={`ab${suspended ? ' suspense' : ''}`}>
              <div className={`ab-item a ${suspended ? '' : result.targetChoice === 'A' ? 'picked' : 'dim'}`}><span className="tag">A</span>{question.a}</div>
              <div className={`ab-item b ${suspended ? '' : result.targetChoice === 'B' ? 'picked' : 'dim'}`}><span className="tag">B</span>{question.b}</div>
            </div>
          </>
        )}
        <div className="wrong-board" data-testid="verdicts">
          {result.wrong.length > 0 ? (
            <>
              <h3 className="bad">틀린 사람</h3>
              <p className="wrong-names" data-testid="wrong-list">{result.wrong.map(nameOf).join(', ')}</p>
            </>
          ) : (
            <p className="all-correct" data-testid="wrong-list">모두 맞혔어요!</p>
          )}
          <p className="side-list">
            <span className="ok">맞힌 사람</span> <span data-testid="correct-list">{result.correct.map(nameOf).join(', ') || '없어요'}</span>
            {result.missing.length > 0 && <> · <span className="muted">안 낸 사람 {result.missing.map(nameOf).join(', ')}</span></>}
          </p>
        </div>
        </div>
        {talk && question && (
          <div className="talk" data-testid="talk">
            <h2>이야기 타임 · <strong>{target?.name}</strong>에게 질문!</h2>
            <p className="bigtext">{question.followTarget}</p>
          </div>
        )}
        <Scoreboard players={players} from={scoreBefore.current} animate={!suspended} />
        {talk ? (
          <button className="btn primary huge-btn" disabled={busy} onClick={() => void next()} data-testid="next">{nextLabel}</button>
        ) : (
          <button className="btn primary huge-btn" disabled={busy} onClick={() => void update({ status: 'talk' })} data-testid="to-talk">이야기 타임</button>
        )}
      </div>
    );
  } else {
    body = (
      <div className="center-col ended">
        <h1 className="ended-title">게임 끝!</h1>
        {awards && <EndFx celebrate={awards.winnerNames.length > 0} role="host" />}
        {awards && <WinnerCard awards={awards} />}
        {awards && <AwardRanking awards={awards} />}
        {awards && <Highlights awards={awards} />}
        <div className="ended-actions">
          {awards && <ResultShare awards={awards} resultId={room.result_id} />}
          {awards && <SaveImageButton awards={awards} date={new Date()} />}
          <button className="btn primary huge-btn" disabled={busy} onClick={() => void playAgain()} data-testid="play-again">
            같은 멤버로 한 판 더
          </button>
          <Link className="btn huge-btn" to="/">처음으로</Link>
        </div>
      </div>
    );
  }

  return (
    <main className="page host" data-testid="host-page" onClickCapture={skipSuspense}>
      <header className="host-head">
        <div className="head-left">
          <HomeButton
            label="홈"
            confirm={room.status !== 'lobby' && room.status !== 'ended'}
            message="홈으로 가도 방은 그대로 남아요. 홈에서 다시 돌아올 수 있어요."
            testId="home-btn"
          />
          <button type="button" className="home-btn" disabled={refreshing} onClick={() => void reload()} data-testid="refresh-btn">
            {refreshing ? '읽는 중...' : '새로고침'}
          </button>
          <button type="button" className="home-btn" disabled={busy} onClick={() => setCloseOpen(true)} data-testid="close-room-btn">
            방 닫기
          </button>
        </div>
        <span className="code-chip">방 코드 <strong>{code}</strong></span>
        <SoundToggle role="host" />
        {room.status !== 'lobby' && room.status !== 'ended' && (
          <span className="head-progress">
            질문 {room.q_index + 1}/{room.per_target} · 주인공 {room.target_index + 1}/{room.target_order.length}
          </span>
        )}
      </header>
      {body}
      {(actionError || error) && <p className="error" role="alert">{actionError ?? error}</p>}
      {closeOpen && (
        <ConfirmModal
          message={CLOSE_MESSAGE}
          confirmLabel="닫기"
          danger
          onConfirm={() => void closeRoom()}
          onCancel={() => setCloseOpen(false)}
          testIds={{ modal: 'close-modal', confirm: 'close-confirm', cancel: 'close-cancel' }}
        />
      )}
      {kickTarget && (
        <ConfirmModal
          message={`${kickTarget.name}님을 내보낼까요? 내보내도 같은 코드로 다시 들어올 수 있어요.`}
          confirmLabel="내보내기"
          danger
          onConfirm={() => {
            const k = kickTarget;
            setKickTarget(null);
            void run(async () => { await getApi().removePlayer(code, k.id); });
          }}
          onCancel={() => setKickTarget(null)}
          testIds={{ modal: 'kick-modal', confirm: 'kick-confirm', cancel: 'kick-cancel' }}
        />
      )}
    </main>
  );
}

const Scoreboard = memo(function Scoreboard({ players, from, animate }: { players: { id: string; name: string; score: number }[]; from?: Record<string, number>; animate: boolean }) {
  return (
    <ul className="scoreboard" data-testid="scoreboard">
      {players.map((p) => (
        <li key={p.id} data-testid={`score-${p.name}`}>{p.name} <strong><CountUp from={from?.[p.id]} to={p.score} animate={animate} /></strong></li>
      ))}
    </ul>
  );
});
