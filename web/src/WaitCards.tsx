import { memo } from 'react';
/** 기다리는 화면용: 살짝 위아래로 떠다니는 카드 뒷면 두 장 (CSS만) */
export const WaitCards = memo(function WaitCards() {
  return (
    <div className="wait-cards" aria-hidden="true">
      <span className="wc wc-a" />
      <span className="wc wc-b" />
    </div>
  );
});
