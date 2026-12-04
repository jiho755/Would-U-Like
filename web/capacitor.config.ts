import type { CapacitorConfig } from '@capacitor/cli';

/**
 * CAP_SERVER_URL 이 있으면 앱이 그 주소(GitHub Pages 웹)를 직접 불러온다.
 * → 웹을 배포하면 앱을 다시 켜는 것만으로 최신 화면이 뜬다 (테스트용 디버그 빌드).
 * 스토어 출시 빌드에서는 비워 두고 dist 를 앱에 묶는다.
 */
const serverUrl = process.env.CAP_SERVER_URL;

const config: CapacitorConfig = {
  appId: 'com.zihozium.nipicknaepick',
  appName: '니픽내픽',
  webDir: 'dist',
  plugins: {
    // 시스템 바 영역 값을 --safe-area-inset-* CSS 변수로 넣어준다 (styles.css 에서 사용)
    SystemBars: { insetsHandling: 'css' },
  },
  server: serverUrl
    ? { url: serverUrl, androidScheme: 'https', allowNavigation: [new URL(serverUrl).host] }
    : { androidScheme: 'https' },
};

export default config;
