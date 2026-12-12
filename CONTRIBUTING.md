# Contributing to Sidebar Chat

## Report a problem

Search [existing issues](https://github.com/jspann21/sidebar-chat/issues) first. Include your operating system, Obsidian and plugin versions, connection mode, steps to reproduce, and the result you expected. Use a short example note with invented content.

Remove personal details from screenshots and logs. Never post vault data, account files, API keys, sign-in links, or authorization codes.

## Test a change

1. Install Node.js 24 and run `npm ci`.
2. Run `npm run lint` and `npm run build`. The build checks TypeScript and bundles the desktop plugin and sign-in helper.
3. Copy `main.js`, `manifest.json`, and `styles.css` to `.obsidian/plugins/sidebar-chat/` in a disposable desktop vault. Enable Sidebar Chat or reload it if already enabled.
4. Check the behavior you changed. For note edits, check the preview, Undo, and Redo. For connection changes, check that the plugin preserves the selected billing mode. Live requests use the connected account's limits or API budget.

## Submit a pull request

Describe the change, why it helps, and how you verified it. Keep generated builds and local test data out of the commit. Update the README if you change network access, file storage, billing, or settings.

The original plugin uses the [MIT license](LICENSE). The [OpenAI sign-in kit](vendor/siwc/LICENSE) and modifications to it have separate noncommercial terms. Preserve the notices in changed files and in the release bundle.
