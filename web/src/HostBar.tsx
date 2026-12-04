import { useState } from 'react';
import { RECOMMENDED_PLAYERS, REVEAL_WAIT_SEC, canStart, nextPosition } from './game/logic';
import type { Player, Room } from './game/types';
import { ConfirmModal } from './ConfirmHome';
import { tNodes, useT } from './i18n';
import { Qr } from './RoundViews';
import { copyText, shareTv, tvUrl } from './share';
import type { HostControls } from './useHostControls';

/**
 * 방장 폰 아래쪽 "진행" 바. 금테 패널이라 A/B 답 버튼과 헷갈리지 않는다.
 * 상태마다 지금 필요한 버튼 하나(둘)만 보여주고, 자주 쓰지 않는 TV/진행 넘기기/방 닫기는 위쪽 작은 알약으로 둔다.
 * 게임 중에는 화면 아래에 붙어(sticky) 있고, 내용이 긴 대기실·결과 화면에서는 그냥 맨 아래에 놓여 내용을 가리지 않는다.
 */
export function HostBar({
  code, room, players, offline, controls, targetGone, target,
}: {
  code: string;
  room: Room;
  players: Player[];
  offline: ReadonlySet<string>;
  controls: HostControls;
  targetGone: boolean;
  target?: Player;
}) {
  const t = useT();
  const { sub, busy } = controls;
  const [tvOpen, setTvOpen] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [closeOpen, setCloseOpen] = useState(false);
  const others = players.filter((p) => p.id !== room.host_id);
  const { status } = room;
  const nextStatus = nextPosition({ targetIndex: room.target_index, qIndex: room.q_index, perTarget: room.per_target, targetCount: room.target_order.length }).status;
  const nextLabel = nextStatus === 'choosing' ? t('bar.nextQuestion') : nextStatus === 'intro' ? t('bar.nextTarget') : t('bar.seeResult');
  const waitingNames = players.filter((p) => sub.notSubmitted.includes(p.id)).map((p) => p.name);
  const goneNames = players.filter((p) => sub.goneNotSubmitted.includes(p.id));
  const canForce = !sub.everyone && controls.elapsed >= REVEAL_WAIT_SEC && sub.targetDone;

  let body: React.ReactNode;
  if (status === 'lobby') {
    body = (
      <>
        <button className="btn primary bar-main" disabled={!canStart(players.length)} onClick={() => void controls.startGame()} data-testid="start-game">
          {t('bar.start')}
        </button>
        {players.length < RECOMMENDED_PLAYERS && (
          <p className="muted bar-hint">{canStart(players.length) ? t('bar.hintMore') : t('bar.hintNeedMore')}</p>
        )}
      </>
    );
  } else if (status === 'intro') {
    body = (
      <>
        {targetGone && <TargetGone name={target?.name} onSkip={() => void controls.skipTarget()} />}
        <button className="btn primary bar-main" onClick={() => void controls.showQuestion()} data-testid="show-question">{t('bar.showQuestion')}</button>
      </>
    );
  } else if (status === 'choosing') {
    body = (
      <>
        {targetGone && <TargetGone name={target?.name} onSkip={() => void controls.skipTarget()} />}
        <p className="bar-progress">
          <strong data-testid="progress">{t('join.submitCount', { done: sub.submittedRequired, total: sub.required.size })}</strong>
          {sub.everyone
            ? <span className="ok" data-testid="all-submitted">{t('bar.allSubmitted')}</span>
            : <span className="muted" data-testid="waiting">{t('bar.waiting', { names: waitingNames.join(', ') })}</span>}
        </p>
        {goneNames.length > 0 && (
          <p className="muted bar-hint" data-testid="gone-list">
            {t('bar.notWaiting')} {goneNames.map((p) => <span key={p.id}>{p.name}<span className="gone">{t('common.gone')}</span> </span>)}
          </p>
        )}
        {sub.everyone && (
          <button className="btn primary bar-main" onClick={() => void controls.reveal()} data-testid="reveal">{t('bar.reveal')}</button>
        )}
        {canForce && (
          <button className="btn bar-main" onClick={() => void controls.reveal()} data-testid="reveal-partial">{t('bar.revealPartial')}</button>
        )}
        {!sub.everyone && !canForce && (
          <p className="muted bar-hint">
            {sub.targetDone ? t('bar.partialIn', { sec: Math.max(REVEAL_WAIT_SEC - controls.elapsed, 0) }) : t('bar.needTarget')}
          </p>
        )}
      </>
    );
  } else if (status === 'reveal') {
    body = (
      <>
        {targetGone && <TargetGone name={target?.name} onSkip={() => void controls.skipTarget()} />}
        <button className="btn primary bar-main" onClick={() => void controls.toTalk()} data-testid="to-talk">{t('bar.toTalk')}</button>
      </>
    );
  } else if (status === 'talk') {
    body = (
      <>
        {targetGone && <TargetGone name={target?.name} onSkip={() => void controls.skipTarget()} />}
        <button className="btn primary bar-main" onClick={() => void controls.next()} data-testid="next">{nextLabel}</button>
      </>
    );
  } else {
    body = (
      <button className="btn primary bar-main" onClick={() => void controls.playAgain()} data-testid="play-again">{t('bar.playAgain')}</button>
    );
  }

  return (
    <section className={`host-bar${status === 'lobby' || status === 'ended' ? ' is-flow' : ''}`} data-testid="host-bar" aria-label={t('bar.label')}>
      <div className="host-bar-head">
        <span className="host-bar-label">{t('bar.label')}</span>
        <div className="host-bar-tools">
          <button type="button" className="pill-btn" onClick={() => setTvOpen(true)} data-testid="tv-btn">{t('bar.tv')}</button>
          {others.length > 0 && (
            <button type="button" className="pill-btn" disabled={busy} onClick={() => setTransferOpen(true)} data-testid="transfer-btn">{t('bar.transfer')}</button>
          )}
          <button type="button" className="pill-btn" disabled={busy} onClick={() => setCloseOpen(true)} data-testid="close-room-btn">{t('bar.closeRoom')}</button>
        </div>
      </div>
      <div className="host-bar-body">{body}</div>

      {tvOpen && <TvSheet code={code} displayKey={room.display_key} onClose={() => setTvOpen(false)} />}
      {transferOpen && (
        <div className="modal-backdrop" onClick={() => setTransferOpen(false)}>
          <div className="modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()} data-testid="transfer-modal">
            <p className="modal-msg">{t('bar.transferMsg')}</p>
            <div className="transfer-list">
              {others.map((p) => (
                <button
                  key={p.id} type="button" className="btn" disabled={busy} data-testid={`transfer-${p.name}`}
                  onClick={() => void controls.transfer(p.id).then((ok) => { if (ok) setTransferOpen(false); })}
                >
                  {offline.has(p.id) ? t('bar.transferGone', { name: p.name }) : p.name}
                </button>
              ))}
            </div>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setTransferOpen(false)} data-testid="transfer-cancel">{t('common.cancel')}</button>
            </div>
          </div>
        </div>
      )}
      {closeOpen && (
        <ConfirmModal
          message={t('confirm.closeRoom')}
          confirmLabel={t('bar.closeLabel')}
          danger
          onConfirm={() => { setCloseOpen(false); void controls.closeRoom(); }}
          onCancel={() => setCloseOpen(false)}
          testIds={{ modal: 'close-modal', confirm: 'close-confirm', cancel: 'close-cancel' }}
        />
      )}
    </section>
  );
}

function TargetGone({ name, onSkip }: { name?: string; onSkip: () => void }) {
  const t = useT();
  return (
    <div className="target-gone" data-testid="target-gone">
      <span>{tNodes('bar.targetGone', { name: <strong>{name}</strong> })}</span>
      <button className="btn" onClick={onSkip} data-testid="skip-target">{t('bar.skipTarget')}</button>
    </div>
  );
}

/** "TV로 보기": 태블릿·TV·노트북 브라우저에서 열 주소를 QR/복사/공유로 */
function TvSheet({ code, displayKey, onClose }: { code: string; displayKey?: string; onClose: () => void }) {
  const t = useT();
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const url = displayKey ? tvUrl(code, displayKey) : null;
  const onCopy = async () => {
    if (!url) return;
    setMsg(await copyText(url) ? { text: t('bar.tvCopied') } : { text: t('bar.tvCopyFailed'), error: true });
  };
  const onShare = async () => {
    if (!displayKey) return;
    const r = await shareTv(code, displayKey);
    if (r === 'copied') setMsg({ text: t('bar.tvCopied') });
    else if (r === 'failed') setMsg({ text: t('bar.tvShareFailed'), error: true });
    else setMsg(null);
  };
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal tv-sheet" role="dialog" aria-modal="true" aria-label={t('bar.tvTitle')} onClick={(e) => e.stopPropagation()} data-testid="tv-sheet">
        <h2>{t('bar.tvTitle')}</h2>
        {url ? (
          <>
            <p className="modal-msg muted">{t('bar.tvDesc')}</p>
            <Qr url={url} testId="tv-qr" alt={t('bar.tvQrAlt')} />
            <p className="muted small tv-url" data-testid="tv-url">{url}</p>
            <div className="share-row">
              <button type="button" className="btn primary" onClick={() => void onShare()} data-testid="tv-share">{t('bar.tvShare')}</button>
              <button type="button" className="btn" onClick={() => void onCopy()} data-testid="tv-copy">{t('bar.tvCopy')}</button>
            </div>
            {msg && <p className={msg.error ? 'error' : 'ok'} role="status" data-testid="tv-msg">{msg.text}</p>}
          </>
        ) : (
          <p className="modal-msg" data-testid="tv-unsupported">{t('bar.tvUnsupported')}</p>
        )}
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose} data-testid="tv-close">{t('common.close')}</button>
        </div>
      </div>
    </div>
  );
}
