import { memo, useSyncExternalStore } from 'react';
import { isMuted, playSfx, setMuted, subscribeMuted, unlockAudio, type SfxRole } from './sfx';

/** 소리·진동 켜기/끄기 알약 버튼 (설정은 localStorage 에 저장되어 방장·참여자 화면 공통) */
export const SoundToggle = memo(function SoundToggle({ role }: { role: SfxRole }) {
  const muted = useSyncExternalStore(subscribeMuted, isMuted, () => false);
  const onClick = () => {
    unlockAudio();
    setMuted(!muted);
    if (muted) playSfx('tap', role); // 켤 때 들려줘서 확인
  };
  return (
    <button
      type="button"
      className={`sfx-pill${muted ? ' is-off' : ''}`}
      onClick={onClick}
      aria-pressed={!muted}
      aria-label={muted ? '소리와 진동 켜기' : '소리와 진동 끄기'}
      title={muted ? '소리·진동 꺼짐' : '소리·진동 켜짐'}
      data-testid="sfx-toggle"
    >
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
        <path d="M4 9.5v5h3.6L12 18.5v-13L7.6 9.5H4z" fill="currentColor" />
        {muted ? (
          <path d="M15.5 9.5l5 5m0-5l-5 5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" fill="none" />
        ) : (
          <path d="M15.2 9a4 4 0 010 6m2.3-8.3a7.4 7.4 0 010 10.6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" fill="none" />
        )}
      </svg>
      <span>{muted ? '꺼짐' : '소리'}</span>
    </button>
  );
});
