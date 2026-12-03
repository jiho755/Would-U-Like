import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'node:path';

// 저장소 루트의 .env.example 이 아니라 web/.env* 또는 CI 환경변수에서 읽는다.
export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    target: 'es2020',
    rollupOptions: {
      output: {
        // 라이브러리는 앱 코드와 따로 묶어 배포가 바뀌어도 브라우저 캐시를 재사용한다
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (/node_modules\/(react|react-dom|react-router|react-router-dom|scheduler|@remix-run)\//.test(id)) return 'react';
          if (id.includes('@supabase')) return 'supabase';
          return undefined;
        },
      },
    },
  },
  server: {
    // data/questions (web/ 바깥)를 import 하기 위해 저장소 루트까지 허용
    fs: { allow: [path.resolve(__dirname, '..')] },
  },
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
});
