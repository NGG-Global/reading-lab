import { readFileSync } from 'node:fs';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

/**
 * מדיניות אבטחת תוכן לגרסת ה-build בלבד: הדפדפן יחסום כל תקשורת
 * עם שרת חיצוני, כך שדרישת הפרטיות "ללא שירותים חיצוניים" נאכפת
 * גם ברמת הדפדפן ולא רק ברמת הקוד.
 * (בסביבת הפיתוח המדיניות אינה מוחלת, משום ש-Vite HMR נשען על inline scripts ו-WebSocket.)
 */
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join('; ');

function contentSecurityPolicy(): Plugin {
  return {
    name: 'reading-lab:content-security-policy',
    apply: 'build',
    transformIndexHtml() {
      return [
        {
          tag: 'meta',
          attrs: {
            'http-equiv': 'Content-Security-Policy',
            content: CONTENT_SECURITY_POLICY,
          },
          injectTo: 'head-prepend',
        },
      ];
    },
  };
}

const packageJson = JSON.parse(
  readFileSync(new URL('./package.json', import.meta.url), 'utf-8'),
) as { version: string };

export default defineConfig({
  // נתיב יחסי: האפליקציה תעבוד תחת כל תת-נתיב של GitHub Pages ללא תלות בשם המאגר.
  base: './',
  plugins: [react(), tailwindcss(), contentSecurityPolicy()],
  define: {
    __APP_VERSION__: JSON.stringify(packageJson.version),
  },
  build: {
    sourcemap: false,
    // קבצים קטנים (למשל גופנים) אינם מוטמעים כ-data: URI, כדי שמדיניות האבטחה
    // תוכל להגביל טעינת משאבים למקור האתר בלבד.
    assetsInlineLimit: 0,
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/tests/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    css: false,
    restoreMocks: true,
  },
});
