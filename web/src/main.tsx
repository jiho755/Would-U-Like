import React from 'react';
import ReactDOM from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import App from './App';
import './styles.css';
import { startUpdateCheck } from './updateCheck';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <HashRouter>
      <App />
    </HashRouter>
  </React.StrictMode>,
);

// 렌더 이후 비동기로 새 배포 여부 확인 (렌더를 막지 않음)
startUpdateCheck();
