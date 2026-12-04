import { useMemo } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { tNodes, tp, useLang, useT } from '../i18n';
import { AwardRanking, Highlights, WinnerCard } from '../EndedBoard';
import { Cue, EndFx } from '../fx';
import { computeAwards } from '../game/awards';
import { normalizeRoomCode, roundAnswers, roundKey, scoreRound } from '../game/logic';
import { getQuestion } from '../game/questions';
import { PlayerChips, Qr, QuestionCards, Scoreboard, TalkBox, WrongBoard } from '../RoundViews';
import { SoundToggle } from '../SoundToggle';
import { joinUrl } from '../share';
import { useKeepAwake } from '../keepAwake';
import { usePack, usePackContext, useQuestion, useRoomPacksReady } from '../usePacks';
import { useBoard } from '../useBoard';
import { useRevealFx } from '../useRevealFx';
import { WaitCards } from '../WaitCards';

/**
 * TV로 보기: 태블릿·TV·노트북에서 여는 읽기 전용 큰 화면 (#/tv/<코드>?k=<display_key>).
 * 방 멤버가 아니어도 되고 조작 버튼은 없다. 진행은 방장 폰에서 한다.
 * 화면 구성은 예전 방장 화면(큰 화면) 그대로: 로비 QR+참여자, 질문 + 제출 n/m, 서스펜스 공개 + 틀린 사람, 이야기 타임, 결과.
 */
export default function Tv() {
  useKeepAwake(); // 큰 화면은 로비부터 결과까지 계속 켜 둔다
  const t = useT();
  const lang = useLang();
  const code = normalizeRoomCode(useParams().code ?? '');
  const key = useSearchParams()[0].get('k') ?? '';
  usePackContext(code, key); // TV 는 display key 로 유료 팩 질문을 받는다 (get_pack)
  const { board, everLoaded, error, unsupported } = useBoard(code, key);
  const room = board?.room;
  const players = useMemo(() => board?.players ?? [], [board]);
  const rKey = room ? roundKey(room.target_index, room.q_index) : '';
  const targetId = room?.target_order[room.target_index] ?? '';
  const playerIds = players.map((p) => p.id);
  const answers = useMemo(() => roundAnswers(board?.answers ?? [], rKey), [board, rKey]);
  const result = scoreRound(targetId, playerIds, answers);
  const allCorrect = result.wrong.length === 0 && result.correct.length > 0;
  const fx = useRevealFx({ status: room?.status, roundKey: rKey, role: 'host', allCorrect, players });

  usePack(room?.pack_id);
  const question = useQuestion(room?.question_id);
  const packsReady = useRoomPacksReady(room, room?.status === 'ended');
  const awards = useMemo(
    () => (room && room.status === 'ended' && packsReady ? computeAwards(room, players, board?.answers ?? [], getQuestion) : null),
    [room, players, board, packsReady, lang],
  );

  if (board === undefined) return <main className="page host tv"><p className="muted">{t('tv.loading')}</p></main>;
  if (!board || !room) {
    if (everLoaded) {
      return (
        <main className="page host tv" data-testid="tv-closed">
          <h1>{t('tv.closed')}</h1>
          <Link className="btn big" to="/">{t('common.home')}</Link>
        </main>
      );
    }
    return (
      <main className="page host tv" data-testid="tv-error">
        <h1>{t('tv.errorTitle')}</h1>
        <p className="muted" role="alert">
          {unsupported
            ? error
            : t('tv.errorDesc')}
        </p>
        <Link className="btn big" to="/">{t('common.toStart')}</Link>
      </main>
    );
  }

  const nameOf = (id: string) => players.find((p) => p.id === id)?.name ?? t('common.leftPlayer');
  const target = players.find((p) => p.id === targetId);
  const submittedIds = new Set(board.submitted);
  const submittedN = players.filter((p) => submittedIds.has(p.id)).length;
  const waiting = players.filter((p) => !submittedIds.has(p.id));
  const everyone = players.length > 0 && waiting.length === 0;
  const inGame = room.status !== 'lobby' && room.status !== 'ended';

  let body: React.ReactNode;
  if (room.status === 'lobby') {
    body = (
      <div className="lobby">
        <div className="lobby-left">
          <Qr url={joinUrl(code)} />
          <div className="code-col">
            <p className="code" data-testid="room-code">{code}</p>
          </div>
          <p className="muted small join-url" data-testid="join-url">{joinUrl(code)}</p>
        </div>
        <div className="lobby-right">
          <h2>{tp('tv.playersTitle', players.length)}</h2>
          <PlayerChips players={players} offline={new Set()} hostId={room.host_id} emptyText={t('join.emptyChips')} />
          <p className="muted">{t('tv.hostWillStart')}</p>
        </div>
      </div>
    );
  } else if (room.status === 'intro') {
    body = (
      <div className="center-col">
        <WaitCards />
        <p className="muted">{t('tv.introLabel')}</p>
        <Cue trigger={`intro-${room.target_index}`} sfx="deal" role="host" />
        <h1 className="giant pop-bounce" key={room.target_index} data-testid="intro-target">{target?.name ?? '?'}!</h1>
      </div>
    );
  } else if (room.status === 'choosing') {
    body = (
      <div className="center-col">
        <Cue trigger={`deal-${rKey}`} sfx="deal" role="host" />
        <p className="muted">{t('tv.targetsPick', { name: target?.name ?? '' })}</p>
        {question && <QuestionCards question={question} suspense={fx.suspended} />}
        <p className="progress" data-testid="progress">{t('tv.submitted', { done: submittedN, total: players.length })}</p>
        {everyone ? (
          <p className="ok lead" data-testid="all-submitted">{t('tv.allSubmitted')}</p>
        ) : (
          <p className="muted lead" data-testid="waiting">{t('tv.waiting', { names: waiting.map((p) => p.name).join(', ') })}</p>
        )}
      </div>
    );
  } else if (room.status === 'reveal' || room.status === 'talk') {
    const talk = room.status === 'talk';
    body = (
      <div className={`center-col reveal-col${talk ? ' is-talk' : ''}${fx.suspended ? ' is-suspense' : ''}`}>
        <p className="muted">{t('tv.targetsChoice', { name: target?.name ?? '' })}</p>
        <div className="reveal-main">
          {question && <QuestionCards question={question} choice={result.targetChoice} suspense={fx.suspended} />}
          <WrongBoard result={result} nameOf={nameOf} />
        </div>
        {talk && question && <TalkBox targetName={target?.name} question={question} />}
        <Scoreboard players={players} from={fx.scoreBefore} animate={!fx.suspended} />
      </div>
    );
  } else {
    body = (
      <div className="center-col ended">
        <h1 className="ended-title">{t('tv.gameOver')}</h1>
        {awards && <EndFx celebrate={awards.winnerNames.length > 0} role="host" />}
        {awards && <WinnerCard awards={awards} />}
        {awards && <AwardRanking awards={awards} />}
        {awards && <Highlights awards={awards} />}
      </div>
    );
  }

  return (
    <main className="page host tv" data-testid="tv-page" onClickCapture={fx.skip}>
      <header className="host-head">
        <span className="code-chip">{tNodes('tv.roomCode', { code: <strong>{code}</strong> })}</span>
        <SoundToggle role="host" />
        {inGame && (
          <span className="head-progress" data-testid="head-progress">
            {t('tv.progress', { q: room.q_index + 1, perTarget: room.per_target, t: room.target_index + 1, targets: room.target_order.length })}
          </span>
        )}
      </header>
      {body}
    </main>
  );
}
