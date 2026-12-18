/** Browser UI, canvas drawing, and the six-screen application state machine. */
import { Game, Piece, COLORS } from './engine.js';
import { AudioManager } from './audio.js';
import { PreferencesStore, ScoreManager } from './storage.js';
import { KeyRepeater } from './input.js';
import { ACTION_LABELS, KeyboardBindings } from './bindings.js';
import { ProgressStore } from './progress.js';
import { vibrate, registerOffline } from './mobile.js';

const STATE = Object.freeze({ MENU: 'MENU', PLAYING: 'PLAYING', PAUSED: 'PAUSED', GAME_OVER: 'GAME_OVER', SETTINGS: 'SETTINGS', HIGH_SCORES: 'HIGH_SCORES' });
const $ = id => document.getElementById(id);
const escape = text => String(text).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const button = (label, command, primary = false) => `<button class="menu-button${primary ? ' primary' : ''}" data-command="${command}">${label}</button>`;
const write = (id, value) => {
  const element = $(id), text = String(value);
  if (element.textContent !== text) element.textContent = text;
  // Let number text fit its own card without changing the score or abbreviating it.
  if (['score', 'level', 'lines', 'best-score'].includes(id)) element.style.setProperty?.('--digits', text.length);
};
const CANVAS_THEMES = Object.freeze({
  dark: Object.freeze({ background: '#0a101c', grid: '#1c293c', ghost: null, edge: null, chrome: '#0c111d' }),
  light: Object.freeze({ background: '#eaf0f8', grid: '#c3cfdf', ghost: '#526885', edge: '#304763', chrome: '#edf3fa' })
});

class Renderer {
  constructor() {
    this.canvas = $('board');
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = 300 * ratio; this.canvas.height = 600 * ratio;
    this.ctx = this.canvas.getContext('2d'); this.ctx.scale(ratio, ratio);
    this.particles = []; this.palette = CANVAS_THEMES.dark;
  }

  block(ctx, x, y, kind, size = 30, ghost = false) {
    ctx.fillStyle = COLORS[kind]; ctx.strokeStyle = ghost && this.palette.ghost ? this.palette.ghost : COLORS[kind];
    if (ghost) {
      ctx.lineWidth = 1.6; ctx.strokeRect(x + 4, y + 4, size - 8, size - 8); return;
    }
    ctx.beginPath(); ctx.roundRect(x + 1, y + 1, size - 2, size - 2, 3); ctx.fill();
    if (this.palette.edge) { ctx.strokeStyle = this.palette.edge; ctx.lineWidth = 1.1; ctx.stroke(); }
    ctx.fillStyle = '#ffffff50'; ctx.fillRect(x + 4, y + 3, size - 8, 2);
    ctx.fillStyle = '#00000010'; ctx.fillRect(x + 3, y + size - 4, size - 6, 2);
  }

  piece(piece, ghost = false) {
    if (!piece) return;
    for (const [x, y] of piece.cells()) if (y >= 0) this.block(this.ctx, x * 30, y * 30, piece.kind, 30, ghost);
  }

  preview(id, kind, dim = false, compact = false) {
    const canvas = $(id);
    // Crop preview whitespace on phones so all three shapes remain easy to recognize.
    const previewWidth = compact ? 112 : 156, previewHeight = compact ? 56 : 94;
    if (canvas.width !== previewWidth || canvas.height !== previewHeight) { canvas.width = previewWidth; canvas.height = previewHeight; }
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!kind) {
      ctx.fillStyle = '#61738f'; ctx.font = '12px Segoe UI, sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('EMPTY', canvas.width / 2, canvas.height / 2 + 4); return;
    }
    const cells = new Piece(kind).localCells(), size = 24;
    const left = Math.min(...cells.map(cell => cell[0])), top = Math.min(...cells.map(cell => cell[1]));
    const width = (Math.max(...cells.map(cell => cell[0])) - left + 1) * size;
    const height = (Math.max(...cells.map(cell => cell[1])) - top + 1) * size;
    ctx.globalAlpha = dim ? 0.35 : 1;
    for (const [x, y] of cells) this.block(ctx, (canvas.width - width) / 2 + (x - left) * size, (canvas.height - height) / 2 + (y - top) * size, kind, size);
    ctx.globalAlpha = 1;
  }

  emit(x, y, color, count) {
    for (let i = 0; i < count; i++) this.particles.push({ x, y, vx: (Math.random() - 0.5) * 230, vy: -30 - Math.random() * 180, life: 0.3 + Math.random() * 0.4, color });
    this.particles = this.particles.slice(-650);
  }

  event(event) {
    if (event.type === 'hard_drop') {
      for (const [x, y] of event.data.cells) if (y >= 0) this.emit((x + 0.5) * 30, (y + 1) * 30, COLORS[event.data.kind], 8);
    } else if (event.type === 'clear_burst') {
      const colors = Object.values(COLORS);
      for (const row of event.data) for (let col = 0; col < 10; col++) this.emit((col + 0.5) * 30, (row + 0.5) * 30, colors[Math.floor(Math.random() * 7)], 5);
    }
  }

  update(dt) {
    for (const p of this.particles) { p.life -= dt; p.vy += 400 * dt; p.x += p.vx * dt; p.y += p.vy * dt; }
    this.particles = this.particles.filter(p => p.life > 0);
  }

  draw(app) {
    const game = app.game, ctx = this.ctx;
    this.palette = CANVAS_THEMES[app.preferences.theme] || CANVAS_THEMES.dark;
    ctx.fillStyle = this.palette.background; ctx.fillRect(0, 0, 300, 600);
    ctx.strokeStyle = this.palette.grid; ctx.lineWidth = 0.7;
    for (let x = 0; x <= 300; x += 30) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, 600); ctx.stroke(); }
    for (let y = 0; y <= 600; y += 30) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(300, y); ctx.stroke(); }
    game.board.grid.forEach((row, y) => row.forEach((kind, x) => { if (kind) this.block(ctx, x * 30, y * 30, kind); }));
    if (app.preferences.ghost) this.piece(game.ghost(), true);
    this.piece(game.active);
    if (game.clearRows.length) {
      ctx.fillStyle = app.preferences.theme === 'light' ? (Math.floor(game.clearTimer * 22) % 2 ? '#3174b788' : '#3174b733') : (Math.floor(game.clearTimer * 22) % 2 ? '#e6faffb8' : '#e6faff40');
      for (const row of game.clearRows) ctx.fillRect(0, row * 30, 300, 30);
    }
    for (const p of this.particles) { ctx.globalAlpha = Math.min(1, p.life / 0.25); ctx.fillStyle = p.color; ctx.fillRect(p.x, p.y, 3, 3); }
    ctx.globalAlpha = 1;
    game.nextQueue.forEach((kind, index) => this.preview(`next-${index}`, kind, false, app.mobileUI));
    write('score', game.score.toLocaleString()); write('level', game.level); write('lines', game.lines);
    write('level-hint', `${10 - game.lines % 10} lines to next level`);
    $('progress-fill').style.width = `${game.lines % 10 * 10}%`;
    write('best-score', (app.scores.scores[0]?.score || 0).toLocaleString());
    write('game-status', app.state === STATE.PAUSED ? 'PAUSED' : game.over ? 'GAME OVER' : 'MARATHON');
    write('mute-button', app.audio.muted ? 'Sound off' : 'Sound on');
    $('mute-button').setAttribute('aria-label', app.audio.muted ? 'Unmute audio' : 'Mute audio');
    const muteKey = app.bindings.label('mute');
    write('audio-status', app.audio.muted ? `MUTED · ${muteKey} to unmute` : `VOL ${Math.round(app.preferences.volume * 100)}% · ${muteKey} to mute · ${app.bindings.label('quieter')} / ${app.bindings.label('louder')}`);
  }
}

class Application {
  constructor() {
    this.preferences = PreferencesStore.load(); this.scores = new ScoreManager();
    this.progress = new ProgressStore(); this.savedGame = this.progress.load();
    this.sessionActive = false; this.autosaveTime = 0; this.saveWarning = false;
    this.applyTheme();
    this.bindings = new KeyboardBindings(); this.captureAction = null;
    this.controlStatus = 'Choose a key button to change it.'; this.controlError = false;
    this.audio = new AudioManager(this.preferences); this.renderer = new Renderer();
    this.game = new Game(this.preferences.startLevel); this.state = STATE.MENU;
    this.controlsOpen = false; this.returnState = STATE.MENU; this.menuSelection = 0;
    this.enteringName = false; this.playerName = ''; this.submitted = false;
    this.repeater = new KeyRepeater(action => this.perform(action));
    this.touchActions = new Map(); this.lastFrame = performance.now(); this.toastTimer = null;
    this.mobileUI = this.isMobileScreen();
    document.documentElement.classList?.toggle('mobile-ui', this.mobileUI);
    this.bindEvents(); this.updateBindingHints(); this.renderPanel();
    this.frame = this.frame.bind(this); requestAnimationFrame(this.frame);
    if (this.progress.error) this.toast(this.progress.error);
    void registerOffline(message => this.toast(message));
  }

  applyTheme() {
    const theme = CANVAS_THEMES[this.preferences.theme] ? this.preferences.theme : 'dark';
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', CANVAS_THEMES[theme].chrome);
    if (typeof CustomEvent === 'function') document.dispatchEvent?.(new CustomEvent('tetris-theme-change', { detail: { theme } }));
  }

  fitBoard() {
    const area = document.querySelector('.board-section');
    if (!this.mobileUI || !area?.getBoundingClientRect) return;
    const box = area.getBoundingClientRect();
    area.style.setProperty('--board-width', `${Math.max(0, Math.min((box.height - 8) / 2, box.width - 8))}px`);
  }

  isMobileScreen() {
    return Boolean(document.documentElement.dataset.native === 'android' || globalThis.Capacitor?.isNativePlatform?.() ||
      window.matchMedia?.(document.documentElement.dataset.mobileQuery || '(max-width: 760px), (pointer: coarse)').matches);
  }

  updateUIMode() {
    const mobile = this.isMobileScreen();
    if (mobile === this.mobileUI) return;
    this.mobileUI = mobile; this.captureAction = null;
    document.documentElement.classList?.toggle('mobile-ui', mobile);
    this.updateBindingHints(); this.renderPanel();
  }

  bindEvents() {
    window.addEventListener('resize', () => { this.updateUIMode(); this.fitBoard(); });
    if (typeof ResizeObserver === 'function') {
      this.boardObserver = new ResizeObserver(() => this.fitBoard());
      this.boardObserver.observe(document.querySelector('.board-section'));
    }
    document.addEventListener('pointerdown', () => { void this.audio.unlock(); });
    document.addEventListener('keydown', event => this.keydown(event));
    document.addEventListener('keyup', event => this.repeater.release(this.bindings.actionFor(event.code), `key:${event.code}`));
    $('board').addEventListener('blur', () => this.repeater.clear());
    document.addEventListener('focusin', event => {
      if (this.state === STATE.PLAYING && event.target !== $('board')) this.repeater.clear();
    });
    document.addEventListener('click', event => {
      const control = event.target.closest('[data-command]');
      if (control && !control.disabled) this.command(control.dataset.command);
    });
    $('mute-button').addEventListener('click', () => this.command('mute'));
    $('brand').addEventListener('click', event => { event.preventDefault(); this.command('menu'); });
    window.addEventListener('blur', () => this.focusLost());
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.focusLost(); });
    window.addEventListener('pagehide', event => { this.saveProgress(); if (!event.persisted) this.audio.close(); });
    window.addEventListener('pageshow', event => { if (event.persisted) this.lastFrame = performance.now(); });
    $('panel').addEventListener('submit', event => { event.preventDefault(); if (this.enteringName) this.submitScore(); });
    $('panel').addEventListener('input', event => {
      if (event.target.id === 'player-name') this.playerName = event.target.value;
      if (event.target.id === 'volume') { this.audio.setVolume(Number(event.target.value)); this.savePreferences(); $('volume-value').textContent = `${Math.round(this.preferences.volume * 100)}%`; }
    });
    for (const control of document.querySelectorAll('[data-touch]')) {
      control.addEventListener('pointerdown', event => {
        event.preventDefault();
        if (this.state !== STATE.PLAYING || (event.button !== undefined && event.button !== 0)
          || this.touchActions.has(event.pointerId)) return;
        control.setPointerCapture(event.pointerId); const action = control.dataset.touch;
        this.touchActions.set(event.pointerId, action); $('board').focus({ preventScroll: true }); this.playAction(action, `touch:${event.pointerId}`);
      });
      const release = event => {
        const action = this.touchActions.get(event.pointerId);
        this.touchActions.delete(event.pointerId);
        this.repeater.release(action, `touch:${event.pointerId}`);
      };
      control.addEventListener('pointerup', release); control.addEventListener('pointercancel', release);
      control.addEventListener('lostpointercapture', release); control.addEventListener('contextmenu', event => event.preventDefault());
    }
  }

  focusLost() {
    this.repeater.clear(); this.touchActions.clear();
    if (this.captureAction) this.cancelCapture();
    if (this.state === STATE.PLAYING) this.setState(STATE.PAUSED);
  }

  setState(state) {
    this.repeater.clear(); this.touchActions.clear(); this.menuSelection = 0;
    this.captureAction = null;
    this.saveProgress();
    this.state = state; this.controlsOpen = false; this.renderPanel();
    if (state === STATE.PLAYING) $('board').focus({ preventScroll: true });
  }

  startGame() {
    this.sessionActive = false; this.savedGame = null; this.progress.clear();
    this.game = new Game(this.preferences.startLevel); this.enteringName = false;
    this.submitted = false; this.playerName = ''; this.renderer.particles = [];
    this.sessionActive = true;
    this.setState(STATE.PLAYING);
  }

  openPanel(state, controls = false) {
    if (![STATE.SETTINGS, STATE.HIGH_SCORES].includes(this.state) && !this.controlsOpen) this.returnState = this.state === STATE.PLAYING ? STATE.PAUSED : this.state;
    this.setState(state); this.controlsOpen = controls; this.renderPanel();
  }

  command(command) {
    if (command.startsWith('bind-')) { this.beginCapture(command.slice(5)); return; }
    if (command === 'reset-controls') {
      this.captureAction = null; this.repeater.clear(); this.bindings.reset();
      this.controlStatus = this.bindings.error || 'Default controls restored.';
      this.controlError = Boolean(this.bindings.error);
      this.updateBindingHints(); this.renderPanel('reset-controls'); return;
    }
    if (command === 'continue') {
      if (!this.sessionActive && this.savedGame) { this.game = this.savedGame; this.savedGame = null; this.sessionActive = true; }
      if (this.sessionActive && !this.game.over) this.setState(STATE.PAUSED);
      return;
    }
    if (command.startsWith('theme-') && Object.hasOwn(CANVAS_THEMES, command.slice(6))) {
      this.preferences.theme = command.slice(6); this.applyTheme();
      this.savePreferences(); this.renderPanel(command); return;
    }
    if (command === 'theme') {
      this.preferences.theme = this.preferences.theme === 'dark' ? 'light' : 'dark';
      this.applyTheme();
      this.savePreferences(); this.renderPanel('theme'); return;
    }
    if (command === 'play' || command === 'restart') { this.startGame(); return; }
    if (command === 'resume') { this.setState(STATE.PLAYING); return; }
    if (command === 'menu') { if (this.enteringName) this.submitScore(); this.setState(STATE.MENU); return; }
    if (command === 'pause') {
      if (this.state === STATE.PLAYING) this.setState(STATE.PAUSED);
      else if (this.state === STATE.PAUSED) this.setState(STATE.PLAYING);
      return;
    }
    if (command === 'scores') { this.openPanel(STATE.HIGH_SCORES); return; }
    if (command === 'settings') { this.openPanel(STATE.SETTINGS); return; }
    if (command === 'controls') { this.openPanel(STATE.MENU, true); return; }
    if (command === 'back') { this.setState(this.returnState); return; }
    if (command === 'mute') { this.audio.toggleMute(); this.preferences.muted = this.audio.muted; this.savePreferences(); this.toast(this.audio.muted ? 'Audio muted' : 'Audio on'); return; }
    if (command === 'save-score') { this.submitScore(); return; }
    if (command.startsWith('toggle-')) {
      const name = command.slice(7); this.preferences[name] = !this.preferences[name];
      if (name === 'muted') this.audio.muted = this.preferences.muted;
      if (name === 'vibration') vibrate(this.preferences, 'cw');
      this.audio.sync(); this.savePreferences(); this.renderPanel(command); return;
    }
    if (command === 'level-minus' || command === 'level-plus') {
      this.preferences.startLevel = Math.max(1, Math.min(25, this.preferences.startLevel + (command === 'level-plus' ? 1 : -1)));
      this.savePreferences(); this.renderPanel(command);
    }
  }

  playAction(action, source = action) { if (['left', 'right', 'down'].includes(action)) this.repeater.press(action, source); else this.perform(action); }

  perform(action) {
    if (this.state !== STATE.PLAYING) return;
    vibrate(this.preferences, action);
    if (action === 'left') this.game.move(-1);
    else if (action === 'right') this.game.move(1);
    else if (action === 'down') this.game.move(0, 1, true);
    else if (action === 'cw') this.game.rotate(1);
    else if (action === 'ccw') this.game.rotate(-1);
    else if (action === 'drop') this.game.hardDrop();
  }

  updateBindingHints() {
    for (const hint of document.querySelectorAll('[data-key-hint]')) {
      hint.textContent = hint.dataset.keyHint.split(',').map(action => this.bindings.label(action)).join(' / ');
    }
    $('mute-button').title = `Mute (${this.bindings.label('mute')})`;
    $('board').setAttribute('aria-label', this.mobileUI ? 'Tetris board. Use the touch controls below to move, rotate, or drop your piece.' : `Tetris board. Move with ${this.bindings.label('left')} and ${this.bindings.label('right')}. Soft drop ${this.bindings.label('down')}. Rotate ${this.bindings.label('cw')} or ${this.bindings.label('ccw')}. Hard drop ${this.bindings.label('drop')}. Escape pauses.`);
  }

  beginCapture(action) {
    if (!this.controlsOpen || !Object.hasOwn(ACTION_LABELS, action)) return;
    this.repeater.clear(); this.touchActions.clear(); this.captureAction = action;
    this.controlStatus = `Press a key for ${ACTION_LABELS[action].toLowerCase()}. Esc cancels.`;
    this.controlError = false; this.renderPanel(`bind-${action}`);
  }

  cancelCapture() {
    const previous = this.captureAction; this.captureAction = null;
    this.controlStatus = 'Key change cancelled.'; this.controlError = false;
    if (this.controlsOpen) this.renderPanel(previous ? `bind-${previous}` : null);
  }

  captureKey(event) {
    event.preventDefault();
    if (event.repeat || event.isComposing) return;
    if (event.code === 'Escape') { this.cancelCapture(); return; }
    const action = this.captureAction;
    const result = event.ctrlKey || event.altKey || event.metaKey
      ? { ok: false, error: 'Use a single key without Ctrl, Alt, or the Windows/Command key.' }
      : this.bindings.rebind(action, event.code);
    if (result.ok) {
      this.captureAction = null; this.repeater.clear();
      this.controlStatus = result.error || `${ACTION_LABELS[action]} set to ${this.bindings.label(action)}. Saved in this browser.`;
      this.updateBindingHints();
    } else this.controlStatus = result.error;
    this.controlError = Boolean(result.error);
    this.renderPanel(`bind-${action}`);
  }

  keydown(event) {
    void this.audio.unlock();
    if (this.captureAction) { this.captureKey(event); return; }
    if (event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.target instanceof HTMLInputElement && event.target.id === 'player-name') {
      if (event.code === 'Escape') { event.preventDefault(); if (this.enteringName) this.submitScore(); else this.command('back'); }
      return;
    }
    const menuNavigation = this.state !== STATE.PLAYING && ['ArrowUp', 'ArrowDown', 'Enter', 'NumpadEnter', 'Space', 'Tab'].includes(event.code);
    const action = menuNavigation ? undefined : this.bindings.actionFor(event.code);
    if (this.controlsOpen && event.repeat) { event.preventDefault(); return; }
    if (event.target instanceof HTMLInputElement && !['mute', 'louder', 'quieter', 'pause'].includes(action)) return;
    // Keep native keyboard activation working for focused menu/header buttons.
    if (event.target instanceof HTMLButtonElement && ['Enter', 'NumpadEnter', 'Space'].includes(event.code)) return;
    if (this.state === STATE.PLAYING && event.target !== $('board') && !['mute', 'louder', 'quieter', 'pause'].includes(action)) return;
    if (this.state === STATE.SETTINGS && !['mute', 'louder', 'quieter', 'pause'].includes(action)) return;
    if (action || ['Enter', 'NumpadEnter', 'ArrowUp', 'ArrowDown'].includes(event.code)) event.preventDefault();
    if (event.repeat) return;
    if (!this.controlsOpen && action === 'mute') { this.command('mute'); return; }
    if (!this.controlsOpen && (action === 'louder' || action === 'quieter')) {
      this.audio.setVolume(Math.round((this.preferences.volume + (action === 'louder' ? 0.05 : -0.05)) * 100) / 100);
      if ($('volume')) {
        $('volume').value = String(this.preferences.volume);
        $('volume-value').textContent = `${Math.round(this.preferences.volume * 100)}%`;
      }
      this.savePreferences(); this.toast(this.mobileUI ? 'Volume adjusted' : `Volume ${Math.round(this.preferences.volume * 100)}%`); return;
    }
    if (this.state === STATE.PLAYING) {
      if (action === 'pause') this.command('pause');
      else if (action === 'restart') this.startGame();
      else this.playAction(action, `key:${event.code}`);
      return;
    }
    if (event.code === 'Escape' || action === 'pause' && this.state === STATE.PAUSED && !this.controlsOpen) {
      if (this.state === STATE.PAUSED) this.command('resume');
      else if (this.state === STATE.GAME_OVER) this.command('menu');
      else if (this.state !== STATE.MENU || this.controlsOpen) this.command('back');
      return;
    }
    if (!this.controlsOpen && action === 'restart' && [STATE.PAUSED, STATE.GAME_OVER].includes(this.state)) { this.startGame(); return; }
    if (this.state === STATE.SETTINGS) return; // Native Tab, Enter, and range controls remain accessible.
    const buttons = [...$('panel').querySelectorAll('.menu-button:not(:disabled)')];
    if (!buttons.length) return;
    if (event.code === 'ArrowUp' || event.code === 'ArrowDown') {
      const focused = buttons.indexOf(document.activeElement);
      const current = focused >= 0 ? focused : this.menuSelection;
      this.menuSelection = (current + (event.code === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
      buttons.forEach((control, index) => control.classList.toggle('selected', index === this.menuSelection));
      buttons[this.menuSelection].focus({ preventScroll: true });
    } else if (['Enter', 'NumpadEnter', 'Space'].includes(event.code)) buttons[Math.min(this.menuSelection, buttons.length - 1)].click();
  }

  /** Save on pause, navigation, backgrounding, and every second during play. */
  saveProgress() {
    if (!this.sessionActive) return;
    if (this.game.over) {
      if (!this.progress.clear()) this.toast(this.progress.error || 'The previous save could not be removed.');
      this.sessionActive = false; this.savedGame = null; return;
    }
    if (!this.progress.save(this.game) && !this.saveWarning) { this.saveWarning = true; this.toast(this.progress.error); }
  }

  savePreferences() { if (!PreferencesStore.save(this.preferences)) this.toast('Settings apply for this session. Browser storage is unavailable.'); }

  submitScore() {
    if (this.submitted || !this.enteringName) return;
    this.scores.add(this.playerName.trim() || 'PLAYER', this.game.score, this.game.level);
    this.submitted = true; this.enteringName = false;
    if (this.scores.error) this.toast(this.scores.error);
    this.setState(STATE.GAME_OVER);
  }

  toast(message) {
    clearTimeout(this.toastTimer); $('toast').textContent = message; $('toast').classList.add('visible');
    this.toastTimer = setTimeout(() => $('toast').classList.remove('visible'), 2800);
  }

  renderPanel(restoreCommand = null) {
    const overlay = $('overlay'), panel = $('panel');
    document.querySelector('.app-shell').inert = this.state !== STATE.PLAYING;
    if (this.state === STATE.PLAYING) { overlay.classList.add('hidden'); overlay.setAttribute('aria-hidden', 'true'); overlay.inert = true; return; }
    overlay.classList.remove('hidden'); overlay.removeAttribute('aria-hidden'); overlay.inert = false;
    panel.classList.toggle('wide', this.state === STATE.HIGH_SCORES || this.controlsOpen);
    panel.classList.toggle('controls-editor', this.controlsOpen);
    if (this.controlsOpen) panel.innerHTML = this.controlsPanel();
    else if (this.state === STATE.MENU) panel.innerHTML = `<p class="eyebrow">FIND YOUR FLOW</p><h1 id="panel-title" class="hero-title">TETRIS</h1><p class="panel-subtitle">A familiar game. A fresh state of mind.</p><div class="menu-motif" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div><div class="menu-actions">${(this.sessionActive && !this.game.over) || this.savedGame ? button('Continue saved game', 'continue', true) : ''}${button('Play new game', 'play', !this.sessionActive && !this.savedGame)}${button('High scores', 'scores')}${button('Controls', 'controls')}${button('Settings', 'settings')}</div><p class="menu-footnote">${this.mobileUI ? 'Your next great game starts here.' : 'Up / Down to choose · Enter to play<br>Keyboard and touch ready'}</p>`;
    else if (this.state === STATE.PAUSED) panel.innerHTML = `<p class="eyebrow">TAKE A BREATH</p><h1 id="panel-title">Paused</h1><p class="panel-subtitle">Your board is kept on this device when storage is available.</p><div class="menu-actions">${button('Resume', 'resume', true)}${button('Restart', 'restart')}${button('Main menu', 'menu')}</div><p class="menu-footnote">${this.mobileUI ? 'Tap Resume when you’re ready.' : escape(this.bindings.label('pause')) + ' to resume'}</p>`;
    else if (this.state === STATE.GAME_OVER) panel.innerHTML = this.gameOverPanel();
    else if (this.state === STATE.HIGH_SCORES) panel.innerHTML = this.highScoresPanel();
    else if (this.state === STATE.SETTINGS) panel.innerHTML = this.settingsPanel();
    this.menuSelection = 0;
    if (this.enteringName && this.state === STATE.GAME_OVER) $('player-name')?.focus({ preventScroll: true });
    else (restoreCommand ? panel.querySelector(`[data-command="${restoreCommand}"]:not(:disabled)`) : null)?.focus({ preventScroll: true });
    if (!panel.contains(document.activeElement)) panel.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
  }

  controlsPanel() {
    if (this.mobileUI) return `<p class="eyebrow">MAKE YOUR MOVE</p><h1 id="panel-title">How to play</h1><div class="mobile-help"><p><strong>Move & rotate</strong>Hold the left or right arrow to slide. Tap Rotate to turn your piece.</p><p><strong>Choose your landing</strong>Hold Soft drop to fall faster. Tap Drop to land immediately. The outline shows your landing.</p><p><strong>Find your flow</strong>Fill a row to clear it. Every 10 lines raises your level. Pause any time; your progress saves on this device.</p></div>${button('Back', 'back')}`;
    const rows = Object.entries(ACTION_LABELS).map(([action, label]) => {
      const listening = action === this.captureAction;
      return `<div class="binding-row"><span>${label}</span><button class="menu-button binding-button${listening ? ' listening' : ''}" data-command="bind-${action}" aria-label="Change ${label.toLowerCase()} key, currently ${escape(this.bindings.label(action))}" aria-pressed="${listening}" aria-describedby="binding-help binding-status">${listening ? 'Press a key…' : escape(this.bindings.label(action))}</button></div>`;
    }).join('');
    return `<p class="eyebrow">MAKE YOUR MOVE</p><h1 id="panel-title">Controls</h1><p id="binding-help" class="binding-help">Click a key button, then press your new key.<br>Your controls save automatically in this browser.</p><p id="binding-status" class="binding-status${this.controlError ? ' error' : ''}" role="status" aria-live="polite">${escape(this.controlStatus)}</p><div class="controls-list binding-list">${rows}</div><p class="menu-footnote binding-safety">Esc always pauses or goes back. While editing, Esc cancels.<br>Touch buttons keep their original actions.</p><div class="controls-actions">${button('Restore defaults', 'reset-controls')}${button('Back', 'back')}</div>`;
  }

  gameOverPanel() {
    const title = this.enteringName ? 'New high score' : 'Game over';
    const summary = `<div class="final-score">${this.game.score.toLocaleString()}</div><p class="score-summary">Level ${this.game.level} · ${this.game.lines} lines</p>`;
    if (this.enteringName) return `<p class="eyebrow">A SCORE TO REMEMBER</p><h1 id="panel-title">${title}</h1>${summary}<form><label class="name-label" for="player-name">Your name</label><input id="player-name" name="player-name" maxlength="12" placeholder="PLAYER" autocomplete="off" value="${escape(this.playerName)}"><button type="submit" class="menu-button primary">Save score</button></form><p class="menu-footnote keyboard-help">Enter to save · Esc uses the current name</p>`;
    return `<p class="eyebrow">THERE’S ALWAYS ANOTHER GAME</p><h1 id="panel-title">${title}</h1>${summary}<div class="menu-actions">${button('Play again', 'play', true)}${button('High scores', 'scores')}${button('Main menu', 'menu')}</div>`;
  }

  highScoresPanel() {
    const rows = this.scores.scores.map((entry, index) => `<tr><td>${String(index + 1).padStart(2, '0')}</td><td class="name">${escape(entry.name)}</td><td>${entry.score.toLocaleString()}</td><td>${entry.level}</td><td>${escape(entry.date)}</td></tr>`).join('');
    return `<p class="eyebrow">YOUR PERSONAL LEADERBOARD</p><h1 id="panel-title">High scores</h1>${rows ? `<table class="score-table"><thead><tr><th>RANK</th><th>PLAYER</th><th>SCORE</th><th>LVL</th><th>DATE</th></tr></thead><tbody>${rows}</tbody></table>` : '<p class="empty-scores">Your first great game belongs here.<br>Play a round to set the score.</p>'}<p class="menu-footnote">Top 5 · Saved in this browser${this.scores.error ? `<br>${escape(this.scores.error)}` : ''}</p><div class="panel-divider"></div>${button('Back', 'back')}`;
  }

  settingsPanel() {
    const pref = this.preferences;
    const toggle = (name, label, hint) => `<div class="setting-row"><div>${label}<small>${hint}</small></div><button role="switch" aria-checked="${pref[name]}" aria-label="${label}" class="toggle" data-command="toggle-${name}"></button></div>`;
    const themes = [['light', 'Light'], ['dark', 'Dark']].map(([name, label]) => `<button class="theme-choice" data-command="theme-${name}" aria-label="${label} mode" aria-pressed="${pref.theme === name}"><span class="theme-swatch ${name}" aria-hidden="true"></span>${label}</button>`).join('');
    return `<p class="eyebrow">MAKE IT YOURS</p><h1 id="panel-title">Settings</h1><div class="theme-setting"><h2>Appearance</h2><p>Choose your atmosphere.</p><div class="theme-choices" role="group" aria-label="Color theme">${themes}</div></div>${toggle('muted', 'Mute all sound', 'Turn music and effects off together')}${toggle('music', 'Music', 'An original arcade loop')}${toggle('sfx', 'Sound effects', 'Feedback for every move')}${toggle('ghost', 'Ghost piece', 'See where your piece will land')}${toggle('vibration', 'Vibration', typeof navigator.vibrate === 'function' ? 'Optional feedback for rotation and hard drop' : 'Saved for supported devices')}<div class="setting-row"><div>Starting level<small>Applies to your next game</small></div><div class="stepper"><button data-command="level-minus" aria-label="Decrease starting level" ${pref.startLevel === 1 ? 'disabled' : ''}>−</button><output>${pref.startLevel}</output><button data-command="level-plus" aria-label="Increase starting level" ${pref.startLevel === 25 ? 'disabled' : ''}>+</button></div></div><div class="setting-row"><div>Volume<small id="volume-value">${Math.round(pref.volume * 100)}%</small></div><input id="volume" type="range" min="0" max="1" step="0.05" value="${pref.volume}" aria-label="Audio volume"></div><div class="panel-divider"></div>${button('Back', 'back')}<p class="menu-footnote">Your choices stay on this device.</p><p class="build-caption">Tetris Flow · 1.2.0</p>`;
  }

  frame(time) {
    const dt = Math.max(0, Math.min(0.1, (time - this.lastFrame) / 1000)); this.lastFrame = time;
    if (this.state === STATE.PLAYING) {
      this.repeater.update(dt); this.game.update(dt);
      this.autosaveTime += dt;
      if (this.autosaveTime >= 1) { this.autosaveTime = 0; this.saveProgress(); }
      if (this.game.over) {
        this.enteringName = this.scores.qualifies(this.game.score); this.playerName = '';
        this.setState(STATE.GAME_OVER);
      }
    }
    for (const event of this.game.events) {
      this.renderer.event(event); this.audio.play(event.type);
      if (event.type === 'tetris') this.toast('TETRIS! Four lines. Beautiful.');
      if (event.type === 'level_up') this.toast(`Level ${this.game.level}. Keep your flow.`);
    }
    this.game.events.length = 0;
    if ([STATE.PLAYING, STATE.GAME_OVER].includes(this.state)) this.renderer.update(dt);
    this.renderer.draw(this); requestAnimationFrame(this.frame);
  }
}

new Application();
