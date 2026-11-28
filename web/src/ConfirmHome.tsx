import { useState } from 'react';
import { useNavigate } from 'react-router-dom';

export const LAST_HOST_KEY = 'wul:lastHostRoom';

/** 왼쪽 위 작은 홈/나가기 버튼. confirm=true 면 앱 안 모달로 한 번 물어본다 (방 데이터는 지우지 않음) */
export function HomeButton({ label, confirm, message, testId }: { label: string; confirm: boolean; message: string; testId: string }) {
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="home-btn" onClick={() => (confirm ? setOpen(true) : nav('/'))} data-testid={testId}>
        {label}
      </button>
      {open && (
        <div className="modal-backdrop" onClick={() => setOpen(false)}>
          <div className="modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()} data-testid="home-modal">
            <p className="modal-msg">{message}</p>
            <div className="modal-actions">
              <button type="button" className="btn primary" onClick={() => nav('/')} data-testid="home-confirm">홈으로</button>
              <button type="button" className="btn" onClick={() => setOpen(false)} data-testid="home-cancel">취소</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
