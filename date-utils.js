/* Shared date helpers: works in the renderer (window.DateUtils) and in Node tests. */
(function () {
  'use strict';

  const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

  function startOfDay(date) {
    const d = new Date(date);
    d.setHours(0, 0, 0, 0);
    return d;
  }

  function addDays(date, amount) {
    const d = new Date(date);
    d.setDate(d.getDate() + amount);
    return d;
  }

  function addMonths(date, amount) {
    const d = new Date(date);
    const day = d.getDate();
    d.setDate(1);
    d.setMonth(d.getMonth() + amount);
    const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    d.setDate(Math.min(day, lastDay));
    return d;
  }

  function sameDay(a, b) {
    if (!a || !b) return false;
    const x = startOfDay(a);
    const y = startOfDay(b);
    return x.getTime() === y.getTime();
  }

  function nextWeekday(date) {
    let d = addDays(startOfDay(date), 1);
    while (d.getDay() === 0 || d.getDay() === 6) d = addDays(d, 1);
    const original = new Date(date);
    d.setHours(original.getHours(), original.getMinutes(), original.getSeconds(), 0);
    return d;
  }

  /** Advance a due date to the next occurrence of a recurrence rule. */
  function nextOccurrence(dueAt, recurrence, fromDate) {
    if (!recurrence || recurrence === 'none') return null;
    const hasFrom = Boolean(fromDate);
    const from = hasFrom ? new Date(fromDate) : null;
    let next = new Date(dueAt);
    if (Number.isNaN(next.getTime())) return null;

    let guard = 0;
    do {
      switch (recurrence) {
        case 'daily':
          next = addDays(next, 1);
          break;
        case 'weekdays':
          next = nextWeekday(next);
          break;
        case 'weekly':
          next = addDays(next, 7);
          break;
        case 'monthly':
          next = addMonths(next, 1);
          break;
        default:
          return null;
      }
      guard += 1;
    } while (hasFrom && next.getTime() <= from.getTime() && guard < 1000);

    return next;
  }

  function toLocalInputValue(date) {
    const d = date instanceof Date ? date : new Date(date);
    if (Number.isNaN(d.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function fromLocalInputValue(value) {
    if (!value) return null;
    // datetime-local values are local time; constructing with components avoids UTC parsing differences.
    const match = String(value).match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
    if (!match) return null;
    const [, y, m, d, hh, mm] = match.map(Number);
    const result = new Date(y, m - 1, d, hh, mm, 0, 0);
    return Number.isNaN(result.getTime()) ? null : result.toISOString();
  }

  function formatTime(date) {
    return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(new Date(date));
  }

  function formatDate(date) {
    return new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(date));
  }

  function formatDue(dueAt, now) {
    if (!dueAt) return 'No due date';
    const due = new Date(dueAt);
    if (Number.isNaN(due.getTime())) return 'No due date';
    const current = now ? new Date(now) : new Date();
    const time = formatTime(due);
    if (sameDay(due, current)) return `Today · ${time}`;
    if (sameDay(due, addDays(current, 1))) return `Tomorrow · ${time}`;
    if (sameDay(due, addDays(current, -1))) return `Yesterday · ${time}`;
    return `${formatDate(due)} · ${time}`;
  }

  function parseTime(text, base) {
    const value = String(text).toLowerCase().trim();
    if (/\bnoon\b/.test(value)) return { hours: 12, minutes: 0 };
    if (/\bmorning\b/.test(value)) return { hours: 9, minutes: 0 };
    if (/\bevening\b|\btonight\b/.test(value)) return { hours: 19, minutes: 0 };
    let m = value.match(/\b(\d{1,2}):(\d{2})\s*(am|pm)?\b/);
    if (m) {
      let hours = Number(m[1]);
      const minutes = Number(m[2]);
      const meridiem = m[3];
      if (meridiem === 'pm' && hours < 12) hours += 12;
      if (meridiem === 'am' && hours === 12) hours = 0;
      if (!meridiem && hours < 7) hours += 12;
      return { hours: hours % 24, minutes };
    }
    m = value.match(/\b(\d{1,2})\s*(am|pm)\b/);
    if (m) {
      let hours = Number(m[1]);
      if (m[2] === 'pm' && hours < 12) hours += 12;
      if (m[2] === 'am' && hours === 12) hours = 0;
      return { hours, minutes: 0 };
    }
    if (base) return { hours: base.getHours(), minutes: base.getMinutes() };
    return { hours: 9, minutes: 0 };
  }

  /**
   * Parse natural language like "Call Mom tomorrow 5pm #personal !high".
   * Returns { title, dueAt (ISO | null), category (name | null), priority }.
   */
  function parseQuickAdd(input, now) {
    let text = String(input || '').trim();
    const current = now ? new Date(now) : new Date();
    let category = null;
    let priority = 'medium';

    text = text.replace(/(?:^|\s)#([a-z0-9_-]+)/gi, (_all, name) => {
      category = name.toLowerCase();
      return ' ';
    });
    text = text.replace(/(?:^|\s)!(high|medium|low)\b/gi, (_all, level) => {
      priority = level.toLowerCase();
      return ' ';
    });
    text = text.replace(/(?:^|\s)!(?=\s|$)/g, ' ');
    if (/\burgent\b|\basap\b/i.test(text)) {
      priority = 'high';
      text = text.replace(/\b(urgent|asap)\b/gi, ' ');
    }

    let day = null;
    const hasTime = /\b(at\s+)?\d{1,2}(:\d{2})?\s*(am|pm)\b|\b\d{1,2}:\d{2}\b|\bnoon\b|\btonight\b|\bmorning\b|\bevening\b/i.test(text);

    if (/\btomorrow\b/i.test(text)) {
      day = addDays(current, 1);
      text = text.replace(/\btomorrow\b/gi, ' ');
    } else if (/\btoday\b/i.test(text)) {
      day = new Date(current);
      text = text.replace(/\btoday\b/gi, ' ');
    } else if (/\btonight\b/i.test(text)) {
      day = new Date(current);
    } else if (/\bnext\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i.test(text)) {
      const match = text.match(/\bnext\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i);
      const target = WEEKDAYS.indexOf(match[1].toLowerCase());
      let delta = (target - current.getDay() + 7) % 7;
      if (delta === 0) delta = 7;
      day = addDays(current, delta);
      text = text.replace(match[0], ' ');
    } else {
      const weekdayMatch = text.match(/\b(on\s+)?(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i);
      if (weekdayMatch) {
        const target = WEEKDAYS.indexOf(weekdayMatch[2].toLowerCase());
        let delta = (target - current.getDay() + 7) % 7;
        if (delta === 0) delta = 7;
        day = addDays(current, delta);
        text = text.replace(weekdayMatch[0], ' ');
      } else {
        const inDays = text.match(/\bin\s+(\d+)\s+days?\b/i);
        if (inDays) {
          day = addDays(current, Number(inDays[1]));
          text = text.replace(inDays[0], ' ');
        }
      }
    }

    let dueAt = null;
    if (day || hasTime) {
      const base = day || new Date(current);
      const time = parseTime(text, hasTime ? null : base);
      base.setHours(time.hours, time.minutes, 0, 0);
      dueAt = base.toISOString();
    }

    // Remove time expressions from the title.
    text = text
      .replace(/\b(at\s+)?\d{1,2}:\d{2}\s*(am|pm)?\b/gi, ' ')
      .replace(/\b\d{1,2}\s*(am|pm)\b/gi, ' ')
      .replace(/\b(at\s+)?noon\b|\btonight\b|\btomorrow\b|\btoday\b|\bevening\b|\bmorning\b/gi, ' ')
      .replace(/\bin\s+\d+\s+days?\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    return { title: text, dueAt, category, priority };
  }

  const api = {
    startOfDay,
    addDays,
    addMonths,
    sameDay,
    nextOccurrence,
    toLocalInputValue,
    fromLocalInputValue,
    formatTime,
    formatDate,
    formatDue,
    parseQuickAdd
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.DateUtils = api;
})();
