import React from 'react';
import ReactDOM from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import App from './App';
import './styles.css';
import { startUpdateCheck } from './updateCheck';
import { ensureApi } from './api';
import { installAudioUnlock } from './sfx';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <HashRouter>
      <App />
    </HashRouter>
  </React.StrictMode>,
);

// iOS 등에서 첫 터치에 오디오를 깨운다 (소리는 이후에 필요할 때 합성)
installAudioUnlock();

// 첫 화면 렌더와 병렬로 API 청크를 받기 시작 (렌더를 막지 않는다)
void ensureApi().catch(() => {});

// 렌더 이후 비동기로 새 배포 여부 확인 (렌더를 막지 않음)
startUpdateCheck();
