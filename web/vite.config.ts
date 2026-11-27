import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'node:path';

// 저장소 루트의 .env.example 이 아니라 web/.env* 또는 CI 환경변수에서 읽는다.
export default defineConfig({
  base: './',
  plugins: [react()],
  server: {
    // data/questions (web/ 바깥)를 import 하기 위해 저장소 루트까지 허용
    fs: { allow: [path.resolve(__dirname, '..')] },
  },
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
});
