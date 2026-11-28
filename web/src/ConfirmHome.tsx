import { useState } from 'react';
import { useNavigate } from 'react-router-dom';

export const LAST_HOST_KEY = 'wul:lastHostRoom';

export const usedKey = (code: string) => `wul:used:${code}`;
export const CLOSE_MESSAGE = '방을 닫을까요? 참여자 모두 방에서 나가게 되고, 이 방은 다시 열 수 없어요.';
/** 방이 없어졌을 때 이 기기에 남은 방 기록을 지운다 (저장된 방장 방이 이 코드일 때만) */
export function forgetRoom(code: string) {
  if (localStorage.getItem(LAST_HOST_KEY) === code) localStorage.removeItem(LAST_HOST_KEY);
  localStorage.removeItem(usedKey(code));
}

/** 앱 안 확인 모달 (브라우저 confirm 대신). 홈/나가기 확인과 내보내기 확인이 같이 쓴다 */
export function ConfirmModal({
  message, confirmLabel, onConfirm, onCancel, testIds, cancelFirst = false,
}: {
  message: string;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  testIds: { modal: string; confirm: string; cancel: string };
  /** 취소 버튼을 앞(왼쪽)에 둔다 */
  cancelFirst?: boolean;
}) {
  return (
    <div className="modal-backdrop" onClick={onCancel}>
      <div className="modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()} data-testid={testIds.modal}>
        <p className="modal-msg">{message}</p>
        <div className="modal-actions">
          {!cancelFirst && <button type="button" className="btn primary" onClick={onConfirm} data-testid={testIds.confirm}>{confirmLabel}</button>}
          <button type="button" className="btn" onClick={onCancel} data-testid={testIds.cancel}>취소</button>
          {cancelFirst && <button type="button" className="btn primary" onClick={onConfirm} data-testid={testIds.confirm}>{confirmLabel}</button>}
        </div>
      </div>
    </div>
  );
}

/**
 * 왼쪽 위 작은 홈/나가기 버튼. confirm=true 면 앱 안 모달로 한 번 물어본다 (방 데이터는 지우지 않음).
 * beforeLeave: 홈으로 가기 직전에 할 일 (대기실 나가기에서 내 참여 기록 삭제). 실패해도 홈으로 간다.
 */
export function HomeButton({
  label, confirm, message, testId, beforeLeave,
}: { label: string; confirm: boolean; message: string; testId: string; beforeLeave?: () => Promise<void> }) {
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const go = async () => {
    try { await beforeLeave?.(); } catch { /* 지우지 못해도 홈으로 */ }
    nav('/');
  };
  return (
    <>
      <button type="button" className="home-btn" onClick={() => (confirm ? setOpen(true) : void go())} data-testid={testId}>
        {label}
      </button>
      {open && (
        <ConfirmModal
          message={message}
          confirmLabel="홈으로"
          onConfirm={() => void go()}
          onCancel={() => setOpen(false)}
          testIds={{ modal: 'home-modal', confirm: 'home-confirm', cancel: 'home-cancel' }}
        />
      )}
    </>
  );
}
