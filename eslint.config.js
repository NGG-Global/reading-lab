import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import reactHooks from 'eslint-plugin-react-hooks';
import { reactRefresh } from 'eslint-plugin-react-refresh';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig([
  globalIgnores(['dist', 'coverage', 'node_modules']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommendedTypeChecked,
      tseslint.configs.stylisticTypeChecked,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 2023,
      globals: globals.browser,
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      // פרטיות מחקר: אין לכתוב מידע ל-console, כדי שפרטי נבדקים לא ידלפו ללוגים.
      'no-console': 'error',
      // אין לשמור מידע בדפדפן בשלב זה (ראו CLAUDE.md, סעיף פרטיות).
      'no-restricted-globals': [
        'error',
        { name: 'localStorage', message: 'אין לשמור מידע ב-localStorage (ראו CLAUDE.md).' },
        { name: 'sessionStorage', message: 'אין לשמור מידע ב-sessionStorage (ראו CLAUDE.md).' },
        { name: 'indexedDB', message: 'אין לשמור מידע ב-IndexedDB (ראו CLAUDE.md).' },
      ],
      'no-restricted-properties': [
        'error',
        { object: 'window', property: 'localStorage', message: 'אין לשמור מידע ב-localStorage.' },
        { object: 'window', property: 'sessionStorage', message: 'אין לשמור מידע ב-sessionStorage.' },
        { object: 'window', property: 'indexedDB', message: 'אין לשמור מידע ב-IndexedDB.' },
      ],
      '@typescript-eslint/consistent-type-imports': ['error', { prefer: 'type-imports' }],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },
  {
    // סקריפטים של Node (בדיקת ה-build לפני פרסום) – כאן פלט ל-console הוא הממשק עצמו.
    files: ['eslint.config.js', 'scripts/**/*.mjs'],
    extends: [js.configs.recommended],
    languageOptions: { ecmaVersion: 2023, sourceType: 'module', globals: globals.node },
  },
]);
