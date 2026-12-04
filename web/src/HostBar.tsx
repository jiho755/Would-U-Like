import { useState } from 'react';
import { RECOMMENDED_PLAYERS, REVEAL_WAIT_SEC, canStart, nextPosition } from './game/logic';
import type { Player, Room } from './game/types';
import { ConfirmModal, CLOSE_MESSAGE } from './ConfirmHome';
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
  const { sub, busy } = controls;
  const [tvOpen, setTvOpen] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [closeOpen, setCloseOpen] = useState(false);
  const others = players.filter((p) => p.id !== room.host_id);
  const { status } = room;
  const nextStatus = nextPosition({ targetIndex: room.target_index, qIndex: room.q_index, perTarget: room.per_target, targetCount: room.target_order.length }).status;
  const nextLabel = nextStatus === 'choosing' ? '다음 질문' : nextStatus === 'intro' ? '다음 주인공' : '결과 보기';
  const waitingNames = players.filter((p) => sub.notSubmitted.includes(p.id)).map((p) => p.name);
  const goneNames = players.filter((p) => sub.goneNotSubmitted.includes(p.id));
  const canForce = !sub.everyone && controls.elapsed >= REVEAL_WAIT_SEC && sub.targetDone;

  let body: React.ReactNode;
  if (status === 'lobby') {
    body = (
      <>
        <button className="btn primary bar-main" disabled={!canStart(players.length)} onClick={() => void controls.startGame()} data-testid="start-game">
          시작하기
        </button>
        {players.length < RECOMMENDED_PLAYERS && (
          <p className="muted bar-hint">{canStart(players.length) ? '3명 이상이면 더 재밌어요' : '2명 이상 모이면 시작할 수 있어요'}</p>
        )}
      </>
    );
  } else if (status === 'intro') {
    body = (
      <>
        {targetGone && <TargetGone name={target?.name} onSkip={() => void controls.skipTarget()} />}
        <button className="btn primary bar-main" onClick={() => void controls.showQuestion()} data-testid="show-question">질문 보기</button>
      </>
    );
  } else if (status === 'choosing') {
    body = (
      <>
        {targetGone && <TargetGone name={target?.name} onSkip={() => void controls.skipTarget()} />}
        <p className="bar-progress">
          <strong data-testid="progress">제출 {sub.submittedRequired}/{sub.required.size}</strong>
          {sub.everyone
            ? <span className="ok" data-testid="all-submitted">모두 제출!</span>
            : <span className="muted" data-testid="waiting">기다리는 중: {waitingNames.join(', ')}</span>}
        </p>
        {goneNames.length > 0 && (
          <p className="muted bar-hint" data-testid="gone-list">
            안 기다려요: {goneNames.map((p) => <span key={p.id}>{p.name}<span className="gone">나감</span> </span>)}
          </p>
        )}
        {sub.everyone && (
          <button className="btn primary bar-main" onClick={() => void controls.reveal()} data-testid="reveal">공개하기</button>
        )}
        {canForce && (
          <button className="btn bar-main" onClick={() => void controls.reveal()} data-testid="reveal-partial">안 낸 사람 빼고 공개</button>
        )}
        {!sub.everyone && !canForce && (
          <p className="muted bar-hint">
            {sub.targetDone ? `${Math.max(REVEAL_WAIT_SEC - controls.elapsed, 0)}초 뒤 안 낸 사람 빼고 공개할 수 있어요` : '주인공이 제출해야 공개할 수 있어요'}
          </p>
        )}
      </>
    );
  } else if (status === 'reveal') {
    body = (
      <>
        {targetGone && <TargetGone name={target?.name} onSkip={() => void controls.skipTarget()} />}
        <button className="btn primary bar-main" onClick={() => void controls.toTalk()} data-testid="to-talk">이야기 타임</button>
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
      <button className="btn primary bar-main" onClick={() => void controls.playAgain()} data-testid="play-again">같은 멤버로 한 판 더</button>
    );
  }

  return (
    <section className={`host-bar${status === 'lobby' || status === 'ended' ? ' is-flow' : ''}`} data-testid="host-bar" aria-label="진행">
      <div className="host-bar-head">
        <span className="host-bar-label">진행</span>
        <div className="host-bar-tools">
          <button type="button" className="pill-btn" onClick={() => setTvOpen(true)} data-testid="tv-btn">TV로 보기</button>
          {others.length > 0 && (
            <button type="button" className="pill-btn" disabled={busy} onClick={() => setTransferOpen(true)} data-testid="transfer-btn">진행 넘기기</button>
          )}
          <button type="button" className="pill-btn" disabled={busy} onClick={() => setCloseOpen(true)} data-testid="close-room-btn">방 닫기</button>
        </div>
      </div>
      <div className="host-bar-body">{body}</div>

      {tvOpen && <TvSheet code={code} displayKey={room.display_key} onClose={() => setTvOpen(false)} />}
      {transferOpen && (
        <div className="modal-backdrop" onClick={() => setTransferOpen(false)}>
          <div className="modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()} data-testid="transfer-modal">
            <p className="modal-msg">누구에게 진행을 넘길까요? 넘기면 이 폰에서는 진행 버튼이 사라지고, 그 사람 폰에 나타나요.</p>
            <div className="transfer-list">
              {others.map((p) => (
                <button
                  key={p.id} type="button" className="btn" disabled={busy} data-testid={`transfer-${p.name}`}
                  onClick={() => void controls.transfer(p.id).then((ok) => { if (ok) setTransferOpen(false); })}
                >
                  {p.name}{offline.has(p.id) ? ' (나감)' : ''}
                </button>
              ))}
            </div>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setTransferOpen(false)} data-testid="transfer-cancel">취소</button>
            </div>
          </div>
        </div>
      )}
      {closeOpen && (
        <ConfirmModal
          message={CLOSE_MESSAGE}
          confirmLabel="닫기"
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
  return (
    <div className="target-gone" data-testid="target-gone">
      <span><strong>{name}</strong>님이 나갔어요</span>
      <button className="btn" onClick={onSkip} data-testid="skip-target">이 주인공 건너뛰기</button>
    </div>
  );
}

/** "TV로 보기": 태블릿·TV·노트북 브라우저에서 열 주소를 QR/복사/공유로 */
function TvSheet({ code, displayKey, onClose }: { code: string; displayKey?: string; onClose: () => void }) {
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const url = displayKey ? tvUrl(code, displayKey) : null;
  const onCopy = async () => {
    if (!url) return;
    setMsg(await copyText(url) ? { text: '주소를 복사했어요. 큰 화면 브라우저에 붙여넣어 주세요' } : { text: '복사하지 못했어요. 주소를 길게 눌러 복사해 주세요', error: true });
  };
  const onShare = async () => {
    if (!displayKey) return;
    const r = await shareTv(code, displayKey);
    if (r === 'copied') setMsg({ text: '주소를 복사했어요. 큰 화면 브라우저에 붙여넣어 주세요' });
    else if (r === 'failed') setMsg({ text: '공유하지 못했어요. 주소를 길게 눌러 복사해 주세요', error: true });
    else setMsg(null);
  };
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal tv-sheet" role="dialog" aria-modal="true" aria-label="TV로 보기" onClick={(e) => e.stopPropagation()} data-testid="tv-sheet">
        <h2>TV로 보기</h2>
        {url ? (
          <>
            <p className="modal-msg muted">태블릿·TV·노트북 브라우저에서 이 QR을 열거나 주소를 붙여넣으면 큰 화면으로 같이 볼 수 있어요. 보기만 하는 화면이라 조작은 이 폰에서 해요.</p>
            <Qr url={url} testId="tv-qr" alt="TV로 보기 QR" />
            <p className="muted small tv-url" data-testid="tv-url">{url}</p>
            <div className="share-row">
              <button type="button" className="btn primary" onClick={() => void onShare()} data-testid="tv-share">주소 공유하기</button>
              <button type="button" className="btn" onClick={() => void onCopy()} data-testid="tv-copy">주소 복사</button>
            </div>
            {msg && <p className={msg.error ? 'error' : 'ok'} role="status" data-testid="tv-msg">{msg.text}</p>}
          </>
        ) : (
          <p className="modal-msg" data-testid="tv-unsupported">TV로 보기는 서버 업데이트(마이그레이션 0008) 뒤에 쓸 수 있어요.</p>
        )}
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose} data-testid="tv-close">닫기</button>
        </div>
      </div>
    </div>
  );
}
