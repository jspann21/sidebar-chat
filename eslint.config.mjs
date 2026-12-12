import {defineConfig, globalIgnores} from 'eslint/config';
import obsidianmd from 'eslint-plugin-obsidianmd';

export default defineConfig([
  globalIgnores(['qa-local/**', 'main.js', 'account-worker.js', 'scripts/**', '*.config.mjs']),
  ...obsidianmd.configs.recommended,
  {languageOptions: {parserOptions: {projectService: true}}},
]);
