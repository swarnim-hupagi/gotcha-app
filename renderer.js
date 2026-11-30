(function () {
  'use strict';

  const D = window.DateUtils;
  const L = window.LogicUtils;
  const $ = (id) => document.getElementById(id);

  const KEYS = {
    tasks: 'gotcha.tasks.v1',
    categories: 'gotcha.categories.v1',
    settings: 'gotcha.settings.v1',
    history: 'gotcha.history.v1'
  };

  const LEGACY_KEYS = {
    tasks: 'remindly.tasks.v1',
    categories: 'remindly.categories.v1',
    settings: 'remindly.settings.v1',
    history: 'remindly.history.v1'
  };

  const SYNC_FILE = 'gotcha-sync.json';
  const BACKUP_PREFIX = 'gotcha-backup-';

  const DEFAULT_CATEGORIES = [
    { id: 'work', name: 'Work', color: '#6ea8fe' },
    { id: 'personal', name: 'Personal', color: '#b197fc' },
    { id: 'health', name: 'Health', color: '#4dd4a8' },
    { id: 'errands', name: 'Errands', color: '#ffc078' },
    { id: 'other', name: 'Other', color: '#9aa8bd' }
  ];

  const PALETTE = ['#6ea8fe', '#b197fc', '#4dd4a8', '#ffc078', '#ff8fa3', '#5ad1e8', '#a3e635', '#f5a3ff'];
  const PRIORITY_ORDER = { high: 0, medium: 1, low: 2 };

  function load(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : fallback;
    } catch (_error) {
      return fallback;
    }
  }

  function loadMigrated(name, fallback) {
    const current = load(KEYS[name], null);
    if (current !== null) return current;
    const legacy = load(LEGACY_KEYS[name], null);
    if (legacy !== null) {
      localStorage.setItem(KEYS[name], JSON.stringify(legacy));
      localStorage.removeItem(LEGACY_KEYS[name]);
      return legacy;
    }
    return fallback;
  }

  let settings = L.normalizeSettings(loadMigrated('settings', {}));
  const storedTasks = loadMigrated('tasks', []);
  let tasks = (Array.isArray(storedTasks) ? storedTasks : []).map((t) => L.normalizeTask(t, settings.leadMinutes));
  let categories = loadMigrated('categories', DEFAULT_CATEGORIES);
  if (!Array.isArray(categories) || !categories.length) categories = DEFAULT_CATEGORIES.slice();
  categories = categories.map((c) => ({
    id: String(c.id || uid()),
    name: String(c.name || 'Category'),
    color: String(c.color || PALETTE[0])
  }));
  let history = loadMigrated('history', []);
  if (!Array.isArray(history)) history = [];

  const ui = { filter: 'today', category: null, tag: null, search: '', expanded: new Set() };
  const isWeb = !window.desktop;
  if (isWeb) document.documentElement.classList.add('web-app');
  let editingId = null;
  let subtaskDraft = [];
  let syncTimer = null;
  let lastSyncedPayload = null;
  let deferredInstallPrompt = null;
  let dragId = null;

  function uid() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
    return `t-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function scheduleSync() {
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => { pushSync(); }, 1200);
  }

  function saveTasks() { localStorage.setItem(KEYS.tasks, JSON.stringify(tasks)); scheduleSync(); }
  function saveCategories() { localStorage.setItem(KEYS.categories, JSON.stringify(categories)); scheduleSync(); }
  function saveSettings() { localStorage.setItem(KEYS.settings, JSON.stringify(settings)); scheduleSync(); }
  function saveSettingsOnly() { localStorage.setItem(KEYS.settings, JSON.stringify(settings)); }
  function saveHistory() { localStorage.setItem(KEYS.history, JSON.stringify(history)); }

  function categoryFor(id) { return categories.find((c) => c.id === id) || null; }
  function activeTasks() { return tasks.filter((t) => !t.completedAt); }
  function dueTime(task) { return task.dueAt ? new Date(task.dueAt).getTime() : Infinity; }

  function syncFilePath() {
    const folder = String(settings.sync.folder || '').replace(/[\\/]+$/, '');
    return folder ? `${folder}/${SYNC_FILE}` : '';
  }

  function buildPayload() {
    return { version: 2, updatedAt: new Date().toISOString(), tasks, categories, settings };
  }

  function setSyncStatus(text) {
    const el = $('sync-status');
    if (el) el.textContent = text;
  }

  async function pushSync(manual) {
    if (!window.desktop || !settings.sync.enabled || !syncFilePath()) {
      if (manual) showToast('Sync unavailable', 'Choose a sync folder in Settings first.');
      return;
    }
    const payload = buildPayload();
    const content = JSON.stringify(payload);
    try {
      await window.desktop.writeFile(syncFilePath(), content);
      lastSyncedPayload = content;
      settings.lastSyncAt = payload.updatedAt;
      saveSettingsOnly();
      setSyncStatus(`Last synced ${D.formatTime(payload.updatedAt)}.`);
      if (manual) showToast('Synced', 'Your tasks were written to the sync folder.');
    } catch (error) {
      setSyncStatus(`Sync failed: ${error.message}`);
      if (manual) showToast('Sync failed', error.message);
    }
  }

  function applyIncomingSync(content) {
    let data;
    try { data = JSON.parse(content); } catch (_error) { return; }
    if (!data || !Array.isArray(data.tasks)) return;
    if (!L.shouldApplyIncoming(settings.lastSyncAt, data.updatedAt)) return;
    tasks = data.tasks.map((t) => L.normalizeTask(t, settings.leadMinutes));
    if (Array.isArray(data.categories) && data.categories.length) categories = data.categories;
    const incomingSettings = Object.assign({}, data.settings || {});
    incomingSettings.sync = settings.sync;
    incomingSettings.autoBackup = settings.autoBackup;
    settings = L.normalizeSettings(incomingSettings);
    localStorage.setItem(KEYS.tasks, JSON.stringify(tasks));
    localStorage.setItem(KEYS.categories, JSON.stringify(categories));
    saveSettingsOnly();
    lastSyncedPayload = content;
    populateSettings();
    renderAll();
    showToast('Synced from another device', `${tasks.length} tasks loaded.`);
  }

  async function writeBackup(manual) {
    if (!window.desktop || !settings.autoBackup.folder) {
      if (manual) showToast('Backup unavailable', 'Choose a backup folder in Settings first.');
      return;
    }
    const now = new Date();
    const stamp = `${now.toISOString().slice(0, 10)}-${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}`;
    const folder = String(settings.autoBackup.folder).replace(/[\\/]+$/, '');
    const file = `${folder}/${BACKUP_PREFIX}${stamp}.json`;
    try {
      await window.desktop.writeFile(file, JSON.stringify(buildPayload(), null, 2));
      settings.lastBackupDate = now.toISOString().slice(0, 10);
      saveSettingsOnly();
      if (manual) showToast('Backup created', file.split('/').pop());
    } catch (error) {
      if (manual) showToast('Backup failed', error.message);
    }
  }

  function maybeAutoBackup() {
    if (!settings.autoBackup.enabled || !settings.autoBackup.folder) return;
    if (settings.lastBackupDate === new Date().toISOString().slice(0, 10)) return;
    writeBackup(false);
  }

  async function chooseFolder(kind) {
    if (!window.desktop || !window.desktop.chooseFolder) {
      showToast('Desktop only', 'Folder backup and sync need the desktop app.');
      return;
    }
    const folder = await window.desktop.chooseFolder();
    if (!folder) return;
    if (kind === 'backup') {
      settings.autoBackup.folder = folder;
      settings.autoBackup.enabled = true;
      saveSettings();
      await writeBackup(false);
    } else {
      settings.sync.folder = folder;
      settings.sync.enabled = true;
      saveSettings();
      await pushSync(false);
      await window.desktop.watchFile(syncFilePath());
      setSyncStatus(`Watching ${folder}`);
    }
    populateSettings();
  }

  function sortTasks(list) {
    return list.slice().sort((a, b) => {
      if (ui.filter === 'completed') {
        return new Date(b.completedAt || b.updatedAt || 0) - new Date(a.completedAt || a.updatedAt || 0);
      }
      if (settings.sortMode === 'manual') return (Number(a.order) || 0) - (Number(b.order) || 0);
      if (settings.sortMode === 'priority') {
        const byPriority = PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority];
        if (byPriority !== 0) return byPriority;
      }
      return dueTime(a) - dueTime(b);
    });
  }

  function getVisibleTasks() {
    const now = new Date();
    let list = tasks.slice();
    if (ui.filter === 'completed') {
      list = list.filter((t) => t.completedAt);
    } else {
      list = list.filter((t) => !t.completedAt);
      if (ui.filter === 'today') {
        list = list.filter((t) => t.dueAt && (new Date(t.dueAt) <= now || D.sameDay(t.dueAt, now)));
      } else if (ui.filter === 'upcoming') {
        list = list.filter((t) => t.dueAt && new Date(t.dueAt) > D.addDays(now, 1));
      }
    }
    if (ui.category) list = list.filter((t) => t.category === ui.category);
    if (ui.tag) list = list.filter((t) => Array.isArray(t.tags) && t.tags.includes(ui.tag));
    if (ui.search) {
      const query = ui.search.toLowerCase();
      list = list.filter((t) =>
        String(t.title).toLowerCase().includes(query) ||
        String(t.notes || '').toLowerCase().includes(query) ||
        (t.tags || []).some((tag) => tag.includes(query)) ||
        (t.subtasks || []).some((s) => String(s.title).toLowerCase().includes(query))
      );
    }
    return sortTasks(list);
  }

  function dueLabel(task) {
    if (!task.dueAt) return { text: 'No due date', cls: '' };
    const now = new Date();
    const due = new Date(task.dueAt);
    if (!task.completedAt && due < now) {
      const minutes = Math.max(1, Math.round((now - due) / 60000));
      if (minutes < 60) return { text: `Overdue by ${minutes}m`, cls: 'overdue' };
      const hours = Math.round(minutes / 60);
      if (hours < 24) return { text: `Overdue by ${hours}h`, cls: 'overdue' };
      return { text: `Overdue · ${D.formatDue(due, now)}`, cls: 'overdue' };
    }
    const minutesUntil = (due - now) / 60000;
    return { text: D.formatDue(due, now), cls: minutesUntil >= 0 && minutesUntil <= 60 ? 'soon' : '' };
  }

  function taskCardHtml(task) {
    const cat = categoryFor(task.category);
    const due = dueLabel(task);
    const isDone = Boolean(task.completedAt);
    const repeat = { daily: 'Daily', weekdays: 'Weekdays', weekly: 'Weekly', monthly: 'Monthly' }[task.recurrence];
    const progress = L.subtaskProgress(task);
    const chips = [];

    if (cat) chips.push(`<span class="chip"><span class="category-dot" style="background:${escapeHtml(cat.color)}"></span>${escapeHtml(cat.name)}</span>`);
    if (task.priority === 'high' || task.priority === 'low') {
      chips.push(`<span class="chip priority-${escapeHtml(task.priority)}">${task.priority === 'high' ? 'High priority' : 'Low priority'}</span>`);
    }
    if (repeat) chips.push(`<span class="chip" title="Repeats ${escapeHtml(repeat.toLowerCase())}">↻ ${repeat}</span>`);
    (task.tags || []).forEach((tag) => chips.push(`<span class="chip tag-chip-static">#${escapeHtml(tag)}</span>`));
    if (task.snoozeUntil && !isDone) chips.push(`<span class="chip">Snoozed until ${escapeHtml(D.formatTime(task.snoozeUntil))}</span>`);
    if ((task.history || []).length) chips.push(`<span class="chip">Done ${task.history.length}×</span>`);

    const expanded = ui.expanded.has(task.id) && progress.total > 0;
    const checklist = expanded ? `<div class="checklist">${task.subtasks.map((s) => `
      <label class="checklist-item ${s.done ? 'done' : ''}">
        <input type="checkbox" ${s.done ? 'checked' : ''} data-action="toggle-subtask" data-subtask-id="${escapeHtml(s.id)}">
        <span>${escapeHtml(s.title)}</span>
      </label>`).join('')}</div>` : '';

    return `
      <article class="task-card priority-${escapeHtml(task.priority)} ${due.cls === 'overdue' ? 'overdue' : ''} ${isDone ? 'is-done' : ''}"
               data-id="${escapeHtml(task.id)}" ${settings.sortMode === 'manual' && ui.filter !== 'completed' ? 'draggable="true"' : ''}>
        <button class="check-btn ${isDone ? 'checked' : ''}" data-action="toggle" title="${isDone ? 'Mark as not done' : 'Mark done'}" aria-label="${isDone ? 'Mark as not done' : 'Mark done'}">${isDone ? '✓' : ''}</button>
        <div class="task-main">
          <div class="task-title">${escapeHtml(task.title)}</div>
          ${task.notes ? `<div class="task-notes">${escapeHtml(task.notes)}</div>` : ''}
          <div class="task-meta">
            <span class="due-label ${due.cls}">${escapeHtml(due.text)}</span>
            ${chips.join('')}
          </div>
          ${checklist}
        </div>
        <div class="task-actions">
          ${progress.total ? `<button class="action-btn" data-action="steps" title="Show checklist">${progress.done}/${progress.total} steps</button>` : ''}
          ${!isDone && task.dueAt ? `<button class="action-btn" data-action="snooze" data-minutes="10" title="Snooze 10 minutes">Snooze</button>` : ''}
          ${!isDone && repeat ? `<button class="action-btn" data-action="skip" title="Skip this occurrence">Skip</button>` : ''}
          <button class="action-btn" data-action="edit" title="Edit task">Edit</button>
          <button class="action-btn delete" data-action="delete" title="Delete task">Delete</button>
        </div>
      </article>`;
  }

  function groupTasks(list) {
    if (settings.sortMode === 'manual' && ui.filter !== 'completed') {
      return [{ label: 'Custom order', items: list }];
    }
    if (ui.filter === 'completed') return [{ label: 'Completed', items: list }];
    const now = new Date();
    const buckets = [
      { label: 'Overdue', items: [] }, { label: 'Today', items: [] },
      { label: 'Tomorrow', items: [] }, { label: 'Later', items: [] }, { label: 'No date', items: [] }
    ];
    list.forEach((task) => {
      if (!task.dueAt) { buckets[4].items.push(task); return; }
      const due = new Date(task.dueAt);
      if (due < now) buckets[0].items.push(task);
      else if (D.sameDay(due, now)) buckets[1].items.push(task);
      else if (D.sameDay(due, D.addDays(now, 1))) buckets[2].items.push(task);
      else buckets[3].items.push(task);
    });
    return buckets.filter((bucket) => bucket.items.length);
  }

  function renderList() {
    const list = getVisibleTasks();
    const container = $('task-list');
    if (!list.length) {
      const messages = {
        today: ['Nothing due today', 'Enjoy the calm, or add a task above.'],
        upcoming: ['No upcoming tasks', 'Tasks due after tomorrow will appear here.'],
        all: ['No tasks yet', 'Use the quick add bar or the New task button.'],
        completed: ['Nothing completed yet', 'Finished tasks will show up here.']
      };
      const message = messages[ui.filter] || messages.all;
      container.innerHTML = `<div class="empty-state"><div class="empty-icon">✦</div><h3>${message[0]}</h3><p>${message[1]}</p></div>`;
      return;
    }
    container.innerHTML = groupTasks(list).map((group) => `
      <div class="task-group">
        <h2 class="group-heading">${escapeHtml(group.label)} · ${group.items.length}</h2>
        ${group.items.map(taskCardHtml).join('')}
      </div>`).join('');
  }

  function renderNav() {
    const now = new Date();
    const active = activeTasks();
    const counts = {
      today: active.filter((t) => t.dueAt && (new Date(t.dueAt) <= now || D.sameDay(t.dueAt, now))).length,
      upcoming: active.filter((t) => t.dueAt && new Date(t.dueAt) > D.addDays(now, 1)).length,
      all: active.length,
      completed: tasks.filter((t) => t.completedAt).length
    };
    Object.keys(counts).forEach((key) => { $('count-' + key).textContent = counts[key]; });
    document.querySelectorAll('.nav-item[data-filter], .mobile-tab[data-filter]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.filter === ui.filter);
    });

    $('category-list').innerHTML = categories.map((cat) => {
      const count = active.filter((t) => t.category === cat.id).length;
      return `<div class="category-item ${ui.category === cat.id ? 'active' : ''}">
        <button class="category-main" data-category="${escapeHtml(cat.id)}">
          <span class="category-dot" style="background:${escapeHtml(cat.color)}"></span>
          <span>${escapeHtml(cat.name)}</span>
        </button>
        <span class="count">${count}</span>
        <button class="category-remove" data-remove="${escapeHtml(cat.id)}" title="Delete category" aria-label="Delete ${escapeHtml(cat.name)}">×</button>
      </div>`;
    }).join('');

    const tagCounts = {};
    active.forEach((task) => (task.tags || []).forEach((tag) => { tagCounts[tag] = (tagCounts[tag] || 0) + 1; }));
    const tags = Object.keys(tagCounts).sort();
    $('tag-list').innerHTML = tags.length
      ? tags.map((tag) => `<button class="tag-chip ${ui.tag === tag ? 'active' : ''}" data-tag="${escapeHtml(tag)}">#${escapeHtml(tag)} <span>${tagCounts[tag]}</span></button>`).join('')
      : '<span class="hint">No tags yet — add them in a task.</span>';

    const titles = { today: 'Today', upcoming: 'Upcoming', all: 'All tasks', completed: 'Completed' };
    const subtitles = {
      today: `${counts.today} task${counts.today === 1 ? '' : 's'} on your plate today.`,
      upcoming: 'What is coming up next.',
      all: 'Everything you need to remember.',
      completed: `${counts.completed} task${counts.completed === 1 ? '' : 's'} checked off.`
    };
    $('view-title').textContent = titles[ui.filter];
    $('view-subtitle').textContent = subtitles[ui.filter];
  }

  function renderSummary() {
    const now = new Date();
    const active = activeTasks();
    const dueToday = active.filter((t) => t.dueAt && D.sameDay(t.dueAt, now)).length;
    const overdue = active.filter((t) => t.dueAt && new Date(t.dueAt) < now).length;
    const done = tasks.filter((t) => t.completedAt && D.sameDay(t.completedAt, now)).length;
    $('summary').innerHTML = `
      <div class="summary-card"><div class="label">Due today</div><div class="value accent-text">${dueToday} <small>task${dueToday === 1 ? '' : 's'}</small></div></div>
      <div class="summary-card"><div class="label">Overdue</div><div class="value ${overdue ? 'red-text' : ''}">${overdue} <small>task${overdue === 1 ? '' : 's'}</small></div></div>
      <div class="summary-card"><div class="label">Completed today</div><div class="value green-text">${done} <small>task${done === 1 ? '' : 's'}</small></div></div>`;

    const next = active.filter((t) => t.dueAt).sort((a, b) => dueTime(a) - dueTime(b))[0];
    const totalToday = dueToday + done;
    const percent = totalToday ? Math.round((done / totalToday) * 100) : 0;
    $('focus-panel').innerHTML = `
      <div class="focus-card">
        <div class="focus-title"><span>Next up</span><span>⏭</span></div>
        <div class="focus-value">${next ? escapeHtml(next.title) : 'Nothing scheduled'}</div>
        <div class="focus-sub">${next ? escapeHtml(D.formatDue(next.dueAt)) : 'Add a task with a due date'}</div>
      </div>
      <div class="focus-card">
        <div class="focus-title"><span>Today's progress</span><span>${percent}%</span></div>
        <div class="focus-value">${done} of ${totalToday} done</div>
        <div class="progress-track"><div class="progress-fill" style="width:${percent}%"></div></div>
      </div>`;
  }

  function renderHistoryBadge() {
    const count = Math.max(0, history.length - (Number(settings.historyViewedCount) || 0));
    const badge = $('history-badge');
    badge.textContent = count > 99 ? '99+' : count;
    badge.hidden = count === 0;
  }

  function renderAll() {
    document.documentElement.dataset.theme = settings.theme || 'dark';
    document.documentElement.dataset.density = settings.density || 'comfortable';
    renderNav();
    renderSummary();
    renderList();
    renderHistoryBadge();
  }

  function openSidebar() {
    $('sidebar').classList.add('open');
    $('sidebar-backdrop').hidden = false;
    const btn = $('menu-btn');
    if (btn) btn.setAttribute('aria-expanded', 'true');
  }

  function closeSidebar() {
    $('sidebar').classList.remove('open');
    $('sidebar-backdrop').hidden = true;
    const btn = $('menu-btn');
    if (btn) btn.setAttribute('aria-expanded', 'false');
  }

  function setView(filter) {
    ui.filter = filter;
    renderAll();
    closeSidebar();
  }

  function createTask(fields) {
    const now = new Date().toISOString();
    const task = L.normalizeTask({
      id: uid(),
      title: fields.title,
      notes: fields.notes || '',
      category: fields.category || null,
      priority: fields.priority || 'medium',
      dueAt: fields.dueAt || null,
      recurrence: fields.recurrence || 'none',
      leadMinutes: fields.leadMinutes == null ? settings.leadMinutes : fields.leadMinutes,
      tags: fields.tags || [],
      subtasks: fields.subtasks || [],
      order: tasks.length,
      createdAt: now,
      updatedAt: now
    }, settings.leadMinutes);
    tasks.push(task);
    saveTasks();
    return task;
  }

  function showToast(title, body, options) {
    const opts = options || {};
    const el = document.createElement('div');
    el.className = 'toast' + (opts.reminder ? ' reminder' : '');
    const actions = opts.reminder && opts.taskId ? `<div class="toast-actions">
      <button data-toast-action="snooze" data-minutes="10" data-task-id="${escapeHtml(opts.taskId)}">10m</button>
      <button data-toast-action="snooze" data-minutes="60" data-task-id="${escapeHtml(opts.taskId)}">1h</button>
      <button data-toast-action="snooze" data-minutes="tomorrow" data-task-id="${escapeHtml(opts.taskId)}">Tomorrow</button>
      <button data-toast-action="done" data-task-id="${escapeHtml(opts.taskId)}">Done</button>
    </div>` : '';
    el.innerHTML = `<div class="toast-title">${escapeHtml(title)}</div>
      ${body ? `<div class="toast-body">${escapeHtml(body)}</div>` : ''}${actions}`;
    $('toasts').appendChild(el);
    setTimeout(() => el.remove(), opts.reminder ? 30000 : 4500);
  }

  function playSound(type) {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const notes = type === 'bell'
        ? [{ f: 660, at: 0, len: 0.55 }, { f: 880, at: 0.12, len: 0.55 }, { f: 990, at: 0.24, len: 0.6 }]
        : type === 'pop'
          ? [{ f: 520, at: 0, len: 0.1 }, { f: 720, at: 0.12, len: 0.1 }]
          : [{ f: 880, at: 0, len: 0.3 }, { f: 1174, at: 0.18, len: 0.3 }];
      notes.forEach((note) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = type === 'pop' ? 'square' : 'sine';
        osc.frequency.value = note.f;
        gain.gain.setValueAtTime(0.0001, ctx.currentTime + note.at);
        gain.gain.exponentialRampToValueAtTime(0.13, ctx.currentTime + note.at + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + note.at + note.len);
        osc.connect(gain).connect(ctx.destination);
        osc.start(ctx.currentTime + note.at);
        osc.stop(ctx.currentTime + note.at + note.len + 0.02);
      });
      setTimeout(() => ctx.close(), 1200);
    } catch (_error) { /* audio is optional */ }
  }

  function pushHistory(task, body) {
    history.unshift({ id: uid(), taskId: task.id, title: task.title, body, at: new Date().toISOString() });
    history = history.slice(0, 100);
    saveHistory();
    renderHistoryBadge();
  }

  function fireReminder(task, body) {
    const title = `gotcha! · ${task.title}`;
    if (settings.notifyEnabled) {
      if (window.desktop && window.desktop.notify) {
        window.desktop.notify({ title, body, taskId: task.id });
      } else if ('Notification' in window && Notification.permission === 'granted') {
        if (navigator.serviceWorker && navigator.serviceWorker.ready) {
          const options = {
            body,
            tag: task.id,
            data: { taskId: task.id },
            actions: [
              { action: 'done', title: 'Done' },
              { action: 'snooze10', title: 'Snooze 10m' }
            ]
          };
          navigator.serviceWorker.ready.then((reg) => reg.showNotification(title, options)).catch(() => {});
        } else {
          try { new Notification(title, { body }); } catch (_error) { /* ignore */ }
        }
      }
    }
    if (settings.sound) playSound(settings.soundType || 'chime');
    pushHistory(task, body);
    showToast('⏰ ' + task.title, body, { reminder: true, taskId: task.id });
  }

  function checkReminders() {
    const now = new Date();
    const quiet = L.inQuietHours(now, settings.quietHours);
    let changed = false;
    tasks.forEach((task) => {
      if (task.completedAt || !task.dueAt) return;
      const due = new Date(task.dueAt);
      if (Number.isNaN(due.getTime())) return;

      if (task.snoozeUntil) {
        if (new Date(task.snoozeUntil) <= now) {
          fireReminder(task, 'Snooze is over — time to get it done.');
          task.snoozeUntil = null;
          task.notifiedFor = task.dueAt;
          changed = true;
        }
        return;
      }
      if (task.notifiedFor === task.dueAt) return;
      const lead = Number(task.leadMinutes == null ? settings.leadMinutes : task.leadMinutes) || 0;
      if (now.getTime() < due.getTime() - lead * 60000) return;

      if (quiet) {
        if (task.pendingQuiet !== task.dueAt) { task.pendingQuiet = task.dueAt; changed = true; }
        return;
      }
      const wasDeferred = task.pendingQuiet === task.dueAt;
      task.pendingQuiet = null;
      fireReminder(task, wasDeferred
        ? 'Quiet hours just ended — this reminder was held for you.'
        : lead > 0 ? `Due ${D.formatTime(due)} · ${lead} min reminder` : `Due now · ${D.formatTime(due)}`);
      task.notifiedFor = task.dueAt;
      changed = true;
    });
    if (changed) {
      saveTasks();
      renderNav();
      renderList();
    }
  }

  function toggleTask(id) {
    const task = tasks.find((t) => t.id === id);
    if (!task) return;
    const now = new Date().toISOString();
    if (task.completedAt) {
      task.completedAt = null;
      task.notifiedFor = null;
      task.pendingQuiet = null;
      task.snoozeUntil = null;
      showToast('Task reopened', task.title);
    } else if (task.recurrence && task.recurrence !== 'none') {
      task.history = Array.isArray(task.history) ? task.history : [];
      task.history.push({ completedAt: now, dueAt: task.dueAt });
      if (task.history.length > 100) task.history = task.history.slice(-100);
      const next = D.nextOccurrence(task.dueAt || now, task.recurrence, new Date());
      task.dueAt = next ? next.toISOString() : null;
      task.notifiedFor = null;
      task.pendingQuiet = null;
      task.snoozeUntil = null;
      showToast('Nice work!', `Next up: ${D.formatDue(task.dueAt, now)}`);
    } else {
      task.completedAt = now;
      task.notifiedFor = null;
      task.pendingQuiet = null;
      task.snoozeUntil = null;
      showToast('Task completed', task.title);
    }
    task.updatedAt = now;
    saveTasks();
    renderAll();
  }

  function skipOccurrence(id) {
    const task = tasks.find((t) => t.id === id);
    if (!task || !task.recurrence || task.recurrence === 'none') return;
    const next = D.nextOccurrence(task.dueAt || new Date().toISOString(), task.recurrence, new Date());
    task.dueAt = next ? next.toISOString() : null;
    task.notifiedFor = null;
    task.pendingQuiet = null;
    task.snoozeUntil = null;
    task.updatedAt = new Date().toISOString();
    saveTasks();
    renderAll();
    showToast('Occurrence skipped', `Next up: ${D.formatDue(task.dueAt)}`);
  }

  function snoozeTask(id, minutes) {
    const task = tasks.find((t) => t.id === id);
    if (!task || task.completedAt) return;
    let until;
    if (minutes === 'tomorrow') {
      until = D.addDays(new Date(), 1);
      until.setHours(9, 0, 0, 0);
    } else {
      until = new Date(Date.now() + (Number(minutes) || 10) * 60000);
    }
    task.snoozeUntil = until.toISOString();
    task.notifiedFor = null;
    task.pendingQuiet = null;
    task.updatedAt = new Date().toISOString();
    saveTasks();
    renderList();
    showToast('Snoozed', `We'll remind you at ${D.formatTime(until)}.`);
  }

  function deleteTask(id) {
    const task = tasks.find((t) => t.id === id);
    if (!task || !window.confirm(`Delete "${task.title}"? This cannot be undone.`)) return;
    tasks = tasks.filter((t) => t.id !== id);
    saveTasks();
    renderAll();
    showToast('Task deleted', task.title);
  }

  function toggleSubtask(taskId, subtaskId) {
    const task = tasks.find((t) => t.id === taskId);
    if (!task) return;
    const sub = (task.subtasks || []).find((s) => s.id === subtaskId);
    if (!sub) return;
    sub.done = !sub.done;
    task.updatedAt = new Date().toISOString();
    saveTasks();
    renderList();
    renderSummary();
  }

  function reorderTasks(sourceId, targetId) {
    if (!sourceId || !targetId || sourceId === targetId) return;
    const from = tasks.findIndex((t) => t.id === sourceId);
    const to = tasks.findIndex((t) => t.id === targetId);
    if (from < 0 || to < 0) return;
    const moved = tasks.splice(from, 1)[0];
    tasks.splice(to, 0, moved);
    tasks.forEach((task, index) => { task.order = index; });
    saveTasks();
    renderList();
  }

  function openModal(id) {
    $(id).hidden = false;
    const focusable = $(id).querySelector('input:not([type="hidden"]), select, textarea, button');
    if (focusable) setTimeout(() => focusable.focus(), 0);
  }

  function closeModal(id) { $(id).hidden = true; }

  function populateCategorySelect() {
    $('task-category').innerHTML = categories.map((cat) => `<option value="${escapeHtml(cat.id)}">${escapeHtml(cat.name)}</option>`).join('');
  }

  function renderSubtaskEditor() {
    const container = $('subtask-list');
    if (!subtaskDraft.length) {
      container.innerHTML = '<p class="empty-subtasks">No steps yet.</p>';
      return;
    }
    container.innerHTML = subtaskDraft.map((step, index) => `
      <div class="subtask-row" data-index="${index}">
        <input type="checkbox" ${step.done ? 'checked' : ''} data-subtask-check="${index}" aria-label="Step done">
        <input type="text" value="${escapeHtml(step.title)}" maxlength="120" placeholder="Step ${index + 1}" data-subtask-text="${index}">
        <button type="button" data-remove-subtask="${index}" aria-label="Remove step">×</button>
      </div>`).join('');
  }

  function openTaskModal(id) {
    editingId = id || null;
    const task = id ? tasks.find((t) => t.id === id) : null;
    $('task-modal-title').textContent = task ? 'Edit task' : 'New task';
    $('delete-task-btn').hidden = !task;
    $('task-form').reset();
    populateCategorySelect();
    $('task-title').value = task ? task.title : '';
    $('task-notes').value = task ? task.notes || '' : '';
    $('task-tags').value = task && task.tags ? task.tags.join(', ') : '';
    subtaskDraft = task && task.subtasks ? task.subtasks.map((s) => Object.assign({}, s)) : [];
    renderSubtaskEditor();
    $('task-due').value = task && task.dueAt ? D.toLocalInputValue(task.dueAt) : '';
    $('task-category').value = task && task.category ? task.category : (categoryFor('other') ? 'other' : categories[0].id);
    $('task-priority').value = task ? task.priority : 'medium';
    $('task-recurrence').value = task ? task.recurrence || 'none' : 'none';
    $('task-lead').value = String(task && task.leadMinutes != null ? task.leadMinutes : settings.leadMinutes);
    openModal('task-modal');
  }

  function openHistory() {
    $('history-list').innerHTML = history.length
      ? history.map((item) => `<div class="history-item">
          <span class="history-time">${escapeHtml(D.formatDue(item.at))}</span>
          <strong>${escapeHtml(item.title)}</strong>
          <p>${escapeHtml(item.body)}</p>
        </div>`).join('')
      : '<div class="empty-state"><h3>No reminders yet</h3><p>Notifications will be listed here.</p></div>';
    settings.historyViewedCount = history.length;
    saveSettingsOnly();
    renderHistoryBadge();
    openModal('history-modal');
  }

  function resolveCategory(name) {
    if (!name) return categoryFor('other') ? 'other' : (categories[0] && categories[0].id) || null;
    const byName = categories.find((c) => c.name.toLowerCase() === name.toLowerCase());
    if (byName) return byName.id;
    const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || uid();
    categories.push({ id, name: name.charAt(0).toUpperCase() + name.slice(1), color: PALETTE[categories.length % PALETTE.length] });
    saveCategories();
    return id;
  }

  function submitQuickAdd() {
    const input = $('quick-add');
    const parsed = D.parseQuickAdd(input.value);
    if (!parsed.title.trim()) {
      showToast('Add a task name', 'Try: "Email Alex tomorrow 3pm #work"');
      return;
    }
    createTask({
      title: parsed.title.trim(),
      dueAt: parsed.dueAt,
      category: resolveCategory(parsed.category),
      priority: parsed.priority
    });
    input.value = '';
    renderAll();
    showToast('Task added', parsed.dueAt ? `Due ${D.formatDue(parsed.dueAt)}` : parsed.title);
  }

  function handleQuickAdd(event) {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    submitQuickAdd();
  }

  function exportData() {
    const payload = JSON.stringify(buildPayload(), null, 2);
    const blob = new Blob([payload], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${BACKUP_PREFIX}${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('Backup exported', 'Your JSON file is ready.');
  }

  async function importData(file) {
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!data || !Array.isArray(data.tasks)) throw new Error('Invalid backup file');
      if (!window.confirm(`Import ${data.tasks.length} tasks? Your current tasks will be replaced.`)) return;
      tasks = data.tasks.map((t) => L.normalizeTask(t, settings.leadMinutes));
      if (Array.isArray(data.categories) && data.categories.length) categories = data.categories;
      settings = L.normalizeSettings(Object.assign({}, data.settings || {}, {
        sync: settings.sync, autoBackup: settings.autoBackup
      }));
      saveTasks(); saveCategories(); saveSettings();
      populateSettings(); renderAll();
      showToast('Import complete', `${tasks.length} tasks restored.`);
    } catch (error) {
      showToast('Import failed', error.message || 'Could not read that file.');
    }
  }

  function populateSettings() {
    $('setting-theme').value = settings.theme || 'dark';
    $('setting-density').value = settings.density || 'comfortable';
    $('setting-sort').value = settings.sortMode || 'due';
    $('setting-lead').value = String(settings.leadMinutes == null ? 15 : settings.leadMinutes);
    $('setting-sound-type').value = settings.soundType || 'chime';
    $('setting-notify').checked = settings.notifyEnabled !== false;
    $('setting-sound').checked = Boolean(settings.sound);
    $('quiet-enabled').checked = Boolean(settings.quietHours.enabled);
    $('quiet-start').value = settings.quietHours.start || '22:00';
    $('quiet-end').value = settings.quietHours.end || '07:00';
    $('backup-enabled').checked = Boolean(settings.autoBackup.enabled);
    $('backup-folder-label').textContent = settings.autoBackup.folder || 'No folder chosen';
    $('sync-enabled').checked = Boolean(settings.sync.enabled);
    $('sync-folder-label').textContent = settings.sync.folder || 'No folder chosen';
    if (settings.sync.enabled && settings.sync.folder) setSyncStatus(`Sync folder ready. Last sync: ${settings.lastSyncAt ? D.formatTime(settings.lastSyncAt) : 'never'}.`);
  }

  // ---------- Events ----------
  document.querySelectorAll('.nav-item[data-filter]').forEach((btn) => {
    btn.addEventListener('click', () => setView(btn.dataset.filter));
  });
  document.querySelectorAll('.mobile-tab[data-filter]').forEach((btn) => {
    btn.addEventListener('click', () => setView(btn.dataset.filter));
  });
  $('menu-btn').addEventListener('click', () => {
    if ($('sidebar').classList.contains('open')) closeSidebar(); else openSidebar();
  });
  $('sidebar-close').addEventListener('click', closeSidebar);
  $('sidebar-backdrop').addEventListener('click', closeSidebar);

  $('category-list').addEventListener('click', (event) => {
    const remove = event.target.closest('[data-remove]');
    if (remove) {
      event.stopPropagation();
      const id = remove.dataset.remove;
      const cat = categoryFor(id);
      if (!cat || !window.confirm(`Delete the "${cat.name}" category? Its tasks will move to Other.`)) return;
      categories = categories.filter((c) => c.id !== id);
      const fallback = categoryFor('other') ? 'other' : (categories[0] && categories[0].id) || null;
      tasks.forEach((t) => { if (t.category === id) t.category = fallback; });
      if (ui.category === id) ui.category = null;
      saveCategories(); saveTasks(); renderAll();
      return;
    }
    const item = event.target.closest('[data-category]');
    if (item) {
      ui.category = ui.category === item.dataset.category ? null : item.dataset.category;
      renderAll();
    }
  });

  $('tag-list').addEventListener('click', (event) => {
    const tag = event.target.closest('[data-tag]');
    if (!tag) return;
    ui.tag = ui.tag === tag.dataset.tag ? null : tag.dataset.tag;
    renderAll();
  });

  $('search-input').addEventListener('input', (event) => {
    ui.search = event.target.value.trim().toLowerCase();
    renderList();
  });

  $('quick-add').addEventListener('keydown', handleQuickAdd);
  $('quick-add-btn').addEventListener('click', submitQuickAdd);
  $('new-task-btn').addEventListener('click', () => openTaskModal());
  $('add-category-btn').addEventListener('click', () => { $('category-form').reset(); openModal('category-modal'); });
  $('settings-btn').addEventListener('click', () => { populateSettings(); openModal('settings-modal'); });
  $('history-btn').addEventListener('click', openHistory);
  $('history-settings-btn').addEventListener('click', () => { closeModal('settings-modal'); openHistory(); });

  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
  });
  document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
    backdrop.addEventListener('mousedown', (event) => { if (event.target === backdrop) closeModal(backdrop.id); });
  });

  $('subtask-list').addEventListener('input', (event) => {
    const index = event.target.dataset.subtaskText;
    if (index == null) return;
    subtaskDraft[Number(index)].title = event.target.value;
  });
  $('subtask-list').addEventListener('change', (event) => {
    const index = event.target.dataset.subtaskCheck;
    if (index == null) return;
    subtaskDraft[Number(index)].done = event.target.checked;
  });
  $('subtask-list').addEventListener('click', (event) => {
    const index = event.target.dataset.removeSubtask;
    if (index == null) return;
    subtaskDraft.splice(Number(index), 1);
    renderSubtaskEditor();
  });
  $('add-subtask-btn').addEventListener('click', () => {
    subtaskDraft.push({ id: uid(), title: '', done: false });
    renderSubtaskEditor();
    const inputs = $('subtask-list').querySelectorAll('input[type="text"]');
    if (inputs.length) inputs[inputs.length - 1].focus();
  });

  $('task-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const title = $('task-title').value.trim();
    if (!title) return;
    const recurrence = $('task-recurrence').value;
    const dueAt = D.fromLocalInputValue($('task-due').value);
    if (recurrence !== 'none' && !dueAt) {
      showToast('Due date needed', 'Recurring tasks need a due date to know when to repeat.');
      return;
    }
    const fields = {
      title,
      notes: $('task-notes').value.trim(),
      dueAt,
      category: $('task-category').value || null,
      priority: $('task-priority').value,
      recurrence,
      leadMinutes: Number($('task-lead').value),
      tags: L.parseTags($('task-tags').value),
      subtasks: subtaskDraft.filter((s) => s.title.trim())
    };
    if (editingId) {
      const task = tasks.find((t) => t.id === editingId);
      if (task) {
        const advanced = task.recurrence !== recurrence || task.dueAt !== dueAt;
        Object.assign(task, fields, { updatedAt: new Date().toISOString() });
        if (advanced) { task.notifiedFor = null; task.pendingQuiet = null; task.snoozeUntil = null; }
      }
    } else {
      createTask(fields);
    }
    closeModal('task-modal');
    renderAll();
    showToast(editingId ? 'Task updated' : 'Task added', title);
    editingId = null;
  });

  $('delete-task-btn').addEventListener('click', () => {
    if (editingId) deleteTask(editingId);
    closeModal('task-modal');
  });

  $('task-list').addEventListener('click', (event) => {
    const checkbox = event.target.closest('[data-action="toggle-subtask"]');
    if (checkbox) {
      toggleSubtask(checkbox.closest('[data-id]').dataset.id, checkbox.dataset.subtaskId);
      return;
    }
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const id = button.closest('[data-id]').dataset.id;
    const action = button.dataset.action;
    if (action === 'toggle') toggleTask(id);
    if (action === 'edit') openTaskModal(id);
    if (action === 'delete') deleteTask(id);
    if (action === 'snooze') snoozeTask(id, button.dataset.minutes || 10);
    if (action === 'skip') skipOccurrence(id);
    if (action === 'steps') {
      if (ui.expanded.has(id)) ui.expanded.delete(id); else ui.expanded.add(id);
      renderList();
    }
  });

  $('task-list').addEventListener('dragstart', (event) => {
    const card = event.target.closest('.task-card[draggable="true"]');
    if (!card) return;
    dragId = card.dataset.id;
    card.classList.add('dragging');
    event.dataTransfer.effectAllowed = 'move';
  });
  $('task-list').addEventListener('dragover', (event) => {
    if (dragId) event.preventDefault();
  });
  $('task-list').addEventListener('drop', (event) => {
    if (!dragId) return;
    event.preventDefault();
    const target = event.target.closest('.task-card[data-id]');
    if (target) reorderTasks(dragId, target.dataset.id);
    dragId = null;
  });
  $('task-list').addEventListener('dragend', () => {
    document.querySelectorAll('.task-card.dragging').forEach((el) => el.classList.remove('dragging'));
    dragId = null;
  });

  $('toasts').addEventListener('click', (event) => {
    const button = event.target.closest('[data-toast-action]');
    if (!button) return;
    const id = button.dataset.taskId;
    if (button.dataset.toastAction === 'snooze') snoozeTask(id, button.dataset.minutes || 10);
    if (button.dataset.toastAction === 'done') toggleTask(id);
    button.closest('.toast').remove();
  });

  $('clear-history-btn').addEventListener('click', () => {
    if (!window.confirm('Clear all reminder history?')) return;
    history = [];
    settings.historyViewedCount = 0;
    saveHistory(); saveSettingsOnly();
    openHistory();
  });

  $('category-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const name = $('category-name').value.trim();
    if (!name) return;
    if (categories.some((c) => c.name.toLowerCase() === name.toLowerCase())) {
      showToast('Category exists', 'Choose a different name.');
      return;
    }
    categories.push({ id: uid(), name, color: $('category-color').value });
    saveCategories();
    closeModal('category-modal');
    renderAll();
    showToast('Category added', name);
  });

  $('setting-theme').addEventListener('change', (event) => {
    settings.theme = event.target.value;
    document.documentElement.dataset.theme = settings.theme;
    saveSettings();
  });
  $('setting-density').addEventListener('change', (event) => {
    settings.density = event.target.value;
    document.documentElement.dataset.density = settings.density;
    saveSettings();
  });
  $('setting-sort').addEventListener('change', (event) => { settings.sortMode = event.target.value; saveSettings(); renderAll(); });
  $('setting-lead').addEventListener('change', (event) => { settings.leadMinutes = Number(event.target.value); saveSettings(); });
  $('setting-sound-type').addEventListener('change', (event) => { settings.soundType = event.target.value; saveSettings(); playSound(settings.soundType); });
  $('setting-notify').addEventListener('change', (event) => { settings.notifyEnabled = event.target.checked; saveSettings(); });
  $('setting-sound').addEventListener('change', (event) => { settings.sound = event.target.checked; saveSettings(); if (settings.sound) playSound(settings.soundType); });
  $('quiet-enabled').addEventListener('change', (event) => { settings.quietHours.enabled = event.target.checked; saveSettings(); });
  $('quiet-start').addEventListener('change', (event) => { settings.quietHours.start = event.target.value; saveSettings(); });
  $('quiet-end').addEventListener('change', (event) => { settings.quietHours.end = event.target.value; saveSettings(); });

  $('backup-enabled').addEventListener('change', async (event) => {
    if (event.target.checked && !settings.autoBackup.folder) {
      event.target.checked = false;
      await chooseFolder('backup');
    } else {
      settings.autoBackup.enabled = event.target.checked;
      saveSettings();
      if (settings.autoBackup.enabled) maybeAutoBackup();
    }
    populateSettings();
  });
  $('backup-folder-btn').addEventListener('click', () => chooseFolder('backup'));
  $('backup-now-btn').addEventListener('click', () => writeBackup(true));
  $('sync-enabled').addEventListener('change', async (event) => {
    if (event.target.checked && !settings.sync.folder) {
      event.target.checked = false;
      await chooseFolder('sync');
    } else if (event.target.checked) {
      settings.sync.enabled = true;
      saveSettings();
      await pushSync(false);
      if (window.desktop) await window.desktop.watchFile(syncFilePath());
    } else {
      settings.sync.enabled = false;
      saveSettings();
      if (window.desktop) await window.desktop.stopWatching();
      setSyncStatus('Sync is off.');
    }
    populateSettings();
  });
  $('sync-folder-btn').addEventListener('click', () => chooseFolder('sync'));
  $('sync-now-btn').addEventListener('click', () => pushSync(true));

  $('export-btn').addEventListener('click', exportData);
  $('import-btn').addEventListener('click', () => $('import-input').click());
  $('import-input').addEventListener('change', async (event) => {
    await importData(event.target.files[0]);
    event.target.value = '';
  });

  if (!window.desktop) {
    const permissionBtn = $('notify-permission-btn');
    if ('Notification' in window && Notification.permission !== 'granted') {
      permissionBtn.hidden = false;
      permissionBtn.addEventListener('click', async () => {
        const result = await Notification.requestPermission();
        permissionBtn.hidden = result === 'granted';
        showToast(result === 'granted' ? 'Notifications enabled' : 'Notifications blocked', result === 'granted' ? 'You will get browser alerts.' : 'Enable them in your browser settings.');
      });
    }
    window.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      deferredInstallPrompt = event;
      $('install-btn').hidden = false;
    });
    $('install-btn').addEventListener('click', async () => {
      if (!deferredInstallPrompt) return;
      await deferredInstallPrompt.prompt();
      deferredInstallPrompt = null;
      $('install-btn').hidden = true;
    });
    if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
      navigator.serviceWorker.addEventListener('message', (event) => {
        const data = event.data || {};
        if (data.type !== 'notification-action' || !data.taskId) return;
        if (data.action === 'done') toggleTask(data.taskId);
        if (data.action === 'snooze10') snoozeTask(data.taskId, 10);
      });
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  document.addEventListener('keydown', (event) => {
    const ctrl = event.ctrlKey || event.metaKey;
    if (ctrl && event.key.toLowerCase() === 'n') { event.preventDefault(); openTaskModal(); }
    if (event.key === '/' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) {
      event.preventDefault(); $('quick-add').focus();
    }
    if (event.key === 'Escape') {
      document.querySelectorAll('.modal-backdrop').forEach((modal) => { modal.hidden = true; });
      closeSidebar();
    }
  });

  if (window.desktop) {
    window.desktop.onNotificationClick((taskId) => {
      ui.filter = 'all'; ui.search = ''; $('search-input').value = '';
      renderAll();
      if (taskId) {
        const card = document.querySelector(`.task-card[data-id="${taskId}"]`);
        if (card) { card.classList.add('flash'); card.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
      }
    });
    window.desktop.onSyncFileChanged((content) => applyIncomingSync(content));
    window.desktop.onMenuAction((action) => {
      if (action === 'new-task') { openTaskModal(); return; }
      if (action === 'settings') { populateSettings(); openModal('settings-modal'); return; }
      if (action === 'history') { openHistory(); return; }
      if (action === 'export') { exportData(); return; }
      if (action === 'import') { $('import-input').click(); return; }
      if (action === 'search') { $('search-input').focus(); $('search-input').select(); return; }
      if (action.startsWith('view-')) {
        const view = action.slice(5);
        if (['today', 'upcoming', 'all', 'completed'].includes(view)) {
          ui.filter = view;
          renderAll();
        }
      }
    });
  }

  // ---------- Startup ----------
  const params = new URLSearchParams(location.search);
  const requestedFilter = params.get('filter');
  if (['today', 'upcoming', 'all', 'completed'].includes(requestedFilter)) ui.filter = requestedFilter;
  populateSettings();
  renderAll();
  if (params.get('action') === 'new') setTimeout(() => openTaskModal(), 150);
  maybeAutoBackup();
  if (settings.sync.enabled && settings.sync.folder && window.desktop) {
    window.desktop.watchFile(syncFilePath());
  }
  checkReminders();
  setInterval(checkReminders, 10000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) checkReminders(); });
})();
