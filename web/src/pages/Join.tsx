import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { ApiError, getApi } from '../api';
import { cleanName, isNameTaken, normalizeRoomCode, roundKey, scoreRound } from '../game/logic';
import { computeAwards } from '../game/awards';
import { AwardRanking, Highlights, MyAward, ResultShare, SaveImageButton, WinnerCard } from '../EndedBoard';
import { PACK_IDS, getQuestion, levelLabel, packLabel } from '../game/questions';
import { tNodes, tp, useLang, useT } from '../i18n';
import { usePack, useQuestion, useRoomPacksReady } from '../usePacks';
import type { Choice } from '../game/types';
import { useRoomData } from '../useRoomData';
import { useHostAway, useOfflinePlayers } from '../usePresence';
import { ConfirmModal, HomeButton, LAST_HOST_KEY, forgetRoom } from '../ConfirmHome';
import { copyInvite, joinUrl, shareInvite } from '../share';
import { Cue, EndFx } from '../fx';
import { playSfx } from '../sfx';
import { SoundToggle } from '../SoundToggle';
import { WaitCards } from '../WaitCards';
import { PlayerChips, Qr, QuestionCards, Scoreboard, TalkBox, WrongBoard } from '../RoundViews';
import { HostBar } from '../HostBar';
import { useHostControls, useHostHeartbeat } from '../useHostControls';
import { useRevealFx } from '../useRevealFx';
import { useResultCreation } from '../useResultCreation';

/**
 * 폰 화면: 모두가 같은 화면으로 플레이한다 (큰 화면은 선택 사항).
 * 방을 만든 사람(room.host_id === 내 id)의 폰에는 아래에 "진행" 바(HostBar)가 더 붙는다.
 */
export default function Join() {
  const t = useT();
  const lang = useLang();
  const code = normalizeRoomCode(useParams().code ?? '');
  const data = useRoomData(code);
  const { room, players, answers, submitted, allAnswers, myId, error, loaded, refresh, refreshing, reload, epoch, refreshSoon, addLocalAnswer, removeLocalAnswer, addLocalPlayer, holdReads, applyRoom } = data;
  // 홈에서 코드로 들어올 때 이미 이 방의 참여자임을 알았다면, 읽기가 끝나기 전에 이름 입력을 보여주지 않는다
  const knownMember = (useLocation().state as { member?: boolean } | null)?.member === true;
  const [name, setName] = useState('');
  const [inviteMsg, setInviteMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const [kickTarget, setKickTarget] = useState<{ id: string; name: string } | null>(null);
  const [kicked, setKicked] = useState(false);
  const wasMember = useRef(false);
  const seenRoom = useRef(false); // 방을 한 번이라도 본 뒤 사라지면 "방장이 닫음"
  if (room) seenRoom.current = true;
  // 게임이 한 번이라도 진행된 뒤 다시 대기실이 되면 "다음 판을 기다리는 중"
  const [playedBefore, setPlayedBefore] = useState(false);

  const isMember = !!myId && players.some((p) => p.id === myId);
  const isHost = !!room && !!myId && room.host_id === myId;
  const status = room?.status;
  const key = room ? roundKey(room.target_index, room.q_index) : '';
  const targetId = room?.target_order[room.target_index] ?? '';
  const playerIds = players.map((p) => p.id);

  // 접속 상태: 모든 멤버가 서로의 접속을 본다 (방장이 비웠는지, 나간 사람을 기다리지 않기 위해). 방장 id 도 같이 본다
  const watchIds = useMemo(() => [...new Set([...playerIds, ...(room ? [room.host_id] : [])])], [playerIds.join(','), room?.host_id]); // eslint-disable-line react-hooks/exhaustive-deps
  const { offline, synced } = useOfflinePlayers(code, watchIds, room != null, epoch);
  const hostAway = useHostAway(room, offline, synced);
  // 입장한 사람(과 방장)은 접속 중임을 알린다
  useEffect(() => {
    if (!isMember && !isHost) return;
    return getApi().trackPresence(code);
  }, [code, isMember, isHost]);
  useHostHeartbeat(code, isHost);
  useEffect(() => {
    if (isHost) localStorage.setItem(LAST_HOST_KEY, code);
  }, [isHost, code]);
  // 있던 내 참여 기록이 사라지면 방장이 내보낸 것 (나가기는 홈으로 이동하므로 여기 오지 않음)
  useEffect(() => {
    if (isMember) { wasMember.current = true; setKicked(false); }
    else if (wasMember.current) { wasMember.current = false; setKicked(true); }
  }, [isMember]);

  // 방의 팩을 알면 미리 읽어 둔다 (질문이 나올 때 바로 보이게). 질문 하나만 쓰므로 팩 하나만 받는다
  usePack(room?.pack_id);
  const question = useQuestion(room?.question_id);
  const packsReady = useRoomPacksReady(room, status === 'ended');
  const awards = useMemo(
    () => (room && room.status === 'ended' && packsReady ? computeAwards(room, players, allAnswers, getQuestion) : null),
    [room, players, allAnswers, packsReady, lang],
  );
  useEffect(() => {
    if (isMember && status && status !== 'lobby') setPlayedBefore(true);
  }, [isMember, status]);
  useResultCreation(code, isHost ? room : null, applyRoom);

  const target = players.find((p) => p.id === targetId);
  const me = players.find((p) => p.id === myId);
  const isTarget = !!me && target?.id === me.id;
  const result = scoreRound(targetId, playerIds, answers);
  const allCorrect = result.wrong.length === 0 && result.correct.length > 0;

  // 공개 서스펜스: 방장 폰·TV 는 드럼롤+공개음+색종이, 다른 폰은 짧은 흔들림만
  const sfxRole = isHost ? 'host' : 'player';
  const fx = useRevealFx({ status, roundKey: key, role: sfxRole, allCorrect, players });
  const controls = useHostControls({
    code, room, players, submitted, offline, synced, data, onRevealStart: fx.start, onRevealUndo: fx.cancel,
  });
  const { actionError, setActionError } = controls;

  // 공개 단계에 들어온 뒤 2초가 지나면 (답이 적어도) 있는 그대로 보여준다
  const [revealSettled, setRevealSettled] = useState(false);
  const revealed = status === 'reveal' || status === 'talk';
  useEffect(() => {
    setRevealSettled(false);
    if (!revealed) return;
    const t = setTimeout(() => setRevealSettled(true), 2000);
    return () => clearTimeout(t);
  }, [revealed, room?.target_index, room?.q_index]);

  const roomClosed = room === null && seenRoom.current;
  useEffect(() => {
    if (roomClosed && !controls.closingByMe.current) forgetRoom(code);
  }, [roomClosed, code]); // eslint-disable-line react-hooks/exhaustive-deps

  const submitting = useRef(false); // 제출 연타 방지 (서버 응답이 올 때까지)

  if (room === undefined) {
    return <main className="page player"><p className="muted">{error ?? t('common.loading')}</p></main>;
  }
  if (room === null && seenRoom.current && !controls.closingByMe.current) {
    return (
      <main className="page player" data-testid="room-closed">
        <h1>{t('join.closedTitle')}</h1>
        <p className="muted">{t('join.closedDesc')}</p>
        <Link className="btn big" to="/" data-testid="closed-home">{t('common.goHome')}</Link>
      </main>
    );
  }
  if (room === null) {
    return (
      <main className="page player">
        <h1>{t('join.notFoundTitle')}</h1>
        <p className="muted">{t('join.notFoundDesc', { code })}</p>
        <Link className="btn big" to="/">{t('common.toStart')}</Link>
      </main>
    );
  }

  const myAnswer = answers.find((a) => a.player_id === myId && a.round_key === key);
  const nameOf = (id: string) => players.find((p) => p.id === id)?.name ?? t('common.leftPlayer');
  const targetGone = !!target && offline.has(target.id);

  const join = (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!cleanName(name)) { setActionError(t('join.nameInvalid')); return; }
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
        // 방장 폰이면 방금 누른 "질문 보기"가 서버에 닿은 뒤에 보낸다 (아니면 아직 choosing 이 아니라고 거절된다). 화면은 이미 낙관적으로 바뀌었다.
        await controls.flush();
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
  const localTaken = isNameTaken(name, players, myId) ? t('join.nameTaken') : null;
  const hint = nameError ?? localTaken;

  const flashCopied = () => { setCopied(true); setTimeout(() => setCopied(false), 2000); };
  const invite = () =>
    void shareInvite(code).then((r) => {
      if (r === 'copied') { setInviteMsg(t('join.inviteCopied')); flashCopied(); }
      else setInviteMsg(r === 'failed' ? t('join.inviteFailed') : null);
    });
  const copyLink = async () => {
    if (await copyInvite(code)) { setInviteMsg(null); flashCopied(); } else setInviteMsg(t('join.copyFailed'));
  };

  let body: React.ReactNode;

  if (!me && knownMember && !loaded) {
    body = <p className="muted">{t('common.loading')}</p>;
  } else if (!me) {
    body = room.status === 'lobby' ? (
      <form onSubmit={join} className="stack">
        {kicked && (
          <div className="stack center" data-testid="kicked">
            <h1>{t('join.kickedTitle')}</h1>
            <p className="muted">{t('join.kickedDesc')}</p>
          </div>
        )}
        {!kicked && <h1>{t('join.askName')}</h1>}
        {!kicked && isHost && <p className="muted" data-testid="host-name-hint">{t('join.hostNameHint')}</p>}
        <input
          className="input big"
          placeholder={t('join.namePlaceholder')}
          value={name}
          maxLength={10}
          onChange={(e) => { setName(e.target.value); setNameError(null); }}
          data-testid="name-input"
          ref={nameRef}
          aria-invalid={!!hint}
          autoFocus
        />
        {hint && <p className="error" role="alert" data-testid="name-error">{hint}</p>}
        <button className="btn primary big" type="submit" disabled={busy || !!localTaken} data-testid="join-btn">{t('join.enter')}</button>
      </form>
    ) : (
      <div className="stack">
        {kicked && <p className="error" data-testid="kicked">{t('join.kickedTitle')}</p>}
        <h1>{t('join.startedTitle')}</h1>
        <p className="muted">{t('join.startedDesc')}</p>
      </div>
    );
  } else if (room.status === 'lobby') {
    const url = joinUrl(code);
    body = (
      <div className={`stack center${isHost ? ' host-lobby' : ''}`} data-testid="player-lobby">
        {isHost ? (
          <section className="invite-panel">
            <Qr url={url} />
            <p className="code" data-testid="room-code">{code}</p>
            <div className="share-row">
              <button className="btn primary" onClick={invite} data-testid="share-link">{t('join.shareLink')}</button>
              <button className="btn" onClick={() => void copyLink()} data-testid="copy-link">{t('join.copyLink')}</button>
            </div>
            {copied && <p className="ok" role="status" data-testid="copied-msg">{t('join.copied')}</p>}
            {inviteMsg && !copied && <p className="error" role="alert">{inviteMsg}</p>}
            <p className="muted small join-url" data-testid="join-url">{url}</p>
          </section>
        ) : <WaitCards />}
        {playedBefore && !isHost ? (
          <>
            <h1 data-testid="next-round-wait">{t('join.nextWaitTitle')}</h1>
            <p className="lead">{t('join.nextWaitDesc', { name: me.name })}</p>
          </>
        ) : (
          <>
            <h1>{t('join.enteredTitle', { name: me.name })}</h1>
            <p className="lead">{isHost ? t('join.hostLobbyDesc') : t('join.playerLobbyDesc')}</p>
          </>
        )}
        <h2 className="chips-title">{tp('join.playersTitle', players.length)}</h2>
        <PlayerChips
          players={players} offline={offline} hostId={room.host_id} myId={myId}
          onKick={isHost ? (p) => setKickTarget(p) : undefined}
          emptyText={t('join.emptyChips')}
        />
        {isHost ? (
          <div className="settings">
            <label>
              {t('join.settingPack')}
              <select value={room.pack_id} onChange={(e) => void controls.update({ pack_id: e.target.value })} data-testid="pack-select">
                {PACK_IDS.map((id) => <option key={id} value={id}>{packLabel(id)}</option>)}
              </select>
            </label>
            <label>
              {t('join.settingLevel')}
              <select value={room.level} onChange={(e) => void controls.update({ level: Number(e.target.value) })} data-testid="level-select">
                {[1, 2, 3].map((l) => <option key={l} value={l}>{levelLabel(l)}</option>)}
              </select>
            </label>
            <label>
              {t('join.settingPerTarget')}
              <select value={room.per_target} onChange={(e) => void controls.update({ per_target: Number(e.target.value) })} data-testid="per-target-select">
                {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{tp('join.perTargetOption', n)}</option>)}
              </select>
            </label>
          </div>
        ) : (
          <>
            <button className="btn big" onClick={invite} data-testid="invite-btn">{t('join.inviteFriends')}</button>
            {inviteMsg && <p className="muted" role="status" data-testid="invite-msg">{inviteMsg}</p>}
          </>
        )}
      </div>
    );
  } else if (room.status === 'intro') {
    body = (
      <div className="stack center">
        <WaitCards />
        {isTarget && <Cue trigger={`target-${room.target_index}`} vibrate="target" role="player" />}
        <Cue trigger={`intro-${room.target_index}`} sfx="deal" role={sfxRole} />
        <p className="muted">{t('join.introLabel')}</p>
        <h1 className="huge pop-bounce" key={room.target_index} data-testid="intro-heading">{isTarget ? t('join.introMe') : target?.name}</h1>
        <p className="lead">{isTarget ? t('join.introMeDesc') : t('join.introOtherDesc')}</p>
      </div>
    );
  } else if (room.status === 'choosing') {
    const submittedCount = <p className="muted" data-testid="submit-count">{t('join.submitCount', { done: controls.sub.submittedRequired, total: controls.sub.required.size })}</p>;
    if (!question) {
      body = <p className="muted">{t('join.loadingQuestion')}</p>;
    } else if (myAnswer) {
      body = (
        <div className="stack center" data-testid="submitted">
          <WaitCards />
          <h1>{t('join.submittedTitle')}</h1>
          <p className="lead">{isHost ? t('join.submittedHostDesc') : t('join.submittedWaitDesc')}</p>
          {!isHost && submittedCount}
          <p className="muted">{t('join.myChoice', { text: myAnswer.choice === 'A' ? question.a : question.b })}</p>
        </div>
      );
    } else {
      body = (
        <div className="stack">
          <Cue trigger={`deal-${key}`} sfx="deal" role={sfxRole} />
          <p className="lead center">{isTarget ? t('join.targetHonest') : t('join.targetGuess', { name: target?.name ?? '' })}</p>
          <div className="choice-row">
            <button className="btn choice a" onPointerDown={tapDown} onClick={(e) => { if (e.detail === 0) playSfx('tap', 'player'); submit('A'); }} data-testid="choice-A">
              <span className="tag">A</span>{question.a}
            </button>
            <button className="btn choice b" onPointerDown={tapDown} onClick={(e) => { if (e.detail === 0) playSfx('tap', 'player'); submit('B'); }} data-testid="choice-B">
              <span className="tag">B</span>{question.b}
            </button>
          </div>
          {!isHost && submittedCount}
        </div>
      );
    }
  } else if (room.status === 'reveal' || room.status === 'talk') {
    const talk = room.status === 'talk';
    const mine = answers.find((a) => a.player_id === myId);
    // 공개 신호가 먼저 도착하고 전체 답은 곧 이어 읽힌다: 대상자 답이 들어오기 전엔 판정하지 않는다
    const loading = !revealSettled && answers.length <= 1;
    let verdict: React.ReactNode;
    if (fx.suspended) verdict = <h1 className="muted" data-testid="verdict-suspense">{t('join.suspense')}</h1>;
    else if (loading) verdict = <h1 className="muted" data-testid="verdict-loading">{t('join.verdictLoading')}</h1>;
    else if (isTarget) verdict = <h1>{tp('join.targetResult', result.correct.length)}</h1>;
    else if (!mine) verdict = <h1>{t('join.missed')}</h1>;
    else if (result.correct.includes(myId!)) verdict = <h1 className="ok" data-testid="verdict">{t('join.right')}</h1>;
    else verdict = <h1 className="bad" data-testid="verdict">{t('join.wrong')}</h1>;
    const cue = !fx.suspended && !isTarget && mine && !loading ? (result.correct.includes(myId!) ? 'correct' : 'wrong') : null;
    body = (
      <div className={`stack center reveal-col phone-reveal${talk ? ' is-talk' : ''}${fx.suspended ? ' is-suspense' : ''}`}>
        {cue && <Cue trigger={`${key}-${cue}`} sfx={cue} vibrate={cue} role="player" />}
        {verdict}
        <p className="lead phone-score">{tNodes('join.myScore', { score: <strong data-testid="my-score">{me.score}</strong> })}</p>
        <p className="muted">{t('join.targetsChoice', { name: target?.name ?? '' })}</p>
        {question && <QuestionCards question={question} choice={result.targetChoice} suspense={fx.suspended} />}
        {loading && !fx.suspended ? null : <WrongBoard result={result} nameOf={nameOf} />}
        {talk && question && <TalkBox targetName={target?.name} question={question} />}
        <Scoreboard players={players} from={fx.scoreBefore} animate={!fx.suspended} />
      </div>
    );
  } else {
    const mineAward = awards?.players.find((p) => p.playerId === me.id);
    body = (
      <div className="stack center ended">
        <h1>{t('join.endedTitle')}</h1>
        {awards && <EndFx celebrate={awards.winnerIds.includes(me.id)} role="player" />}
        <p className="lead">{mineAward
          ? tNodes('join.myScoreRanked', { score: <strong data-testid="my-score">{me.score}</strong> }, { rank: mineAward.rank })
          : tNodes('join.myScore', { score: <strong data-testid="my-score">{me.score}</strong> })}</p>
        {mineAward && <MyAward me={mineAward} />}
        {awards && <WinnerCard awards={awards} />}
        {awards && <AwardRanking awards={awards} meId={me.id} />}
        {awards && <Highlights awards={awards} />}
        {awards && <ResultShare awards={awards} resultId={room.result_id} />}
        {awards && <SaveImageButton awards={awards} date={new Date()} />}
        {!isHost && <p className="muted" data-testid="wait-again">{t('join.waitAgain')}</p>}
      </div>
    );
  }

  const inGame = room.status !== 'lobby' && room.status !== 'ended';
  return (
    <main className={`page player${isHost && me ? ' has-bar' : ''}`} data-testid="player-page" onClickCapture={fx.skip}>
      <header className="room-tag">
        <HomeButton
          label={isHost ? t('common.home') : t('confirm.leaveLabel')}
          confirm={!!me && inGame}
          message={isHost ? t('confirm.hostHome') : t('confirm.playerHome')}
          testId={isHost ? 'home-btn' : 'leave-btn'}
          beforeLeave={!isHost && me && room.status === 'lobby' ? () => getApi().removePlayer(code, me.id) : undefined}
        />
        <button type="button" className="home-btn" disabled={refreshing} onClick={() => void reload()} data-testid="refresh-btn">
          {refreshing ? t('join.refreshing') : t('join.refresh')}
        </button>
        <span className="room-id">{t('join.roomTag', { code })}{me ? ` · ${me.name}` : ''}</span>
        <SoundToggle role="player" />
      </header>
      {inGame && (
        <p className="head-progress" data-testid="head-progress">
          {t('join.progress', { q: room.q_index + 1, perTarget: room.per_target, t: room.target_index + 1, targets: room.target_order.length })}
        </p>
      )}
      {hostAway && !isHost && !!me && (
        <div className="target-gone" data-testid="host-away">
          <span>{t('join.hostAway')}</span>
          <button className="btn" disabled={controls.busy} onClick={() => void controls.takeOver()} data-testid="take-over">{t('join.takeOver')}</button>
        </div>
      )}
      {body}
      {(actionError || error) && <p className="error" role="alert">{actionError ?? error}</p>}
      {isHost && me && (
        <HostBar code={code} room={room} players={players} offline={offline} controls={controls} targetGone={targetGone} target={target} />
      )}
      {kickTarget && (
        <ConfirmModal
          message={t('confirm.kick', { name: kickTarget.name })}
          confirmLabel={t('confirm.kickLabel')}
          danger
          onConfirm={() => {
            const k = kickTarget;
            setKickTarget(null);
            void controls.kick(k.id);
          }}
          onCancel={() => setKickTarget(null)}
          testIds={{ modal: 'kick-modal', confirm: 'kick-confirm', cancel: 'kick-cancel' }}
        />
      )}
    </main>
  );
}
