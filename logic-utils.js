/* Pure helpers shared by the renderer and Node tests. */
(function () {
  'use strict';

  const DEFAULT_TASK = {
    title: '',
    notes: '',
    category: null,
    priority: 'medium',
    dueAt: null,
    recurrence: 'none',
    leadMinutes: 15,
    completedAt: null,
    notifiedFor: null,
    pendingQuiet: null,
    snoozeUntil: null,
    history: [],
    tags: [],
    subtasks: [],
    order: 0,
    createdAt: null,
    updatedAt: null
  };

  const DEFAULT_SETTINGS = {
    theme: 'dark',
    density: 'comfortable',
    leadMinutes: 15,
    notifyEnabled: true,
    sound: false,
    soundType: 'chime',
    quietHours: { enabled: false, start: '22:00', end: '07:00' },
    sortMode: 'due',
    autoBackup: { enabled: false, folder: '' },
    sync: { enabled: false, folder: '' },
    lastSyncAt: null,
    lastBackupDate: null,
    historyViewedCount: 0
  };

  function normalizeTask(raw, leadMinutes) {
    const task = Object.assign({}, DEFAULT_TASK, raw || {});
    const now = new Date().toISOString();
    task.id = task.id || `t-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    task.title = String(task.title || '');
    task.createdAt = task.createdAt || now;
    task.updatedAt = task.updatedAt || task.createdAt;
    task.leadMinutes = raw && raw.leadMinutes != null
      ? Number(raw.leadMinutes)
      : (leadMinutes == null ? 15 : leadMinutes);
    if (!Array.isArray(task.history)) task.history = [];
    if (!Array.isArray(task.tags)) task.tags = Array.isArray(raw && raw.tags) ? raw.tags : [];
    if (!Array.isArray(task.subtasks)) task.subtasks = [];
    task.subtasks = task.subtasks.map((s) => ({
      id: s.id || `s-${Math.random().toString(36).slice(2, 9)}`,
      title: String(s.title || ''),
      done: Boolean(s.done)
    })).filter((s) => s.title.trim());
    task.tags = task.tags.map((t) => String(t).trim().toLowerCase()).filter(Boolean);
    task.order = Number.isFinite(Number(task.order)) ? Number(task.order) : 0;
    return task;
  }

  function normalizeSettings(raw) {
    const merged = Object.assign({}, DEFAULT_SETTINGS, raw || {});
    merged.quietHours = Object.assign({}, DEFAULT_SETTINGS.quietHours, raw && raw.quietHours);
    merged.autoBackup = Object.assign({}, DEFAULT_SETTINGS.autoBackup, raw && raw.autoBackup);
    merged.sync = Object.assign({}, DEFAULT_SETTINGS.sync, raw && raw.sync);
    return merged;
  }

  function minutesFromHHMM(value) {
    const match = String(value || '').match(/^(\d{1,2}):(\d{2})$/);
    if (!match) return null;
    const hours = Number(match[1]);
    const minutes = Number(match[2]);
    if (hours > 23 || minutes > 59) return null;
    return hours * 60 + minutes;
  }

  function inQuietHours(now, quiet) {
    if (!quiet || !quiet.enabled) return false;
    const start = minutesFromHHMM(quiet.start);
    const end = minutesFromHHMM(quiet.end);
    if (start == null || end == null || start === end) return false;
    const current = new Date(now).getHours() * 60 + new Date(now).getMinutes();
    if (start < end) return current >= start && current < end;
    return current >= start || current < end;
  }

  function parseTags(input) {
    return String(input || '')
      .split(/[,\s]+/)
      .map((tag) => tag.replace(/^#/, '').trim().toLowerCase())
      .filter(Boolean)
      .filter((tag, index, all) => all.indexOf(tag) === index)
      .slice(0, 12);
  }

  /** Last-write-wins comparison for file-based sync. */
  function shouldApplyIncoming(localUpdatedAt, incomingUpdatedAt) {
    if (!incomingUpdatedAt) return false;
    if (!localUpdatedAt) return true;
    return new Date(incomingUpdatedAt).getTime() > new Date(localUpdatedAt).getTime();
  }

  function subtaskProgress(task) {
    const list = Array.isArray(task && task.subtasks) ? task.subtasks : [];
    return { done: list.filter((s) => s.done).length, total: list.length };
  }

  const api = {
    DEFAULT_TASK,
    DEFAULT_SETTINGS,
    normalizeTask,
    normalizeSettings,
    inQuietHours,
    minutesFromHHMM,
    parseTags,
    shouldApplyIncoming,
    subtaskProgress
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.LogicUtils = api;
})();
