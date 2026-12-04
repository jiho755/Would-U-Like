import { memo, useEffect, useState } from 'react';
import { CountUp } from './fx';
import { tNodes, useT } from './i18n';
import type { RoundResult } from './game/logic';
import type { Choice, Question } from './game/types';

/** 접속 중 표시가 있는 참여자 칩에 쓰는 최소 정보 */
export interface ChipPlayer { id: string; name: string }

/** 참여 QR. QR 라이브러리는 필요할 때만 받는다 (홈/참여 화면 번들에 넣지 않는다) */
export function Qr({ url, testId = 'qr', alt }: { url: string; testId?: string; alt?: string }) {
  const t = useT();
  const [src, setSrc] = useState('');
  useEffect(() => {
    let alive = true;
    void import('qrcode')
      .then((m) => m.default.toDataURL(url, { margin: 1, width: 360 }))
      .then((d) => alive && setSrc(d))
      .catch(() => {});
    return () => { alive = false; };
  }, [url]);
  return src ? <img className="qr" src={src} alt={alt ?? t('round.qrAlt')} data-testid={testId} /> : <div className="qr" />;
}

/**
 * A/B 카드 두 장 (폰·TV 공통).
 * choice 를 주면 대상자가 고른 카드를 띄우고 나머지는 흐리게 (공개 후). suspense=true 면 흔들리며 뜸 들이는 중이라 아직 안 보여준다.
 */
export const QuestionCards = memo(function QuestionCards({
  question, choice, suspense = false,
}: { question: Pick<Question, 'a' | 'b'>; choice?: Choice | null; suspense?: boolean }) {
  const cls = (c: Choice) => (suspense || !choice ? '' : choice === c ? 'picked' : 'dim');
  return (
    <div className={`ab${suspense ? ' suspense' : ''}`}>
      <div className={`ab-item a ${cls('A')}`}><span className="tag">A</span>{question.a}</div>
      <div className={`ab-item b ${cls('B')}`}><span className="tag">B</span>{question.b}</div>
    </div>
  );
});

/** 공개 화면: 틀린 사람을 크게, 맞힌 사람/안 낸 사람은 작게 (폰·TV 공통) */
export const WrongBoard = memo(function WrongBoard({ result, nameOf }: { result: RoundResult; nameOf: (id: string) => string }) {
  const t = useT();
  return (
    <div className="wrong-board" data-testid="verdicts">
      {result.wrong.length > 0 ? (
        <>
          <h3 className="bad">{t('round.wrongTitle')}</h3>
          <p className="wrong-names" data-testid="wrong-list">{result.wrong.map(nameOf).join(', ')}</p>
        </>
      ) : (
        <p className="all-correct" data-testid="wrong-list">{t('round.allCorrect')}</p>
      )}
      <p className="side-list">
        <span className="ok">{t('round.correctLabel')}</span> <span data-testid="correct-list">{result.correct.map(nameOf).join(', ') || t('round.none')}</span>
        {result.missing.length > 0 && <> · <span className="muted">{t('round.missingLabel', { names: result.missing.map(nameOf).join(', ') })}</span></>}
      </p>
    </div>
  );
});

/** 이야기 타임: 대상자에게 꼬리 질문 */
export const TalkBox = memo(function TalkBox({ targetName, question }: { targetName?: string; question: Pick<Question, 'followTarget'> }) {
  useT(); // 언어가 바뀌면 다시 그린다
  return (
    <div className="talk" data-testid="talk">
      <h2>{tNodes('round.talkTitle', { name: <strong>{targetName}</strong> })}</h2>
      <p className="bigtext">{question.followTarget}</p>
    </div>
  );
});

export const Scoreboard = memo(function Scoreboard({ players, from, animate }: { players: { id: string; name: string; score: number }[]; from?: Record<string, number>; animate: boolean }) {
  return (
    <ul className="scoreboard" data-testid="scoreboard">
      {players.map((p) => (
        <li key={p.id} data-testid={`score-${p.name}`}>{p.name} <strong><CountUp from={from?.[p.id]} to={p.score} animate={animate} /></strong></li>
      ))}
    </ul>
  );
});

/**
 * 참여자 칩 목록 (대기실). offline 이면 "나감" 표시. onKick 을 주면 ✕ 내보내기 버튼 (방장 본인 칩에는 안 붙인다).
 */
export function PlayerChips({
  players, offline, hostId, myId, onKick, emptyText,
}: {
  players: ChipPlayer[];
  offline: ReadonlySet<string>;
  hostId?: string;
  myId?: string | null;
  onKick?: (p: ChipPlayer) => void;
  emptyText?: string;
}) {
  const t = useT();
  return (
    <ul className="names" data-testid="player-list">
      {players.map((p) => (
        <li key={p.id} className={offline.has(p.id) ? 'is-gone' : undefined} data-testid={`player-${p.name}`}>
          {p.name}
          {p.id === hostId && <span className="host-mark" data-testid={`host-mark-${p.name}`}>{t('common.host')}</span>}
          {p.id === myId && p.id !== hostId && <span className="me-mark">{t('common.you')}</span>}
          {offline.has(p.id) && <span className="gone" data-testid={`gone-${p.name}`}>{t('common.gone')}</span>}
          {onKick && p.id !== hostId && p.id !== myId && (
            <button
              type="button" className="kick-btn" aria-label={t('round.kickAria', { name: p.name })} title={t('round.kickTitle')}
              onClick={() => onKick(p)} data-testid={`kick-${p.name}`}
            >✕</button>
          )}
        </li>
      ))}
      {players.length === 0 && emptyText && <li className="muted">{emptyText}</li>}
    </ul>
  );
}
