/** Pure Tetris rules. This module needs neither a browser nor a canvas. */

export const COLORS = Object.freeze({
  I: '#46d8e6', O: '#f5cb54', T: '#ac84f7', S: '#61d699',
  Z: '#f47086', J: '#649bf5', L: '#faa963',
});

const KINDS = Object.freeze(Object.keys(COLORS));

// Every spawn shape occupies a four-by-four box. Freeze the shared geometry;
// moving a Piece changes its own position, never these templates.
export const SHAPES = Object.freeze(Object.fromEntries([
  ['I', [[0, 1], [1, 1], [2, 1], [3, 1]]],
  ['O', [[1, 0], [2, 0], [1, 1], [2, 1]]],
  ['T', [[1, 0], [0, 1], [1, 1], [2, 1]]],
  ['S', [[1, 0], [2, 0], [0, 1], [1, 1]]],
  ['Z', [[0, 0], [1, 0], [1, 1], [2, 1]]],
  ['J', [[0, 0], [0, 1], [1, 1], [2, 1]]],
  ['L', [[2, 0], [0, 1], [1, 1], [2, 1]]],
].map(([kind, cells]) => [kind, Object.freeze(cells.map(cell => Object.freeze(cell)))])));

const LINE_POINTS = Object.freeze([0, 100, 300, 500, 800]);
const KICKS = Object.freeze([[0, 0], [-1, 0], [1, 0], [-2, 0], [2, 0], [0, -1], [0, -2]]
  .map(offset => Object.freeze(offset)));

// Smooth geometric progression: 800 ms at level 1, 55 ms at level 25.
export function fallInterval(level) {
  const progress = (Math.max(1, Math.min(25, level)) - 1) / 24;
  return 0.8 * (0.055 / 0.8) ** progress;
}

const turns = rotation => ((rotation % 4) + 4) % 4;

export class Piece {
  constructor(kind, x = 3, y = -1, rotation = 0) {
    if (!KINDS.includes(kind)) throw new RangeError(`Unknown tetromino: ${kind}`);
    this.kind = kind;
    this.x = x;
    this.y = y;
    this.rotation = turns(rotation);
  }

  /** Local coordinates after clockwise quarter turns around the shape pivot. */
  localCells(rotation = this.rotation) {
    let cells = SHAPES[this.kind].map(([x, y]) => [x, y]);
    if (this.kind === 'O') return cells;
    const pivotTwice = this.kind === 'I' ? 3 : 2;
    for (let turn = 0; turn < turns(rotation); turn += 1) {
      cells = cells.map(([x, y]) => [pivotTwice - y, x]);
    }
    return cells;
  }

  /** Board coordinates, with optional overrides for collision checks. */
  cells(rotation = this.rotation, x = this.x, y = this.y) {
    return this.localCells(rotation).map(([cx, cy]) => [cx + x, cy + y]);
  }

  copy() {
    return new Piece(this.kind, this.x, this.y, this.rotation);
  }
}

export class Bag {
  constructor(random = Math.random) {
    this.random = random;
    this.remaining = [];
  }

  /** Deal every piece once before shuffling another fair seven-piece bag. */
  next() {
    if (this.remaining.length === 0) {
      this.remaining = [...KINDS];
      for (let index = this.remaining.length - 1; index > 0; index -= 1) {
        const other = Math.floor(this.random() * (index + 1));
        [this.remaining[index], this.remaining[other]] = [this.remaining[other], this.remaining[index]];
      }
    }
    return this.remaining.pop();
  }
}

export class Board {
  constructor(cols = 10, rows = 20) {
    this.cols = cols;
    this.rows = rows;
    this.grid = Array.from({ length: rows }, () => Array(cols).fill(null));
  }

  fits(piece, dx = 0, dy = 0, rotation = piece.rotation) {
    return piece.cells(rotation, piece.x + dx, piece.y + dy).every(([x, y]) => {
      if (x < 0 || x >= this.cols || y >= this.rows) return false;
      return y < 0 || this.grid[y][x] === null;
    });
  }

  /** Settle a legal piece; report cells above the board without indexing them. */
  lock(piece) {
    if (!this.fits(piece)) throw new RangeError('Cannot lock an overlapping or out-of-bounds piece');
    let topOut = false;
    for (const [x, y] of piece.cells()) {
      if (y < 0) topOut = true;
      else this.grid[y][x] = piece.kind;
    }
    return topOut;
  }

  fullRows() {
    return this.grid.flatMap((row, index) => row.every(cell => cell !== null) ? [index] : []);
  }

  clearRows(rows) {
    const selected = new Set(rows);
    for (const row of selected) {
      if (!Number.isInteger(row) || row < 0 || row >= this.rows) {
        throw new RangeError('Row index is outside the board');
      }
    }
    const survivors = this.grid.filter((_, index) => !selected.has(index));
    const blanks = Array.from({ length: selected.size }, () => Array(this.cols).fill(null));
    this.grid = [...blanks, ...survivors];
    return selected.size;
  }
}

export class Game {
  constructor(startLevel = 1, random = Math.random) {
    this.board = new Board();
    this.bag = new Bag(random);
    this.nextQueue = Array.from({ length: 3 }, () => this.bag.next());
    this.startLevel = Number.isFinite(startLevel) ? Math.max(1, Math.min(25, Math.floor(startLevel))) : 1;
    this.level = this.startLevel;
    this.lines = 0;
    this.score = 0;
    this.active = null;
    this.over = false;
    this.fallTimer = 0;
    this.lockTimer = 0;
    this.lockResets = 0;
    this.clearRows = [];
    this.clearTimer = 0;
    this.events = [];
    this.spawn();
  }

  emit(type, data = null) {
    this.events.push({ type, data });
  }

  spawn(kind = null) {
    if (kind === null) {
      kind = this.nextQueue.shift();
      this.nextQueue.push(this.bag.next());
    }
    this.active = new Piece(kind);
    this.fallTimer = 0;
    this.lockTimer = 0;
    this.lockResets = 0;
    if (!this.board.fits(this.active)) this.endGame();
  }

  canAct() {
    return this.active !== null && !this.over && this.clearRows.length === 0;
  }

  grounded() {
    return this.active !== null && !this.board.fits(this.active, 0, 1);
  }

  resetLock(wasGrounded) {
    // A finite budget prevents endlessly spinning a landed piece.
    if (wasGrounded && this.lockResets < 15) {
      this.lockTimer = 0;
      this.lockResets += 1;
    }
  }

  move(dx, dy = 0, soft = false) {
    if (!this.canAct() || !this.board.fits(this.active, dx, dy)) return false;
    const wasGrounded = this.grounded();
    this.active.x += dx;
    this.active.y += dy;
    if (soft && dy > 0) this.score += dy;
    if (dx !== 0) {
      this.resetLock(wasGrounded);
      this.emit('move');
    }
    return true;
  }

  rotate(direction = 1) {
    if (!this.canAct()) return false;
    const rotation = turns(this.active.rotation + direction);
    const wasGrounded = this.grounded();
    for (const [dx, dy] of KICKS) {
      if (this.board.fits(this.active, dx, dy, rotation)) {
        this.active.x += dx;
        this.active.y += dy;
        this.active.rotation = rotation;
        this.resetLock(wasGrounded);
        this.emit('rotate');
        return true;
      }
    }
    return false;
  }

  ghost() {
    if (!this.canAct()) return null;
    const ghost = this.active.copy();
    while (this.board.fits(ghost, 0, 1)) ghost.y += 1;
    return ghost;
  }

  hardDrop() {
    if (!this.canAct()) return 0;
    const landing = this.ghost();
    const distance = landing.y - this.active.y;
    this.active.y = landing.y;
    this.score += distance * 2;
    this.emit('hard_drop', { kind: this.active.kind, cells: this.active.cells() });
    this.lock();
    return distance;
  }

  lock() {
    if (!this.canAct()) return;
    const topOut = this.board.lock(this.active);
    this.emit('lock');
    this.active = null;
    if (topOut) {
      this.endGame();
      return;
    }
    const rows = this.board.fullRows();
    if (rows.length > 0) {
      this.clearRows = rows;
      this.clearTimer = 0.32;
    } else this.spawn();
  }

  awardLines(count) {
    if (!Number.isInteger(count) || count < 1 || count > 4) {
      throw new RangeError('A piece can clear one to four rows');
    }
    this.score += LINE_POINTS[count] * this.level;
    this.lines += count;
    const previous = this.level;
    this.level = this.startLevel + Math.floor(this.lines / 10);
    this.emit(count === 4 ? 'tetris' : 'line_clear', count);
    if (this.level > previous) this.emit('level_up');
  }

  finishClear() {
    if (this.clearRows.length === 0 || this.over) return;
    const rows = this.clearRows;
    this.clearRows = [];
    this.clearTimer = 0;
    const count = this.board.clearRows(rows);
    this.awardLines(count);
    if (count === 4) this.emit('clear_burst', [...rows]);
    this.spawn();
  }

  endGame() {
    if (this.over) return;
    this.over = true;
    this.emit('game_over');
  }

  /** Advance timers in seconds; cap long frames so focus changes cannot drop a stack. */
  update(dt) {
    dt = Number.isFinite(dt) ? Math.max(0, Math.min(dt, 0.1)) : 0;
    if (this.clearRows.length > 0 && !this.over) {
      this.clearTimer = Math.max(0, this.clearTimer - dt);
      if (this.clearTimer <= 0) this.finishClear();
      return;
    }
    if (!this.canAct()) return;
    this.fallTimer += dt;
    const interval = fallInterval(this.level);
    while (this.fallTimer >= interval) {
      this.fallTimer -= interval;
      if (!this.move(0, 1)) {
        this.fallTimer = 0;
        break;
      }
    }
    if (this.grounded()) {
      this.lockTimer += dt;
      if (this.lockTimer >= 0.5) this.lock();
    }
  }
}
