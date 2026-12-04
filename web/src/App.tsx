import { Suspense, lazy } from 'react';
import { Navigate, Route, Routes, useParams } from 'react-router-dom';
import Home from './pages/Home';
import { ensureApi } from './api';

// Home 만 첫 번들에 넣고 나머지 화면은 들어갈 때 받는다
// 서버가 필요한 화면은 API 구현 청크도 같이(병렬로) 받아 둔 뒤 그린다
const withApi = <T,>(page: Promise<T>) => Promise.all([page, ensureApi()]).then(([m]) => m);
const Tv = lazy(() => withApi(import('./pages/Tv')));
const Join = lazy(() => withApi(import('./pages/Join')));
const Guide = lazy(() => import('./pages/Guide'));
const Result = lazy(() => withApi(import('./pages/Result')));

/** 화면 덩어리를 받는 동안 보이는 자리표시 (배경은 body 와 같아 깜빡임/레이아웃 이동이 없다) */
function RouteFallback() {
  return <main className="page route-fallback" aria-busy="true" data-testid="route-loading"><p className="muted">&nbsp;</p></main>;
}

function HostRedirect() {
  const { code = '' } = useParams();
  return <Navigate to={`/j/${code}`} replace state={{ member: true }} />;
}

export default function App() {
  return (
    <Suspense fallback={<RouteFallback />}>
      <Routes>
        <Route path="/" element={<Home />} />
        {/* 예전 방장 화면 주소(북마크/링크): 이제 방장도 폰 화면에서 진행한다 */}
        <Route path="/host/:code" element={<HostRedirect />} />
        <Route path="/tv/:code" element={<Tv />} />
        <Route path="/j/:code" element={<Join />} />
        <Route path="/r/:id" element={<Result />} />
        <Route path="/guide" element={<Guide />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}
