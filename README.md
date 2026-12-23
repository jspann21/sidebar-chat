<h1 align="center">Sidebar Chat for Obsidian</h1>

<p align="center">Ask about notes, check web sources, and edit Markdown in Obsidian.</p>

<p align="center">
  <a href="https://community.obsidian.md/plugins/sidebar-chat"><strong>Get it in Obsidian</strong></a>
  &nbsp;·&nbsp; <a href="#install">Install guide</a>
  &nbsp;·&nbsp; <a href="https://jspann21.github.io/sidebar-chat/sidebar-chat.zip">Manual ZIP</a>
  &nbsp;·&nbsp; <a href="#screenshots">Screenshots</a>
  &nbsp;·&nbsp; <a href="#sign-in-and-billing">Sign in</a>
  &nbsp;·&nbsp; <a href="#settings">Settings</a>
  &nbsp;·&nbsp; <a href="#security-and-storage">Security and storage</a>
  &nbsp;·&nbsp; <a href="#troubleshooting">Troubleshooting</a>
  &nbsp;·&nbsp; <a href="#changelog">Changelog</a>
</p>

<p align="center"><strong>Just sign in with your ChatGPT account.</strong><br>
Chat, note edits, and web search count toward your ChatGPT usage limits. No API key required.</p>

[![Watch the Sidebar Chat demo](docs/media/sidebar-chat.webp)](https://github.com/jspann21/sidebar-chat/blob/master/docs/media/sidebar-chat.mp4)

<p align="center"><em>30-second demo with a sample note and simulated replies. Unmute for the soundtrack.</em></p>

## Features

| In your note | In the sidebar |
| --- | --- |
| [Ask a question](#chat-with-a-note) and jump to the supporting passage. | [Search the web](#web-search) and watch sources appear as ChatGPT works. |
| [Edit one or more passages](#edit-and-review), compare changes, and undo. | [Add notes or files](#attachments-and-dictation) or dictate a draft. |
| [Resume a chat](#chats-and-history) for each note, with optional encrypted history. | [Choose a model](#model-and-thinking-effort), adjust reasoning, and reuse instructions. |

## Screenshots

Click any screenshot to enlarge it. These examples use a sample vault and simulated replies.

<a href="docs/screenshots/live-search.webp"><img src="docs/screenshots/live-search.webp" width="100%" alt="Live web search shows five sources across four domains while ChatGPT works."></a>

| Chat with a note | Review edits |
| --- | --- |
| <a href="docs/screenshots/note-citations.webp"><img src="docs/screenshots/note-citations.webp" width="450" alt="Clicking Visit notes highlights the passage about three herons."></a> | <a href="docs/screenshots/compare-edits.webp"><img src="docs/screenshots/compare-edits.webp" width="450" alt="Compare the original paragraph and the proposed rewrite before approving an edit."></a> |
| **Attachments and skills** | **Model and thinking effort** |
| <a href="docs/screenshots/attach-notes-and-skills.webp"><img src="docs/screenshots/attach-notes-and-skills.webp" width="450" alt="Attach Marsh route with @ and select the Field notes skill from the plus menu."></a> | <a href="docs/screenshots/choose-model-and-effort.webp"><img src="docs/screenshots/choose-model-and-effort.webp" width="450" alt="Choose a model for this chat and adjust its thinking effort."></a> |

This independent plugin follows the [ChatGPT for Word](https://help.openai.com/en/articles/20001526-chatgpt-for-word) workflow. **It is not affiliated with, endorsed by, or maintained by OpenAI or Obsidian.**

[How requests work](#how-requests-work) · [API endpoints](#api-endpoints) · [Local files and keys](#local-files-and-keys) · [Build from source](#build-from-source)

## Install

**Before you install** — This desktop plugin connects to OpenAI. Chat requires an eligible ChatGPT account or a paid API project. Dictation uses a separately billed API key. Sending a message shares the current note, including unsaved changes. Optional starters can share excerpts before you send. The plugin stores encrypted sign-in data outside your vault to keep it separate from synced notes. The bundled sign-in kit is [for noncommercial use](#credits-and-licensing). [Review data and storage](#security-and-storage).

Requires **Obsidian Desktop 1.11.5 or later**. Choose one installation method.

### Community plugins (recommended)

1. Open the [Sidebar Chat listing](https://community.obsidian.md/plugins/sidebar-chat) and click **Add to Obsidian**. You can also open **Settings → Community plugins → Browse** in Obsidian and search for **Sidebar Chat** by **jspann21**.
2. If prompted, turn on community plugins for your vault.
3. Click **Install**, then **Enable**. Obsidian downloads the files for you.

For updates, open **Settings → Community plugins → Check for updates** and update **Sidebar Chat**.

### Manual installation

1. Download [sidebar-chat.zip](https://jspann21.github.io/sidebar-chat/sidebar-chat.zip) from GitHub Pages. GitHub’s **Source code** archives lack the built plugin.
2. Extract the ZIP contents directly into `.obsidian/plugins/sidebar-chat/` inside your vault. Create the folder if needed. If you use a custom configuration folder, substitute its name for `.obsidian`.
3. In **Settings → Community plugins**, turn on community plugins, refresh the installed plugins list, and enable **Sidebar Chat**.

For manual updates, disable Sidebar Chat, replace the distributed files, then re-enable it. Keep `data.json` for your settings. If you used the earlier vault-based history, [read about existing chats](#saving-chats) before updating.

<details>
<summary>Check the folder and first launch</summary>

These files should sit directly inside the plugin folder, without an extra ZIP subfolder.

```text
.obsidian/plugins/sidebar-chat/
├── manifest.json
├── main.js
└── styles.css
```

<a href="docs/screenshots/install.webp"><img src="docs/screenshots/install.webp" width="720" alt="Sidebar Chat enabled under Installed plugins in the sample vault."></a>
<a href="docs/screenshots/login.webp"><img src="docs/screenshots/login.webp" width="330" alt="The empty sidebar with Continue with ChatGPT above the message box."></a>

</details>

### Open Sidebar Chat

Open a Markdown note, then click the chat bubble in the ribbon or run **Sidebar Chat: Open chat** from the command palette.

## Sign in and billing

1. Click **Continue with ChatGPT** in the sidebar and allow plan usage in your browser.
2. Return to Obsidian, click [**Choose model**](#model-and-thinking-effort) below your draft, and send your first message.

On first sign-in, you’ll see this confirmation.

<a href="docs/screenshots/connected.webp"><img src="docs/screenshots/connected.webp" width="490" alt="Confirmation that chat and note edits use the authorized ChatGPT plan or credits."></a>

The sidebar uses your ChatGPT plan or credits. If you reach your limit, it won’t switch to API billing. [Check your ChatGPT usage](https://chatgpt.com/settings/usage).

**Dictation is optional.** It requires an API key and bills your API project separately.

<details>
<summary>Optional API setup, connection modes, and sign-out</summary>

Open **Gear → Account settings** or **Obsidian Settings → Sidebar Chat** to change connections, cancel sign-in, or sign out. Changes apply across the vault. Switching mid-reply stops the response and restores your draft.

| Connection | Chat, edits and web search | Dictation |
| --- | --- | --- |
| **ChatGPT with optional API features** (default) | ChatGPT plan or credits | Asks before billing your API project for each recording |
| **ChatGPT login only** | ChatGPT plan or credits | Disabled |
| **API key only** | API project | Same API project |

For dictation or **API key only**, [create a project key](https://platform.openai.com/api-keys). Click **Link…** beside **OpenAI API key** and select or create a secret in Obsidian’s keychain. [Check API usage](https://platform.openai.com/usage).

| ChatGPT with optional API features | API key only |
| --- | --- |
| <a href="docs/screenshots/account-plan.webp"><img src="docs/screenshots/account-plan.webp" width="450" alt="Account settings with Continue with ChatGPT and an optional keychain link for dictation."></a> | <a href="docs/screenshots/account-api.webp"><img src="docs/screenshots/account-api.webp" width="450" alt="API key only with Link, Manage API usage and Load available models."></a> |

<a href="docs/screenshots/plan-only.webp"><img src="docs/screenshots/plan-only.webp" width="640" alt="ChatGPT login only shows plan usage and Sign out without an API key picker."></a>

</details>

## Chat with a note

Open a Markdown note and ask *“What did we see at sunrise? Show me the passage.”* Use **Enter** to send, **Shift+Enter** for a new line, or **Stop response** to cancel.

**OpenAI receives the full open note, including unsaved text.** Select a passage to focus your question or limit edits to the highlighted text. You can also run **Sidebar Chat: Ask about selection**.

<a href="docs/screenshots/chat-with-a-note.webp"><img src="docs/screenshots/chat-with-a-note.webp" width="100%" alt="The Visit notes citation selects the paragraph about three herons in the open note."></a>

Click **Visit notes** to highlight the passage. Only unique quotes get [passage links](#passage-links-after-edits). In Reading view, links scroll to the passage and ChatGPT can suggest wording. Switch to editing view to apply changes.

<details>
<summary>Formatting and copying replies</summary>

Replies stream as Markdown with tables, code blocks, foldable callouts, read-only tasks, and links to existing notes. Select text and choose **Copy**, **Ctrl+C**, or **⌘C** on Mac. **Copy reply** copies the full Markdown answer with available web links.

</details>

## Web search

Enable **Web search** from **+** or the **gear**. Try *“How can we watch herons without disturbing them? Check birding guides.”* Search depends on your model and workspace.

| While working | In the answer |
| --- | --- |
| **Working** shows elapsed time. The [live preview](#screenshots) briefly shows up to six domains as URLs arrive. **+1** means another page from that site. | **Searched the web** confirms a search. Click a domain to open the source. Expand activity, when available, for the public summary and citation details. |
| <a href="docs/screenshots/web-toggle.webp"><img src="docs/screenshots/web-toggle.webp" width="236" alt="Web search enabled for this chat with a reset arrow beside it."></a> | <a href="docs/screenshots/web-answer.webp"><img src="docs/screenshots/web-answer.webp" width="380" alt="Completed answer with clickable source links beside the text they support."></a> |

In vault settings, **Web search by default** is off initially. A chat’s switch overrides it until you click the reset arrow **Use vault default**.

<details>
<summary>See the full Obsidian window during a search</summary>

<a href="docs/screenshots/web-in-progress.webp"><img src="docs/screenshots/web-in-progress.webp" width="100%" alt="A selected paragraph in Morning at Cedar Marsh alongside a Working timer, a Visit notes link and five web sources grouped into four domains."></a>

</details>

<details>
<summary>Can I use my ChatGPT apps?</summary>

[ChatGPT sign-in](https://developers.openai.com/siwc/token-sharing-open-source) authorizes model requests. It doesn’t import chats, memory, or apps. The [plan connection excludes hosted connectors](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations). Use [@ for notes or + for files](#attachments-and-dictation).

</details>

## Edit and review

**Automatic edits are on by default.** To review first, turn off **Gear → Apply edits automatically**.

1. Select a paragraph in editing view. With multiple selections, only the current one counts.
2. Ask *“Tighten this paragraph. Keep the details.”* Leave text unselected for several targeted changes or a full rewrite.
3. Expand **Review changes** to compare **Original** and **Replacement**. Click a pending passage label to find the original. If the note changed, request a fresh edit.

<a href="docs/screenshots/review-an-edit.webp"><img src="docs/screenshots/review-an-edit.webp" width="410" alt="The original and replacement paragraphs with all three approval options in the dark sidebar."></a>

<details>
<summary>What do the approval options mean?</summary>

| Choice | What happens |
| --- | --- |
| **Always allow** | Apply now and enable automatic edits vault-wide. |
| **Allow for this chat** | Apply now and remember approval for this conversation. |
| **Deny** | Leave the note unchanged. |
| **Gear → Ask before edits in this chat** | Revoke this chat’s approval while vault-wide automatic edits are off. |

</details>

### Undo and redo

**You can undo or redo only the latest chat edit to each note.** A new edit replaces it, even in another chat or paragraph.

- Undo preserves typing elsewhere. Questions, denied proposals, and edits to other notes leave the action available.
- Changing the same passage removes the action. Editing one passage in a batch locks the whole batch.

Earlier comparisons stay under **Review changes**. You can also use Obsidian’s own Undo.

<details>
<summary>See Undo, Redo, and a deleted passage</summary>

| Applied | Undone | Passage deleted |
| --- | --- | --- |
| <a href="docs/screenshots/applied.webp"><img src="docs/screenshots/applied.webp" width="300" alt="An applied edit with an active passage link and Undo beside Copy reply."></a> | <a href="docs/screenshots/undone.webp"><img src="docs/screenshots/undone.webp" width="300" alt="The original wording restored and Redo beside Copy reply."></a> | <a href="docs/screenshots/removed-passage.webp"><img src="docs/screenshots/removed-passage.webp" width="300" alt="The unavailable passage link is dimmed and crossed out."></a> |

</details>

### Passage links after edits

Links follow a passage as you shorten, expand, or replace it, even after Undo disappears. Here, **Sunrise observations** includes the added word *adult*.

<a href="docs/screenshots/revised-passage.webp"><img src="docs/screenshots/revised-passage.webp" width="100%" alt="The updated paragraph including the word adult is selected. The original reply still has its passage link and the Undo button has disappeared."></a>

<details>
<summary>What if I add lines, duplicate text, or delete the passage?</summary>

- Adding lines above shifts the highlight. Duplicating text keeps the link on the original.
- If the passage disappears or its boundaries become unclear, the link dims and crosses out. Obsidian’s Undo can restore it.
- After external edits or changes with the plugin off, ask for a fresh citation if needed.

</details>

[Back to features](#features)

## Attachments and dictation

- **Type @**, use the arrow keys, and press **Enter**. Choose a heading to insert a link or a note to attach its contents, including unsaved edits. Ordinary wiki links don’t attach notes.
- **+ → Upload files** allows **45 MB total** per request, including attached notes. Remove a chip to exclude a file, note, or skill.
- **Dictation requires an API key.** Click the microphone, allow access, speak, then click again. OpenAI transcribes the recording (up to **25 MB**) into an editable draft.

| Choose a heading or note | Check the attached note and skill |
| --- | --- |
| <a href="docs/screenshots/mentions.webp"><img src="docs/screenshots/mentions.webp" width="405" alt="The mention picker lists Visit notes and Next visit under Headings and two Markdown notes under Notes."></a> | <a href="docs/screenshots/context.webp"><img src="docs/screenshots/context.webp" width="435" alt="A draft with the Marsh route note and Field notes skill attached."></a> |

Attachments stay with the chat until you close the pane or restart Obsidian. Reattach them afterward. Saved replies may quote their contents and chat history may retain filenames.

<details>
<summary>Supported files, Add menu, and dictation prompt</summary>

Model support varies. You can attach Markdown, plain text, CSV, TSV, JSON, YAML, XML, HTML, JavaScript, TypeScript, Python, CSS, PDF, DOCX, PPTX, XLSX, PNG, JPEG, WebP, and GIF.

<a href="docs/screenshots/add-menu.webp"><img src="docs/screenshots/add-menu.webp" width="220" alt="The Add menu offers Upload files, Skills, Web search and Custom instructions."></a>
<a href="docs/screenshots/dictation.webp"><img src="docs/screenshots/dictation.webp" width="535" alt="The optional API mode asks for permission to bill transcription for this recording."></a>

</details>

## Settings

Open **Obsidian Settings → Sidebar Chat** for vault preferences. Use the sidebar **gear** for shortcuts and chat controls.

| Where | Controls |
| --- | --- |
| Vault settings | [Connection](#sign-in-and-billing), [default chat model](#model-and-thinking-effort), [prompt suggestions](#prompt-suggestions), [Web search by default](#web-search), [chat history](#chats-and-history), **Open chat** |
| Gear | [Account settings](#sign-in-and-billing) (also under your account name), previous chats, [automatic edits](#edit-and-review), help |
| Gear or **+** | [Web search](#web-search), [custom instructions and skills](#instructions-and-skills) |
| **Appearance** in vault settings or gear | **Obsidian** follows vault colors and accent. **Light** and **Dark** override the sidebar, settings, and dialogs. |
| **Gear → Zoom** | **− / +** scales the sidebar from 75% to 150% (default 100%). |

<details>
<summary>See vault settings, sidebar controls, and help menus</summary>

| Vault preferences | Sidebar gear |
| --- | --- |
| <a href="docs/screenshots/plugin-settings.webp"><img src="docs/screenshots/plugin-settings.webp" width="630" alt="Obsidian settings for connection, account, keychain, default chat model, suggestions, appearance, web search, history and Open chat."></a> | <a href="docs/screenshots/settings-menu.webp"><img src="docs/screenshots/settings-menu.webp" width="268" alt="Sidebar gear menu with chat controls, zoom, automatic editing, help and account settings."></a> |

- **Open chat** reveals the sidebar. **Pane options** lets you collapse it or close the pane and release attachments.
- **Gear → Help** offers **Using the sidebar**, **Account and usage**, and **Clear chat history** with confirmation.
- **Using the sidebar → Documentation and support** links to [Sidebar Chat on GitHub](https://github.com/jspann21/sidebar-chat) for the guide, release notes, and issue tracker.

<a href="docs/screenshots/appearance.webp"><img src="docs/screenshots/appearance.webp" width="245" alt="Theme choices for Obsidian, Light and Dark."></a>
<a href="docs/screenshots/help-menu.webp"><img src="docs/screenshots/help-menu.webp" width="245" alt="Help menu with the guide, usage and history actions."></a>
<a href="docs/screenshots/pane-options.webp"><img src="docs/screenshots/pane-options.webp" width="245" alt="Pane options to collapse the sidebar or close the pane."></a>

</details>

### Model and thinking effort

Choose a model before sending. ChatGPT and API choices are separate. If a model disappears, the sidebar keeps your draft and asks you to choose again.

- **For one chat** — Click **Choose model** or the model name below your draft. **Use vault default** clears a chat’s override.
- **For the vault** — In **Settings → Sidebar Chat**, click **Load models** and set **Default chat model**. Leave **Choose in chat** selected to pick one for each chat.
- **Thinking effort** — Choose **Instant**, **Minimal**, or **Low** for quick tasks, **Medium** for balance, or **High**, **Extra High**, or **Max** for harder tasks. Choices depend on your model and connection. If **Extra High** (default) is unavailable, the sidebar tries **Medium**, then the first supported level.

<details>
<summary>See the model and effort menu</summary>

<a href="docs/screenshots/model-effort.webp"><img src="docs/screenshots/model-effort.webp" width="320" alt="Model menu showing the vault default, a different model selected for this chat and Extra High thinking effort."></a>

</details>

### Prompt suggestions

Both options start **off**. Click a suggestion to fill an empty draft. You decide when to send it.

- **Starter prompt suggestions** can send the note title and up to 6,000 characters **before you send a message** when the sidebar is visible and the chat and draft are empty. This separate request uses ChatGPT limits or API billing.
- **Follow-up prompt suggestions** appear at the end of the reply and scroll with it. Dismiss them with **×** or start typing. They use extra output tokens in the same reply.

<details>
<summary>Choose the starter model and compare suggestions</summary>

By default, starters save the newest available Luna on first use and keep that version. If there’s no Luna or your saved model disappears, starters pause. To switch, click **Load models** and change **Starter suggestion model**.

For long notes, the plugin sends excerpts from the beginning and end. It caps API starter replies at 256 tokens. The ChatGPT connection has no hard output cap for starters.

| Starters | Follow-ups |
| --- | --- |
| <a href="docs/screenshots/starters.webp"><img src="docs/screenshots/starters.webp" width="365" alt="Three starter prompts in an empty note chat."></a> | <a href="docs/screenshots/follow-ups.webp"><img src="docs/screenshots/follow-ups.webp" width="365" alt="A checklist made with an attached note and skill, followed by two suggested prompts."></a> |

</details>

### Instructions and skills

- **Custom instructions** (gear or **+**) apply to future messages across the vault. Enter up to 8,000 characters, such as *“Keep headings and dates exact.”* Click **Save** to apply or **Clear** then **Save** to remove.
- **+ → Skills** turns reusable instructions on or off for this chat. **Gear → Skills** or **Manage skills** opens the library to search, create, edit, or remove skills.

<details>
<summary>See both menus and create or import a skill</summary>

| Vault instructions | Chat skills |
| --- | --- |
| <a href="docs/screenshots/instructions.webp"><img src="docs/screenshots/instructions.webp" width="405" alt="Custom instructions editor with a character counter, Clear and Save."></a> | <a href="docs/screenshots/quick-skills.webp"><img src="docs/screenshots/quick-skills.webp" width="235" alt="Quick skills menu with Field notes selected for this conversation."></a> |

Choose **Create new skill**. Give it a unique name, instructions, and an optional description. **Upload skill file** reads Markdown locally. Optional YAML fields `name` and `description` fill the form. The body supplies the instructions.

Review and save to enable the new skill in this chat. Removing a skill from the library removes it from every chat.

| Library | Editor |
| --- | --- |
| <a href="docs/screenshots/skills.webp"><img src="docs/screenshots/skills.webp" width="396" alt="Skill library with search, creation, switches, edit and remove controls."></a> | <a href="docs/screenshots/skill-editor.webp"><img src="docs/screenshots/skill-editor.webp" width="396" alt="Field notes skill with its description, reusable instructions and upload control."></a> |

</details>

## Chats and history

Each note remembers its last chat. **New chat** starts another. Switching notes mid-reply stops the response and restores the original draft. For general chat, open a tab without a Markdown note.

**Gear → Previous chats** lists this note’s conversations. **Show all vault chats** includes chats for deleted notes. Select a chat to reopen its note, or use the trash icon to delete the chat. The plugin tracks moves and renames while running.

### Saving chats

Choose **Settings → Sidebar Chat → Chat history** on each computer. **Switching modes closes current chats.** Copy any session-only content you want to keep first.

| Mode | What happens |
| --- | --- |
| **Session only** (default) | Chats, drafts, and edit cards stay in memory until the plugin unloads or Obsidian restarts. |
| **Save on this device** | Saves encrypted conversations for this vault on this computer. Turning saving off leaves saved chats in place. |

**Keep chat history** defaults to **Forever**. Choose **1 year** (365 days), **90 days**, or **30 days** to remove old conversations automatically. The clock starts at the last message or draft change. After confirmation, cleanup runs immediately, at startup, and daily while the plugin runs. It still applies to saved chats in Session only mode. Removing a chat also removes its Undo and Redo actions. Edits stay in the note.

**Using Syncthing or another vault sync tool?** Each computer starts in Session only mode. Enable saving separately on each one. Signing in to ChatGPT does not transfer history. With saving enabled, settings show storage usage and **Open history folder**.

**Existing chats from earlier versions** remain encrypted in `history.enc` in the plugin folder. This version leaves that file untouched and starts a separate history. Before upgrading, copy any conversations you need from the original computer. Vault sync may still copy the old file.

<details>
<summary>Find chats or clear all history</summary>

Choose **Clear chat history** in vault settings or **Gear → Help → Clear chat history**. Confirm to remove current and saved chats, drafts, and edit cards for this vault on this device. Note edits, settings, sign-in, other devices, backups, and provider records are unaffected.

| Previous chats | Clear history |
| --- | --- |
| <a href="docs/screenshots/previous-chats.webp"><img src="docs/screenshots/previous-chats.webp" width="300" alt="Three sample conversations with the option to show all vault chats."></a> | <a href="docs/screenshots/clear-history.webp"><img src="docs/screenshots/clear-history.webp" width="420" alt="Confirmation that clearing chat history keeps edits already made to notes."></a> |

</details>

[Back to features](#features)

## How requests work

The plugin runs in Obsidian Desktop with its own sign-in helper. No local Codex installation, Microsoft Word, separate server, or database is required.

1. **Obsidian sends context.** Your prompt travels with the open note’s vault-relative path and full Markdown, selection, previous turns (including edits), attachments, custom instructions, and active skills. The rest of the vault stays local.
2. **OpenAI streams the reply** and any public reasoning summary. The model can cite passages, propose edits, and search when enabled.
3. **Obsidian checks each edit** against the note version and selection. Targeted passages must be unique and separate. Approved changes apply together. The plugin tracks later edits for links, Undo, and Redo.

<details>
<summary>How Markdown and links are handled</summary>

The plugin asks the model to preserve properties, links, embeds, tags, and callouts. It displays remote Markdown images as text and limits external links to HTTP and HTTPS.

</details>

### API endpoints

<details>
<summary>See network requests, authentication, and website icons</summary>

| Purpose | Request |
| --- | --- |
| Sign-in | A separate account process bundled in `main.js` opens `auth.openai.com` in your browser. OAuth uses PKCE, a temporary callback on `127.0.0.1`, and a random host identifier. |
| Available models | `GET https://api.openai.com/v1/models` for the selected connection |
| Chat, edits, search, suggestions | `POST https://api.openai.com/v1/responses` with a plan token or API key. Attachments travel with the request. |
| Dictation | `POST https://api.openai.com/v1/audio/transcriptions` with the recording and API project key |
| Website icons | `icons.duckduckgo.com` receives the displayed hostname without the page path or referrer. |

</details>

## Security and storage

**Session only** controls local history. Requests still go to OpenAI. The plugin sets `store: false` on Responses requests, which doesn’t guarantee zero retention. See [API data controls](https://developers.openai.com/api/docs/guides/your-data) and [ChatGPT connection terms](https://developers.openai.com/siwc/token-sharing-open-source).

### Local files and keys

The plugin uses local files and Obsidian’s keychain. There’s no SQL or plugin-operated cloud database. Check what your backup and sync tools include.

- **Note picker** — Typing `@` searches Markdown file paths locally. The picker reads the active note’s headings and sends an attached note’s contents only with your message.
- **Clipboard** — Copy buttons write the selected reply or code to your clipboard. The plugin never reads the clipboard in the background.
- **Desktop file access** — The plugin uses Node.js to encrypt sign-in data and optional chat history outside the vault so vault sync won't copy them to other devices. Electron opens the OpenAI authorization page and the local history folder when requested.

| Location | Contents |
| --- | --- |
| `data.json` | **Plaintext** settings, model choices, custom instructions, and skills. If you link an API key, this file records only the name of its Obsidian keychain entry. |
| Local history folder | **AES-256-GCM** encrypts each conversation and draft in a separate file. The encrypted index stores titles, draft previews, note paths, chat preferences, passage links, and the latest reversible edits. The sidebar loads transcripts as you open them. Replies and edits can contain note text. |
| Obsidian local storage | The history folder ID, saving mode, and retention period for each vault on this device. |
| Window session storage | With saving enabled, pending drafts and passage positions stay encrypted across an Obsidian reload. The plugin removes the temporary copy when it reads it back. |
| Obsidian keychain | The optional API key itself and separate encryption keys for history and ChatGPT credentials. Internal keys can’t serve as API keys. |
| Markdown notes | Edits become ordinary note text. History encryption covers only chat data. |

Keep passwords and API keys out of notes, prompts, custom instructions, and skills. The plugin treats anything you paste there as ordinary text.

`data.json` lives in `.obsidian/plugins/sidebar-chat/` by default. Each vault gets a randomly named folder under the following location.

| System | History location |
| --- | --- |
| Windows | `%LOCALAPPDATA%\Sidebar Chat\history\` |
| macOS | `~/Library/Application Support/Sidebar Chat/history/` |
| Linux | `$XDG_DATA_HOME/sidebar-chat/history/` or `~/.local/share/sidebar-chat/history/` |

A vault backup excludes this history. An unlocked Obsidian session with the matching key can read saved chats. Copying the files alone leaves the key behind. Use **Clear chat history** before uninstalling if you want the local files removed.

<details>
<summary>Where ChatGPT sign-in data lives</summary>

Outside the vault, `.config/sidebar-chat/<installation-id>/` in your home directory contains encrypted credentials in `chatgpt-auth.json` and a generated host ID in `chatgpt-host.json`. Obsidian local storage holds the installation ID.

</details>

## Troubleshooting

| Problem | Try this |
| --- | --- |
| Plugin missing | Check the [folder layout](#install), refresh **Community plugins**, and enable **Sidebar Chat** on Desktop. |
| Sign-in pending or no models | Finish browser authorization. Check **Connection**, then **Load available models**. For API access, check your keychain entry and project permissions. |
| No web sources | Check [Web search](#web-search) and model support. The model decides whether to search. |
| Microphone disabled | Choose a connection with API access and allow microphone use. |
| Stale edit, missing Undo, or crossed-out link | Check the [passage](#passage-links-after-edits) and request a fresh edit or citation. |
| Missing history key or unreadable file | Copy session-only chats before reloading. Restore the matching local history files and Obsidian keychain together. |
| History won’t save | Keep the session open, copy unsaved messages, and check free space and permissions in the local history folder. |

### “Plugin no longer active” after syncing

Obsidian saves open tabs separately from the list of enabled plugins. If a sync conflict leaves the `sidebar-chat-view` tab open with Sidebar Chat disabled, turn it back on in **Settings → Community plugins**. If needed, reopen it with **Sidebar Chat: Open chat** from the command palette.

To keep plugin switches local with Syncthing, add `/.obsidian/community-plugins.json` to [Ignore Patterns](https://docs.syncthing.net/users/ignoring.html) on each device you want to protect. This assumes the vault is the sync root and uses the default configuration folder. The rule covers **all community plugin switches**. Notes, plugin files, and plugin settings still sync.

## Changelog

### 1.0.4

**Requires Obsidian Desktop 1.11.5 or later** for encrypted key storage.

- With **Save on this device** enabled, closing or reloading Obsidian right after typing now keeps the last words of your draft. **Session only** still clears chats when you quit or reload.
- Passage links and Undo or Redo stay available after you edit elsewhere in the note and immediately reload. Undo preserves your unrelated changes.
- Follow-up suggestions now scroll with the reply. Click **×** or start typing to dismiss them.
- Cancelling dictation or choosing the open note with `@` now shows a brief message that clears after two seconds.
- Open **Documentation and support** in Sidebar Chat settings for the GitHub guide and issue tracker. The [troubleshooting guide](https://github.com/jspann21/sidebar-chat#troubleshooting) also explains how to restore a tab disabled by a vault sync conflict.

### 1.0.3

**Sync your notes and keep chats on each computer.** If you sync your vault with Syncthing, Obsidian Sync, or another tool, you can now save chats on your laptop without needing your desktop’s encryption key. New chat files live outside the vault. Clearing chats on one computer leaves the other computer’s history alone.

**Before updating**, copy any older chats you want to keep from the computer where you saved them. This version starts fresh and leaves the old encrypted `history.enc` file untouched. Your sync tool may still copy that old file.

- Choose **Settings → Sidebar Chat → Chat history → Save on this device** on each computer. **Session only** is the default.
- Keep saved chats **Forever** by default, or confirm automatic deletion after **1 year**, **90 days**, or **30 days** since the last message or draft change.
- Check storage usage and open the history folder from settings. Each chat has its own encrypted file, so saving a draft no longer rewrites every conversation.
- Reopen a saved chat to use its passage links and Undo or Redo for the latest eligible edit. Unrelated typing stays in place.

### 1.0.2

Obsidian installs the three plugin files directly. The manual ZIP is available separately from the installation guide.

### 1.0.1

Added a guide to reporting problems, testing changes, and contributing to Sidebar Chat.

### 1.0.0

The first release brought ChatGPT to the Obsidian sidebar with note questions, web search, passage links, and reviewable edits.

## Credits and licensing

Created by [@jspann21](https://github.com/jspann21). The original Sidebar Chat code is [MIT licensed](LICENSE). Keep its copyright and license notice with copies and substantial portions.

**The bundled sign-in kit is restricted to noncommercial purposes.** The [OpenAI DevKit license](vendor/siwc/LICENSE) applies to the kit and our changes to it. The MIT license does not extend to those components. The distributed plugin includes both licenses and [third-party notices](THIRD-PARTY-NOTICES.txt) in `main.js`. See also the [DevKit dependency notices](vendor/siwc/THIRD_PARTY_NOTICES.md).

## Build from source

With Node.js and npm installed, run these commands in the repository.

```bash
npm ci
npm run build
```

The build checks types and bundles the sidebar and its isolated account process into `main.js`. Install it alongside `manifest.json` and `styles.css`. Run `npm run lint` for Obsidian’s plugin checks.

### Build a release ZIP

- **Locally** run `python scripts/package.py` with Python 3 after the build.
- **On GitHub** open **Actions → Build plugin → Run workflow** to build and download `sidebar-chat.zip` without publishing.
- **To publish a release** update `manifest.json` and add a matching version heading such as `### 1.0.3` under [Changelog](#changelog). Commit both changes and push the matching tag. GitHub Actions uses that entry for the release notes, publishes `main.js`, `manifest.json`, and `styles.css` for Obsidian, then deploys the verified ZIP to GitHub Pages.

[Back to features](#features) · [Install](#install) · [Settings](#settings) · [Security and storage](#security-and-storage)
