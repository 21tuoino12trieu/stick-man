import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: './',
  server: { allowedHosts: ['127.0.0.1.nip.io', '.nip.io'] },
  preview: { allowedHosts: ['127.0.0.1.nip.io', '.nip.io'] },
  test: { css: { include: [/\.css/] }, include: ['tests/{unit,integration}/**/*.test.ts'] },
});
