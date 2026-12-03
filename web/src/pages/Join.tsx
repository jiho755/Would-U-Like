import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { ApiError, getApi } from '../api';
import { cleanName, DUPLICATE_NAME_MESSAGE, isNameTaken, normalizeRoomCode, scoreRound } from '../game/logic';
import { computeAwards } from '../game/awards';
import { AwardRanking, Highlights, MyAward, ResultShare, SaveImageButton, WinnerCard } from '../EndedBoard';
import { getQuestion } from '../game/questions';
import { usePack, useQuestion, useRoomPacksReady } from '../usePacks';
import type { Choice } from '../game/types';
import { roundKey } from '../game/logic';
import { useRoomData } from '../useRoomData';
import { HomeButton } from '../ConfirmHome';
import { shareInvite } from '../share';
import { Cue, EndFx } from '../fx';
import { playSfx } from '../sfx';
import { SoundToggle } from '../SoundToggle';
import { WaitCards } from '../WaitCards';

export default function Join() {
  const code = normalizeRoomCode(useParams().code ?? '');
  const { room, players, answers, allAnswers, myId, error, loaded, refresh, refreshSoon, addLocalAnswer, removeLocalAnswer, addLocalPlayer, holdReads } = useRoomData(code);
  // 홈에서 코드로 들어올 때 이미 이 방의 참여자임을 알았다면, 읽기가 끝나기 전에 이름 입력을 보여주지 않는다
  const knownMember = (useLocation().state as { member?: boolean } | null)?.member === true;
  const [name, setName] = useState('');
  const [inviteMsg, setInviteMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [kicked, setKicked] = useState(false);
  const wasMember = useRef(false);
  const seenRoom = useRef(false); // 방을 한 번이라도 본 뒤 사라지면 "방장이 닫음"
  if (room) seenRoom.current = true;
  // 게임이 한 번이라도 진행된 뒤 다시 대기실이 되면 "다음 판을 기다리는 중"
  const [playedBefore, setPlayedBefore] = useState(false);

  const isMember = !!myId && players.some((p) => p.id === myId);
  // 입장한 사람은 접속 중임을 알린다 (방장 화면의 "나감" 표시용)
  useEffect(() => {
    if (!isMember) return;
    return getApi().trackPresence(code);
  }, [code, isMember]);
  // 있던 내 참여 기록이 사라지면 방장이 내보낸 것 (나가기는 홈으로 이동하므로 여기 오지 않음)
  useEffect(() => {
    if (isMember) { wasMember.current = true; setKicked(false); }
    else if (wasMember.current) { wasMember.current = false; setKicked(true); }
  }, [isMember]);

  const status = room?.status;
  // 방의 팩을 알면 미리 읽어 둔다 (질문이 나올 때 바로 보이게). 질문 하나만 쓰므로 팩 하나만 받는다
  usePack(room?.pack_id);
  const question = useQuestion(room?.question_id);
  const packsReady = useRoomPacksReady(room, status === 'ended');
  const awards = useMemo(
    () => (room && room.status === 'ended' && packsReady ? computeAwards(room, players, allAnswers, getQuestion) : null),
    [room, players, allAnswers, packsReady],
  );
  useEffect(() => {
    if (isMember && status && status !== 'lobby') setPlayedBefore(true);
  }, [isMember, status]);

  // 공개 단계에 들어온 뒤 2초가 지나면 (답이 적어도) 있는 그대로 보여준다
  const [revealSettled, setRevealSettled] = useState(false);
  const revealed = status === 'reveal' || status === 'talk';
  useEffect(() => {
    setRevealSettled(false);
    if (!revealed) return;
    const t = setTimeout(() => setRevealSettled(true), 2000);
    return () => clearTimeout(t);
  }, [revealed, room?.target_index, room?.q_index]);

  const submitting = useRef(false); // 제출 연타 방지 (서버 응답이 올 때까지)

  if (room === undefined) {
    return <main className="page player"><p className="muted">{error ?? '불러오는 중...'}</p></main>;
  }
  if (room === null && seenRoom.current) {
    return (
      <main className="page player" data-testid="room-closed">
        <h1>방장이 방을 닫았어요</h1>
        <p className="muted">이 방은 더 이상 열 수 없어요.</p>
        <Link className="btn big" to="/" data-testid="closed-home">홈으로</Link>
      </main>
    );
  }
  if (room === null) {
    return (
      <main className="page player">
        <h1>방을 찾을 수 없어요</h1>
        <p className="muted">코드 {code} 를 다시 확인해 주세요.</p>
        <Link className="btn big" to="/">처음으로</Link>
      </main>
    );
  }

  const me = players.find((p) => p.id === myId);
  const target = players.find((p) => p.id === room.target_order[room.target_index]);
  const isTarget = !!me && target?.id === me.id;
  const key = roundKey(room.target_index, room.q_index);
  const myAnswer = answers.find((a) => a.player_id === myId && a.round_key === key);

  const join = (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!cleanName(name)) { setActionError('이름은 1~10자로 적어주세요'); return; }
    setNameError(null);
    setActionError(null);
    setBusy(true);
    const release = holdReads(); // 서버에 닿기 전의 읽기(아직 참여자가 아니라 빈 목록)가 화면을 덮지 않게
    void (async () => {
      try {
        // 대기실은 서버가 받아 준 뒤에만 보여준다 (닉네임 중복 오류를 지켜야 한다)
        addLocalPlayer(await getApi().joinRoom(code, name));
        refreshSoon(); // 다른 참여자 목록은 백그라운드로
      } catch (err) {
        if (err instanceof ApiError && err.code === 'duplicate') {
          setNameError(err.message);
          setTimeout(() => nameRef.current?.focus(), 0);
        } else setActionError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
        release();
      }
    })();
  };

  /** 낙관적 제출: "제출 완료"를 바로 보여주고 서버에는 뒤에서 보낸다. 실패하면 선택 화면으로 되돌리고 오류를 보여준다 */
  const submit = (choice: Choice) => {
    if (submitting.current || !myId) return;
    submitting.current = true;
    setActionError(null);
    const roundK = key;
    const release = holdReads();
    addLocalAnswer({ room_code: code, round_key: roundK, player_id: myId, choice });
    void (async () => {
      let needRead = false;
      try {
        await getApi().submitAnswer(code, roundK, choice);
      } catch (e) {
        if (e instanceof ApiError && e.code === 'conflict') needRead = true; // 이미 제출 → 서버 기준으로 다시 읽기
        else {
          removeLocalAnswer(myId, roundK);
          setActionError(e instanceof Error ? e.message : String(e));
        }
      } finally {
        submitting.current = false;
        release();
        if (needRead) void refresh();
      }
    })();
  };

  /** 누르는 순간 소리 (네트워크나 손 뗌을 기다리지 않는다). 키보드 활성화는 onClick 에서 */
  const tapDown = () => { playSfx('tap', 'player'); };

  // 이미 받아 둔 참여자 목록으로 미리 알려준다 (최종 판단은 서버)
  const localTaken = isNameTaken(name, players, myId) ? DUPLICATE_NAME_MESSAGE : null;
  const hint = nameError ?? localTaken;

  let body: React.ReactNode;

  if (!me && knownMember && !loaded) {
    body = <p className="muted">불러오는 중...</p>;
  } else if (!me) {
    body = room.status === 'lobby' ? (
      <form onSubmit={join} className="stack">
        {kicked && (
          <div className="stack center" data-testid="kicked">
            <h1>방장이 내보냈어요</h1>
            <p className="muted">다시 들어오려면 이름을 적고 입장해 주세요.</p>
          </div>
        )}
        {!kicked && <h1>이름을 알려주세요</h1>}
        <input
          className="input big"
          placeholder="이름 (10자 이내)"
          value={name}
          maxLength={10}
          onChange={(e) => { setName(e.target.value); setNameError(null); }}
          data-testid="name-input"
          ref={nameRef}
          aria-invalid={!!hint}
          autoFocus
        />
        {hint && <p className="error" role="alert" data-testid="name-error">{hint}</p>}
        <button className="btn primary big" type="submit" disabled={busy || !!localTaken} data-testid="join-btn">입장하기</button>
      </form>
    ) : (
      <div className="stack">
        {kicked && <p className="error" data-testid="kicked">방장이 내보냈어요</p>}
        <h1>이미 시작된 방이에요</h1>
        <p className="muted">다음 판에 함께해요.</p>
      </div>
    );
  } else if (room.status === 'lobby') {
    body = (
      <div className="stack center" data-testid="player-lobby">
        <WaitCards />
        {playedBefore ? (
          <>
            <h1 data-testid="next-round-wait">다음 판을 기다리는 중</h1>
            <p className="lead">{me.name}님, 방장이 시작할 때까지 기다려 주세요.</p>
          </>
        ) : (
          <>
            <h1>{me.name}님, 입장했어요</h1>
            <p className="lead">방장이 시작할 때까지 기다려 주세요.</p>
          </>
        )}
        {players.length > 1 && <p className="muted">지금 {players.length}명</p>}
        <button
          className="btn big"
          onClick={() => void shareInvite(code).then((r) => {
            setInviteMsg(r === 'copied' ? '링크를 복사했어요. 단톡방에 붙여넣어 주세요!' : r === 'failed' ? '공유하지 못했어요' : null);
          })}
          data-testid="invite-btn"
        >
          친구 초대하기
        </button>
        {inviteMsg && <p className="muted" role="status" data-testid="invite-msg">{inviteMsg}</p>}
      </div>
    );
  } else if (room.status === 'intro') {
    body = (
      <div className="stack center">
        <WaitCards />
        {isTarget && <Cue trigger={`target-${room.target_index}`} vibrate="target" role="player" />}
        <p className="muted">이번 주인공은</p>
        <h1 className="huge pop-bounce" key={room.target_index}>{isTarget ? '바로 나!' : target?.name}</h1>
        <p className="lead">{isTarget ? '곧 질문이 나와요. 이 순간만은 솔직해지기!' : '잠시 후 질문이 나와요'}</p>
      </div>
    );
  } else if (room.status === 'choosing') {
    if (!question) {
      body = <p className="muted">질문을 불러오는 중...</p>;
    } else if (myAnswer) {
      body = (
        <div className="stack center" data-testid="submitted">
          <WaitCards />
          <h1>제출 완료!</h1>
          <p className="lead">공용 화면을 봐주세요</p>
          <p className="muted">내가 고른 것: {myAnswer.choice === 'A' ? question.a : question.b}</p>
        </div>
      );
    } else {
      body = (
        <div className="stack">
          <p className="lead center">{isTarget ? '이 순간만은 솔직해지기!' : `${target?.name}는 뭘 골랐을까?`}</p>
          <div className="choice-row">
            <button className="btn choice a" onPointerDown={tapDown} onClick={(e) => { if (e.detail === 0) playSfx('tap', 'player'); submit('A'); }} data-testid="choice-A">
              <span className="tag">A</span>{question.a}
            </button>
            <button className="btn choice b" onPointerDown={tapDown} onClick={(e) => { if (e.detail === 0) playSfx('tap', 'player'); submit('B'); }} data-testid="choice-B">
              <span className="tag">B</span>{question.b}
            </button>
          </div>
        </div>
      );
    }
  } else if (room.status === 'reveal' || room.status === 'talk') {
    const result = scoreRound(target?.id ?? '', players.map((p) => p.id), answers);
    const mine = answers.find((a) => a.player_id === myId);
    let verdict: React.ReactNode;
    // 공개 신호가 먼저 도착하고 전체 답은 곧 이어 읽힌다: 대상자 답이 들어오기 전엔 판정하지 않는다
    if (!revealSettled && answers.length <= 1) verdict = <h1 className="muted" data-testid="verdict-loading">결과 확인 중...</h1>;
    else if (isTarget) verdict = <h1>{result.correct.length}명이 맞혔어요</h1>;
    else if (!mine) verdict = <h1>이번엔 못 냈어요</h1>;
    else if (result.correct.includes(myId!)) verdict = <h1 className="ok" data-testid="verdict">맞았어요!</h1>;
    else verdict = <h1 className="bad" data-testid="verdict">틀렸어요</h1>;
    const cue = !isTarget && mine && (revealSettled || answers.length > 1) ? (result.correct.includes(myId!) ? 'correct' : 'wrong') : null;
    body = (
      <div className="stack center">
        {cue && <Cue trigger={`${key}-${cue}`} sfx={cue} vibrate={cue} role="player" />}
        {verdict}
        <p className="lead">내 점수 <strong data-testid="my-score">{me.score}</strong>점</p>
        <p className="muted">{room.status === 'talk' ? '이야기 타임! 공용 화면을 봐주세요' : '공용 화면을 봐주세요'}</p>
      </div>
    );
  } else {
    const mine = awards?.players.find((p) => p.playerId === me.id);
    body = (
      <div className="stack center ended">
        <h1>게임 끝!</h1>
        {awards && <EndFx celebrate={awards.winnerIds.includes(me.id)} role="player" />}
        <p className="lead">내 점수 <strong data-testid="my-score">{me.score}</strong>점{mine ? ` (${mine.rank}등)` : ''}</p>
        {mine && <MyAward me={mine} />}
        {awards && <WinnerCard awards={awards} />}
        {awards && <AwardRanking awards={awards} meId={me.id} />}
        {awards && <Highlights awards={awards} />}
        {awards && <ResultShare awards={awards} resultId={room.result_id} />}
        {awards && <SaveImageButton awards={awards} date={new Date()} />}
        <p className="muted" data-testid="wait-again">방장이 한 판 더를 누르면 자동으로 이어져요</p>
      </div>
    );
  }

  return (
    <main className="page player" data-testid="player-page">
      <header className="room-tag">
        <HomeButton
          label="나가기"
          confirm={!!me && room.status !== 'lobby' && room.status !== 'ended'}
          message="홈으로 가도 참여 기록은 그대로 남아요. 같은 링크로 다시 들어오면 이어서 할 수 있어요."
          testId="leave-btn"
          beforeLeave={me && room.status === 'lobby' ? () => getApi().removePlayer(code, me.id) : undefined}
        />
        <span>방 {code}{me ? ` · ${me.name}` : ''}</span>
        <SoundToggle role="player" />
      </header>
      {body}
      {(actionError || error) && <p className="error" role="alert">{actionError ?? error}</p>}
    </main>
  );
}
