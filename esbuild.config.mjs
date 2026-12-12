import {readFile, writeFile} from 'node:fs/promises';
import {build} from 'esbuild';

// Obsidian installs only main.js, manifest.json and styles.css. Ship the
// licenses and the isolated Electron utility process in the same bundle.
const notices = await Promise.all([
  'LICENSE', 'THIRD-PARTY-NOTICES.txt', 'vendor/siwc/LICENSE', 'vendor/siwc/THIRD_PARTY_NOTICES.md',
].map(async file => file + '\n' + (await readFile(file, 'utf8')).replaceAll('\r\n', '\n')));

// Only the renderer has Obsidian APIs. Bundle both contexts separately so
// neither process evaluates the other one's imports or startup code.
const bundles = await build({
  entryPoints: ['src/main.ts', 'src/account-worker.ts'],
  outdir: '.',
  write: false,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'es2022',
  external: ['obsidian', '@codemirror/view', 'electron', '@electron/remote'],
});
const bundle = name => bundles.outputFiles.find(file => file.path.endsWith(name + '.js')).text;
await writeFile('main.js', [
  '// Includes the Sign-in with ChatGPT DevKit, modified for Sidebar Chat.',
  '// Changed files in vendor/siwc/src: errors.ts, index.ts, models.ts, oauth.ts, responses.ts, storage.ts, types.ts.',
  '// The DevKit and its modifications are subject to the DevKit Noncommercial License below.',
  '"use strict";',
  'if (process.type === "utility" && process.parentPort) {',
  bundle('account-worker'),
  '} else {',
  bundle('main'),
  'module.exports = module.exports.default;',
  '}',
  ...notices.join('\n').split('\n').map(line => '// ' + line.trimEnd()),
  '',
].join('\n'));
