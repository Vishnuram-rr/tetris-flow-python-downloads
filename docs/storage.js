/** Local preferences and the best five scores, with an in-memory fallback. */

const SETTINGS_KEY = "tetris-flow-settings-v1";
const SCORES_KEY = "tetris-flow-scores-v1";

function defaults() {
  // Return a fresh object so one application's settings cannot change another.
  return { ghost: true, music: true, sfx: true, startLevel: 1, volume: 0.45, theme: 'dark', vibration: false, muted: false };
}

function storageOrNull(provided) {
  try {
    const storage = provided === undefined ? globalThis.localStorage : provided;
    return storage && typeof storage.getItem === "function" &&
      typeof storage.setItem === "function" ? storage : null;
  } catch {
    // Some private browsing modes throw even when accessing localStorage.
    return null;
  }
}

function validatedPreferences(value) {
  const result = defaults();
  if (!value || typeof value !== "object" || Array.isArray(value)) return result;
  for (const name of ["ghost", "music", "sfx", "vibration", "muted"]) {
    if (typeof value[name] === "boolean") result[name] = value[name];
  }
  if (['dark', 'light'].includes(value.theme)) result.theme = value.theme;
  if (Number.isInteger(value.startLevel) && value.startLevel >= 1 && value.startLevel <= 25) {
    result.startLevel = value.startLevel;
  }
  if (typeof value.volume === "number" && Number.isFinite(value.volume)) {
    result.volume = Math.max(0, Math.min(1, value.volume));
  }
  return result;
}

function validInteger(value, minimum) {
  return Number.isSafeInteger(value) && value >= minimum;
}

function cleanName(value) {
  // Work in Unicode characters so truncating an emoji does not split it.
  return Array.from(value.replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, "").trim())
    .slice(0, 12).join("") || "PLAYER";
}

function validDate(day) {
  if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day) || +day.slice(0, 4) < 1) {
    return false;
  }
  const parsed = new Date(day + "T00:00:00Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === day;
}

function recordOrNull(record) {
  if (!record || typeof record !== "object" || Array.isArray(record)) return null;
  if (typeof record.name !== "string" || !validInteger(record.score, 0) ||
      !validInteger(record.level, 1) || !validDate(record.date)) return null;
  return { name: cleanName(record.name), score: record.score, level: record.level, date: record.date };
}

function localDate() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

export class PreferencesStore {
  /** Restore valid choices; an unreadable or missing preference uses a default. */
  static load(storage) {
    const target = storageOrNull(storage);
    if (!target) return defaults();
    try {
      return validatedPreferences(JSON.parse(target.getItem(SETTINGS_KEY)));
    } catch {
      return defaults();
    }
  }

  /** Save only supported fields. Failed browser storage must not stop a game. */
  static save(preferences, storage) {
    const target = storageOrNull(storage);
    if (!target) return false;
    try {
      target.setItem(SETTINGS_KEY, JSON.stringify(validatedPreferences(preferences)));
      return true;
    } catch {
      return false;
    }
  }
}

export class ScoreManager {
  constructor(storage) {
    this.storage = storageOrNull(storage);
    this.scores = [];
    this.error = null;
    this.load();
  }

  /** Read valid rows and retain the best five, even when some rows are damaged. */
  load() {
    this.error = null;
    if (!this.storage) {
      this.error = "Browser storage is unavailable. Scores last for this visit.";
      return false;
    }
    try {
      const text = this.storage.getItem(SCORES_KEY);
      if (text === null) return true;
      const rows = JSON.parse(text);
      if (!Array.isArray(rows)) throw new TypeError("Expected a score list");
      const valid = rows.map(recordOrNull).filter(Boolean);
      this.scores = valid.sort((a, b) => b.score - a.score).slice(0, 5);
      if (valid.length !== rows.length) this.error = "Some invalid high scores were skipped.";
      return true;
    } catch {
      this.error = "High scores could not be read. You can still play and set a new score.";
      return false;
    }
  }

  qualifies(score) {
    return validInteger(score, 0) &&
      (this.scores.length < 5 || score > this.scores[this.scores.length - 1].score);
  }

  /** Equal scores keep their existing rank; a tie cannot replace fifth place. */
  add(name, score, level) {
    this.error = null;
    if (typeof name !== "string" || !validInteger(score, 0) || !validInteger(level, 1)) {
      this.error = "A name, a whole-number score, and a positive level are required.";
      return false;
    }
    if (!this.qualifies(score)) return false;
    const entry = { name: cleanName(name), score, level, date: localDate() };
    this.scores = [...this.scores, entry].sort((a, b) => b.score - a.score).slice(0, 5);
    return this.save();
  }

  save() {
    this.error = null;
    try {
      if (!this.storage) throw new Error("Storage unavailable");
      this.storage.setItem(SCORES_KEY, JSON.stringify(this.scores));
      return true;
    } catch {
      this.error = "Scores are kept for this visit, but could not be saved in this browser.";
      return false;
    }
  }

  get localBest() {
    return this.scores[0]?.score ?? 0;
  }
}
