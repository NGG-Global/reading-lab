import { readFileSync } from 'node:fs';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { buildContentSecurityPolicy } from './src/utils/contentSecurityPolicy.ts';
import {
  parseSupabaseConfig,
  SUPABASE_CONFIG_PROBLEM_DESCRIPTIONS,
  type SupabaseConfig,
} from './src/utils/supabaseConfig.ts';

/**
 * הגדרות Supabase נקראות מסביבת ה-build בלבד (ב-GitHub Actions – ממשתני המאגר).
 * רק שני הערכים שעברו בדיקה מוטמעים בקוד, כקבועים מפורשים; משתני סביבה אחרים
 * אינם נחשפים לקוד הלקוח. הגדרה חלקית או שגויה – למשל מפתח סודי – עוצרת את
 * ה-build, כך שהיא אינה יכולה להתפרסם. ההודעה אינה כוללת את הערכים עצמם.
 */
function resolveSupabaseConfig(): SupabaseConfig | null {
  const result = parseSupabaseConfig(process.env);
  if (result.status === 'invalid') {
    const details = result.problems
      .map((problem) => `  - ${SUPABASE_CONFIG_PROBLEM_DESCRIPTIONS[problem]}`)
      .join('\n');
    throw new Error(
      `Supabase configuration is invalid. Nothing was built.\n${details}\n` +
        'Set both variables, or neither for a demo-only build (see docs/authentication.md).',
    );
  }
  return result.status === 'configured' ? result.config : null;
}

const supabaseConfig = resolveSupabaseConfig();

/**
 * מדיניות אבטחת תוכן לגרסת ה-build בלבד: הדפדפן יחסום כל תקשורת עם שרת חיצוני,
 * מלבד מקור פרויקט ה-Supabase שהוגדר במפורש (ראו `buildContentSecurityPolicy`).
 * (בסביבת הפיתוח המדיניות אינה מוחלת, משום ש-Vite HMR נשען על inline scripts ו-WebSocket.)
 */
const CONTENT_SECURITY_POLICY = buildContentSecurityPolicy(supabaseConfig?.origin ?? null);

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
) as { version: string; homepage: string };

/**
 * נתיב הבסיס של האתר ב-GitHub Pages, למשל `/reading-lab/`.
 *
 * מקור האמת הוא השדה `homepage` ב-package.json. בזמן הפריסה ה-workflow מעביר
 * במשתנה `PAGES_BASE_PATH` את הנתיב שמדווח GitHub Pages עצמו, כך ששינוי שם
 * המאגר או הגדרת דומיין מותאם אינם שוברים את נתיבי הקבצים.
 */
function resolvePagesBase(): string {
  const path = process.env.PAGES_BASE_PATH ?? new URL(packageJson.homepage).pathname;
  if (!/^[\w\-./]*$/.test(path)) {
    throw new Error(`Invalid Pages base path: ${path}`);
  }
  const trimmed = path.replace(/^\/+|\/+$/g, '');
  return trimmed ? `/${trimmed}/` : '/';
}

/**
 * עמוד 404 סטטי. GitHub Pages מציג אותו כאשר מוזנת כתובת שאינה קיימת
 * (למשל `/reading-lab/participants` במקום `/reading-lab/#/participants`),
 * והוא מפנה חזרה אל האפליקציה.
 */
function notFoundPage(): Plugin {
  let base = '/';
  return {
    name: 'reading-lab:not-found-page',
    apply: 'build',
    configResolved(config) {
      base = config.base;
    },
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: '404.html',
        source: `<!doctype html>
<html lang="he" dir="rtl">
  <head>
    <meta charset="UTF-8" />
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="robots" content="noindex, nofollow" />
    <title>העמוד לא נמצא | Reading Lab</title>
    <style>
      body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #f4f5f7; color: #13233f; font-family: 'Segoe UI', Arial, sans-serif; }
      main { max-width: 28rem; padding: 2rem; text-align: center; }
      h1 { margin: 0 0 0.5rem; font-size: 1.5rem; }
      p { margin: 0 0 1.5rem; line-height: 1.6; color: #475569; }
      a { display: inline-block; padding: 0.75rem 1.25rem; border-radius: 0.375rem; background: #13233f; color: #fff; text-decoration: none; }
      a:focus-visible { outline: 2px solid #0d9488; outline-offset: 2px; }
    </style>
  </head>
  <body>
    <main>
      <h1>העמוד לא נמצא</h1>
      <p>הכתובת שהוזנה אינה מובילה לעמוד קיים במערכת.</p>
      <a href="${base}">מעבר אל Reading Lab</a>
    </main>
  </body>
</html>
`,
      });
    },
  };
}

export default defineConfig(({ command, isPreview }) => ({
  // בסביבת הפיתוח האפליקציה מוגשת מהשורש; ב-build וב-preview – מתת-הנתיב של GitHub Pages.
  base: command === 'serve' && !isPreview ? '/' : resolvePagesBase(),
  plugins: [react(), tailwindcss(), contentSecurityPolicy(), notFoundPage()],
  define: {
    __APP_VERSION__: JSON.stringify(packageJson.version),
    // ערכים ריקים – אין חיבור למסד הנתונים, והאפליקציה פועלת במצב הדגמה בלבד.
    __SUPABASE_URL__: JSON.stringify(supabaseConfig?.url ?? ''),
    __SUPABASE_PUBLISHABLE_KEY__: JSON.stringify(supabaseConfig?.publishableKey ?? ''),
  },
  // קובצי ‎.env אינם נטענים כלל, ורק משתנים בעלי הקידומת המפורשת יכולים להגיע לקוד הלקוח.
  // כך משתני סביבה וסודות אינם יכולים להיכלל בטעות בקבצים המתפרסמים. הגדרות Supabase
  // אינן נחשפות דרך import.meta.env: שני ערכיהן מוטמעים במפורש ב-`define` לאחר בדיקה.
  envDir: false,
  envPrefix: 'READING_LAB_PUBLIC_',
  build: {
    // מפות מקור אינן מתפרסמות.
    sourcemap: false,
    // קבצים קטנים (למשל גופנים) אינם מוטמעים כ-data: URI, כדי שמדיניות האבטחה
    // תוכל להגביל טעינת משאבים למקור האתר בלבד.
    assetsInlineLimit: 0,
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/tests/setup.ts'],
    include: [
      'src/**/*.test.{ts,tsx}',
      'scripts/**/*.test.mjs',
      'supabase/functions/**/*.test.ts',
    ],
    css: false,
    restoreMocks: true,
    testTimeout: 20_000,
  },
}));
