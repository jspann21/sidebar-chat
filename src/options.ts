import {getFrontMatterInfo, Modal, Notice, parseYaml, SecretComponent, Setting} from 'obsidian';
import type ChatPlugin from './main';
import {connectionLabels, modelLabel, type Connection, type Settings} from './state';
import {button, dialog, icon, openThemedModal, type SidebarPanel} from './ui';

export interface PreferenceRow {
  name: string;
  desc?: string;
  aliases?: string[];
  render?: (row: Setting) => void;
}

// Dialogs and pre-1.13 settings tabs share the same controls as settings search.
export function renderRows(body: HTMLElement, rows: PreferenceRow[]) {
  for (const item of rows) {
    const row = new Setting(body).setName(item.name);
    if (item.desc) row.setDesc(item.desc);
    item.render?.(row);
  }
}

function keyPicker(plugin: ChatPlugin, linkToBilling = false): PreferenceRow {
  return {
    name: 'OpenAI API key',
    desc: plugin.preferences.connection === 'plan'
      ? 'Optional for dictation. Chat and web search use your ChatGPT plan.'
      : 'Choose a secret from Obsidian keychain. API requests are billed to its project.',
    render(row) {
      row.settingEl.addClass('cg-stacked-control');
      if (linkToBilling) usageLink(row.descEl, 'Manage API usage ↗', 'https://platform.openai.com/usage');
      const picker = new SecretComponent(plugin.app, row.controlEl).setValue(plugin.preferences.secret);
      picker.onChange(id => {
        try { plugin.setApiSecret(id ?? ''); }
        catch (error) {
          picker.setValue(plugin.preferences.secret);
          new Notice((error as Error).message);
        }
      });
    },
  };
}
function usageLink(parent: HTMLElement, text: string, href: string) {
  parent.createDiv({cls: 'cg-account-link'}).createEl('a', {
    text, href, attr: {target: '_blank', rel: 'noopener noreferrer'},
  });
}
export function accountSettings(plugin: ChatPlugin): PreferenceRow[] {
  const account = plugin.account, mode = plugin.preferences.connection;
  const rows: PreferenceRow[] = [{
    name: 'Connection', desc: 'Applies to new messages and replies in every chat in this vault.',
    render(row) {
      row.settingEl.addClass('cg-stacked-control');
      row.addDropdown(d => d.addOptions(connectionLabels).setValue(mode).onChange(value => plugin.setConnection(value as Connection)));
    },
  }];
  if (mode !== 'api') rows.push({
    name: 'ChatGPT account', aliases: ['Sign in', 'Sign out', 'Usage'],
    render(row) {
      const session = account.session;
      const perform = async (action: () => Promise<unknown>) => {
        try { await action(); } catch (e) { new Notice(e instanceof Error ? e.message : 'ChatGPT connection failed.'); }
      };
      if (session.sharing) row.setDesc(session.identity?.email ?? 'ChatGPT plan connected');
      else if (session.status === 'connecting') {
        row.setDesc('Complete sign-in in your browser.').addButton(b => b.setButtonText('Cancel').onClick(() => account.cancelLogin()));
      } else {
        row.setDesc(session.error?.message ?? 'Use your eligible ChatGPT plan for chat and note edits.').addButton(b =>
          b.setButtonText('Continue with ChatGPT').setCta().onClick(() => perform(() => plugin.signIn())));
      }
      if (session.sharing || session.status === 'connected' || session.status === 'reauth_required')
        row.addButton(b => b.setButtonText('Sign out').onClick(() => perform(() => account.logout())));
      if (session.status === 'connected') usageLink(row.descEl, 'Manage ChatGPT usage ↗', 'https://chatgpt.com/settings/usage');
    },
  });
  if (mode !== 'plan-only') rows.push(keyPicker(plugin, true));
  return rows;
}
export function modelSettings(plugin: ChatPlugin): PreferenceRow[] {
  const prefs = plugin.preferences;
  const plan = prefs.connection !== 'api';
  const chat = plan ? 'planModel' : 'model';
  const starter = plan ? 'planStarterModel' : 'apiStarterModel';
  const changed = () => { plugin.refresh(); void plugin.save(); };
  const dropdown = (row: Setting, key: typeof chat | typeof starter, empty: string) => {
    row.settingEl.addClass('cg-stacked-control');
    row.addDropdown(menu => {
      const selected = prefs[key], choices = plugin.modelChoices;
      menu.addOption('', empty);
      for (const model of choices) menu.addOption(model.slug, modelLabel(model.slug, model.displayName));
      if (selected && !choices.some(m => m.slug === selected))
        menu.addOption(selected, modelLabel(selected) + (choices.length ? ' (unavailable)' : ''));
      menu.setValue(selected);
      menu.onChange(value => { prefs[key] = value; changed(); });
    });
  };
  return [{
    name: 'Default chat model',
    desc: 'Load models for this connection, then choose a vault default or pick a model in each chat.',
    render(row) {
      dropdown(row, chat, 'Choose in chat');
      row.addButton(button => button.setButtonText('Load models').onClick(async () => {
        const connection = prefs.connection, secret = prefs.secret, profile = plugin.account.session.profileId;
        button.setDisabled(true);
        try {
          if (plan) await plugin.account.catalog(true);
          else await plugin.projectModels(plugin.key, true);
          if (prefs.connection !== connection || prefs.secret !== secret || plugin.account.session.profileId !== profile) return;
          plugin.modelsChanged();
        } catch {
          if (row.settingEl.isConnected) new Notice('Could not load models for this connection. Check sign-in or API key.');
        } finally { button.setDisabled(false); }
      }));
    },
  }, {
    name: 'Starter prompt suggestions',
    desc: plan
      ? 'Send an excerpt of the active note before the first message. Uses your ChatGPT plan limits without a hard output cap.'
      : 'Send an excerpt of the active note before the first message. Uses your API project and may incur charges.',
    render(row) {
      row.addToggle(t => t.setValue(prefs.starterSuggestions === true).onChange(value => { prefs.starterSuggestions = value; changed(); }));
    },
  }, {
    name: 'Starter suggestion model',
    desc: 'The first time starters run, the sidebar saves the newest available Luna. Choose a different model here. If the saved model is unavailable, starters pause.',
    render: row => dropdown(row, starter, 'Newest Luna on first use'),
  }, {
    name: 'Follow-up prompt suggestions',
    desc: 'Ask the reply model for a few optional ideas in the same response. No additional request is needed. Suggestions use extra output tokens.',
    render(row) {
      row.addToggle(t => t.setValue(prefs.followupSuggestions === true).onChange(value => { prefs.followupSuggestions = value; changed(); }));
    },
  }];
}
export function credentials(plugin: ChatPlugin, refreshModels?: () => void) {
  const render = (body: HTMLElement) => {
    body.empty(); renderRows(body, accountSettings(plugin));
    if (refreshModels) button(body, 'Load available models', refreshModels);
  };
  dialog(plugin, 'Account settings', (body, modal) => {
    render(body);
    const session = plugin.account.subscribe(() => render(body));
    const connection = plugin.onConnectionChange(() => render(body));
    modal.onClose = () => { session(); connection(); };
  });
}
export function dictationKey(plugin: ChatPlugin, signal: AbortSignal): Promise<string> {
  if (plugin.preferences.connection === 'plan-only') return Promise.reject(new Error('Dictation requires API access in Account settings.'));
  return new Promise((resolve, reject) => {
    const modal = new Modal(plugin.app);
    modal.setTitle('Use API billing for dictation?');
    modal.contentEl.createEl('p', {text: 'Use your OpenAI API project for this request? Your normal chat connection stays selected.'});
    renderRows(modal.contentEl, [keyPicker(plugin)]);
    let key = '';
    const close = () => modal.close();
    const actions = modal.contentEl.createDiv({cls: 'cg-dialog-actions'});
    button(actions, 'Cancel', close);
    button(actions, 'Use API key for this request', () => {
      try { key = plugin.key; close(); } catch (e) { new Notice((e as Error).message); }
    }, undefined, 'mod-cta');
    modal.onClose = () => { signal.removeEventListener('abort', close); if (key) resolve(key); else reject(new Error('API request cancelled.')); };
    if (signal.aborted) { reject(new Error('Request cancelled.')); return; }
    signal.addEventListener('abort', close, {once: true}); openThemedModal(plugin, modal);
  });
}
export function instructions(plugin: ChatPlugin, {body, footer, close}: SidebarPanel) {
  const limit = 8_000;
  body.addClass('cg-instructions-body');
  body.createEl('p', {cls: 'cg-panel-description', text: 'Set preferences for how ChatGPT writes and formats replies in this vault.'});
  body.createEl('p', {cls: 'cg-instructions-note', text: 'Changes apply to messages you send after saving.'});
  const countId = 'cg-instructions-' + crypto.randomUUID();
  const field = body.createEl('textarea', {cls: 'cg-field cg-instructions', attr: {
    'aria-label': 'Custom instructions', 'aria-describedby': countId,
    placeholder: 'How should ChatGPT work with your notes?', rows: '14',
  }});
  const original = field.value = plugin.preferences.instructions;
  const count = footer.createSpan({cls: 'cg-panel-count', attr: {id: countId}});
  const clear = button(footer, 'Clear', () => {
    field.value = '';
    update();
    field.focus();
  });
  const save = button(footer, 'Save', () => {
    if (field.value.length > limit) return;
    plugin.preferences.instructions = field.value.trim();
    void plugin.save();
    close();
  }, undefined, 'cg-action');
  function update() {
    const overLimit = field.value.length > limit;
    count.setText(field.value.length.toLocaleString() + ' / ' + limit.toLocaleString() + (overLimit ? ' · Over limit' : ''));
    field.setAttribute('aria-invalid', String(overLimit));
    clear.disabled = !field.value;
    save.disabled = overLimit || field.value.trim() === original;
  }
  field.addEventListener('input', update);
  update();
}
export function skills(plugin: ChatPlugin, {body, footer, header}: SidebarPanel, selected: Set<string>, changed: () => void) {
  let back: HTMLButtonElement | undefined;
  function editSkill(skill?: Settings['skills'][number]) {
    body.empty(); footer.empty();
    footer.addClass('cg-stacked-actions');
    back = button(header, 'Back to skills', () => showSkills(true), 'chevron-left', 'cg-skill-back');
    header.prepend(back);
    const intro = body.createDiv({cls: 'cg-skill-intro'});
    icon(intro.createSpan({cls: 'cg-skill-emblem'}), 'layers-3');
    const action = skill ? 'Edit skill' : 'Create skill';
    intro.createEl('h3', {text: action});
    intro.createEl('p', {cls: 'cg-panel-description', text: 'Save a set of instructions you can reuse in any chat in this vault.'});
    const name = body.createEl('label', {text: 'Name'}).createEl('input', {
      cls: 'cg-field', type: 'text', placeholder: 'Document review style',
    });
    const description = body.createEl('label', {text: 'Description'}).createEl('textarea', {
      cls: 'cg-field', attr: {rows: '2', placeholder: 'When should this skill be used?'},
    });
    const field = body.createEl('label', {text: 'Instructions'}).createEl('textarea', {
      cls: 'cg-field', attr: {rows: '6', placeholder: '# Instructions for ChatGPT'},
    });
    name.value = skill?.name ?? '';
    name.readOnly = !!skill;
    description.value = skill?.description ?? '';
    field.value = skill?.instructions ?? '';
    const feedback = body.createDiv({cls: 'cg-form-message', attr: {role: 'status'}});
    const file = footer.createEl('input', {type: 'file', attr: {accept: '.md,text/markdown', hidden: ''}});
    button(footer, 'Upload skill file', () => file.click(), undefined, 'cg-outline');
    file.onchange = async () => {
      const picked = file.files?.[0];
      file.value = '';
      if (!picked) return;
      try {
        if (!/\.md$/i.test(picked.name)) throw new Error('Choose a Markdown skill file.');
        const text = (await picked.text()).replace(/^\uFEFF/, '');
        if (!file.isConnected) return;
        const {exists, frontmatter, contentStart} = getFrontMatterInfo(text);
        const info = exists ? parseYaml(frontmatter) as {name?: unknown; description?: unknown} | null : null;
        const instructions = text.slice(contentStart).trim();
        if (!instructions) throw new Error('The file has no skill instructions.');
        if (!skill) name.value = typeof info?.name === 'string' ? info.name : picked.name.replace(/\.md$/i, '');
        description.value = typeof info?.description === 'string' ? info.description : '';
        field.value = instructions;
        feedback.empty();
        update();
        field.focus();
      } catch (error) {
        if (file.isConnected) feedback.setText(error instanceof Error ? error.message : 'Could not read this skill file.');
      }
    };
    const save = button(footer, skill ? 'Save skill' : action, () => {
      const title = name.value.trim();
      const instructions = field.value.trim();
      if (!title || !instructions) return;
      if (!skill && plugin.preferences.skills.some(item => item.name.toLowerCase() === title.toLowerCase())) {
        feedback.setText('A skill with this name already exists.');
        name.focus();
        return;
      }
      if (skill) {
        skill.instructions = instructions;
        skill.description = description.value.trim();
      } else {
        plugin.preferences.skills.push({name: title, description: description.value.trim(), instructions});
        selected.add(title);
      }
      changed();
      showSkills(true);
    }, undefined, 'cg-action');
    const update = () => { save.disabled = !name.value.trim() || !field.value.trim(); };
    name.addEventListener('input', update);
    field.addEventListener('input', update);
    update();
    back.focus();
  }
  function showSkills(focus = false) {
    body.empty(); footer.empty();
    footer.removeClass('cg-stacked-actions');
    back?.remove(); back = undefined;
    body.createEl('p', {cls: 'cg-panel-description', text: 'Give ChatGPT reusable instructions for tasks you do often.'});
    const searchBox = body.createDiv({cls: 'cg-skill-search'});
    icon(searchBox, 'search');
    const search = searchBox.createEl('input', {type: 'search', cls: 'cg-field', attr: {
      'aria-label': 'Search skills', placeholder: 'Search skills',
    }});
    const create = button(body, 'Create new skill', () => editSkill(), 'plus', 'cg-skill-create');
    create.createSpan({text: 'Create new skill'});
    body.createEl('h3', {text: 'Saved skills', cls: 'cg-list-heading'});
    const list = body.createDiv({cls: 'cg-panel-list'});
    function renderSkills() {
      list.empty();
      const query = search.value.trim().toLocaleLowerCase();
      const matches = plugin.preferences.skills.filter(skill =>
        [skill.name, skill.description ?? ''].some(text => text.toLocaleLowerCase().includes(query)));
      if (!matches.length) list.createEl('p', {cls: 'cg-library-empty', text: query ? 'No matching skills.' : 'Create a skill to start your library.'});
      for (const skill of matches) {
        const row = new Setting(list).setName(skill.name).setDesc(skill.description || skill.instructions);
        row.settingEl.addClass('cg-skill-row');
        row.settingEl.prepend(icon(row.settingEl, 'layers-3'));
        row.addToggle(t => t.setTooltip('Use ' + skill.name + ' in this chat').setValue(selected.has(skill.name)).onChange(enabled => {
          if (enabled) selected.add(skill.name); else selected.delete(skill.name);
          changed();
        }));
        row.addExtraButton(b => b.setIcon('pencil').setTooltip('Edit ' + skill.name).onClick(() => editSkill(skill)));
        row.addExtraButton(b => b.setIcon('trash-2').setTooltip('Remove ' + skill.name).onClick(() => {
          plugin.preferences.skills = plugin.preferences.skills.filter(s => s !== skill);
          for (const chat of plugin.data.chats) chat.skills = chat.skills?.filter(name => name !== skill.name);
          selected.delete(skill.name);
          changed();
          renderSkills();
          search.focus();
        }));
      }
    }
    search.addEventListener('input', renderSkills);
    renderSkills();
    if (focus) create.focus();
  }
  body.addClass('cg-skills-body');
  body.parentElement?.addClass('cg-skills-panel');
  showSkills();
}
export const helpRows: PreferenceRow[] = [
  {name: 'Using the sidebar', render(row) {
    row.setHeading();
    row.settingEl.addClass('cg-help');
    row.settingEl.tabIndex = -1;
  }},
  {name: 'Start a chat', desc: 'Choose a model below the draft or set a default in plugin settings. Open a Markdown note, highlight a passage, then ask a question or describe an edit. Type @ to attach another note.'},
  {name: 'What gets sent', desc: 'Each message includes the open note, your selection, the chat transcript, and attached sources. OpenAI transcribes voice clips.'},
  {name: 'Save conversations', desc: 'Chats stay in memory by default. Choose Save on this device under Chat history to keep encrypted chats outside the vault. Set how long to keep them on each device.'},
  {name: 'Review edits', desc: 'Turn off Apply edits automatically to review each proposal. You can allow edits for the vault or the current chat, or deny a proposal. Undo and Redo work for the latest chat edit in each note. Typing elsewhere is fine. Editing a passage in that change removes both actions.'},
  {name: 'API access', desc: 'Dictation requires a connection that allows API billing.',
    render: row => usageLink(row.descEl, 'OpenAI API documentation ↗', 'https://developers.openai.com/api/docs')},
  {name: 'Documentation and support', aliases: ['GitHub', 'Report an issue'],
    desc: 'Read the guide, check releases, or report an issue.',
    render: row => usageLink(row.descEl, 'Sidebar Chat on GitHub ↗', 'https://github.com/jspann21/sidebar-chat')},
];

export function clearHistoryPanel(plugin: ChatPlugin, {body, footer, close}: SidebarPanel) {
  body.createEl('p', {cls: 'cg-panel-description', text: 'This permanently removes chats for this vault on this device. Edits to notes and chats on other devices will stay.'});
  addClearActions(plugin, footer, close);
}
export function confirmClearHistory(plugin: ChatPlugin) {
  return dialog(plugin, 'Clear all chat history?', (body, modal) => {
    body.createEl('p', {text: 'This permanently removes chats for this vault on this device. Edits to notes and chats on other devices will stay.'});
    addClearActions(plugin, body.createDiv(), () => modal.close());
  });
}
function addClearActions(plugin: ChatPlugin, actions: HTMLElement, close: () => void) {
  actions.addClass('cg-stacked-actions');
  button(actions, 'Clear history', () => {
    close();
    void plugin.clearHistory().then(() => new Notice('Chat history cleared.'), () => {});
  }, undefined, 'cg-danger');
  button(actions, 'Cancel', close, undefined, 'cg-outline');
}
