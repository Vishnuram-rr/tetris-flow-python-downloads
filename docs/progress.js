/** Versioned, validated local saves. The original engine still owns every game rule. */
import { Game, Piece, COLORS } from './engine.js';
const KEY = 'tetris-flow-progress-v1';
const kind = value => Object.hasOwn(COLORS, value);
const integer = (value, min, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(value) && value >= min && value <= max;
const timer = (value, max) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= max;

/** Copy every rule-relevant field, including a line clear partway through its flash. */
export function snapshot(game) {
  return { version: 1, savedAt: new Date().toISOString(),
    board: game.board.grid.map(row => [...row]), active: game.active ? {
      kind: game.active.kind, x: game.active.x, y: game.active.y, rotation: game.active.rotation
    } : null, nextQueue: [...game.nextQueue], bag: [...game.bag.remaining],
    startLevel: game.startLevel, level: game.level, score: game.score, lines: game.lines,
    fallTimer: game.fallTimer, lockTimer: game.lockTimer, lockResets: game.lockResets,
    clearRows: [...game.clearRows], clearTimer: game.clearTimer, over: game.over };
}

/** Reject damaged saves rather than loading an impossible board or awarding lines twice. */
export function restore(value) {
  if (!value || value.version !== 1 || value.over !== false) return null;
  const s = value;
  if (!Array.isArray(s.board) || s.board.length !== 20 || !s.board.every(row =>
    Array.isArray(row) && row.length === 10 && row.every(cell => cell === null || kind(cell)))) return null;
  if (!Array.isArray(s.nextQueue) || s.nextQueue.length !== 3 || !s.nextQueue.every(kind) ||
      !Array.isArray(s.bag) || s.bag.length > 7 || !s.bag.every(kind) || new Set(s.bag).size !== s.bag.length) return null;
  if (!integer(s.startLevel, 1, 25) || !integer(s.score, 0) || !integer(s.lines, 0) ||
      s.level !== s.startLevel + Math.floor(s.lines / 10) || !integer(s.level, 1) ||
      !timer(s.fallTimer, 1) || !timer(s.lockTimer, 0.6) || !integer(s.lockResets, 0, 15) ||
      !timer(s.clearTimer, 0.32) || !Array.isArray(s.clearRows) || s.clearRows.length > 4 ||
      !s.clearRows.every(row => integer(row, 0, 19)) || new Set(s.clearRows).size !== s.clearRows.length) return null;
  const game = new Game(s.startLevel);
  game.board.grid = s.board.map(row => [...row]);
  const full = game.board.fullRows();
  if (full.length !== s.clearRows.length || !full.every(row => s.clearRows.includes(row))) return null;
  if (s.clearRows.length) {
    if (s.active !== null) return null;
    game.active = null;
  } else {
    const p = s.active;
    if (!p || !kind(p.kind) || !integer(p.x, -3, 9) || !integer(p.y, -4, 19) ||
        !integer(p.rotation, 0, 3) || s.clearTimer !== 0) return null;
    game.active = new Piece(p.kind, p.x, p.y, p.rotation);
    if (!game.board.fits(game.active)) return null;
  }
  for (const key of ['level', 'score', 'lines', 'fallTimer', 'lockTimer', 'lockResets', 'clearTimer']) game[key] = s[key];
  game.nextQueue = [...s.nextQueue]; game.bag.remaining = [...s.bag]; game.clearRows = [...s.clearRows];
  game.events = []; // Replaying a save must never replay scoring, sound, or particles.
  return game;
}

export class ProgressStore {
  constructor(storage) {
    try { this.storage = storage === undefined ? globalThis.localStorage : storage; } catch { this.storage = null; }
    this.error = null;
  }
  load() {
    this.error = null;
    try {
      const text = this.storage?.getItem(KEY);
      if (!text) return null;
      const game = restore(JSON.parse(text));
      if (!game) this.error = 'Saved game could not be read. You can start a new game.';
      return game;
    } catch { this.error = 'Saved game is unavailable. You can still play.'; return null; }
  }
  save(game) {
    try {
      if (!this.storage) throw new Error('Storage unavailable');
      if (game.over) return this.clear();
      this.storage.setItem(KEY, JSON.stringify(snapshot(game))); this.error = null; return true;
    } catch { this.error = 'Progress could not be saved. Keep this window open to continue.'; return false; }
  }
  clear() {
    try { this.storage?.removeItem(KEY); return Boolean(this.storage); }
    catch { this.error = 'The previous save could not be removed.'; return false; }
  }
}
