/** Keyboard names and frame-independent delayed auto-repeat. */
import { DEFAULT_BINDINGS } from './bindings.js';
export const KEY_ACTIONS = Object.freeze(Object.fromEntries([
  ...Object.entries(DEFAULT_BINDINGS).flatMap(([action, codes]) => codes.map(code => [code, action])),
  ['Escape', 'pause'],
]));

export class KeyRepeater {
  constructor(callback) { this.callback = callback; this.held = new Map(); this.horizontal = null; }
  clear() { this.held.clear(); this.horizontal = null; }
  press(action) {
    if (this.held.has(action)) return;
    this.held.set(action, 0.17);
    if (action !== 'down') this.horizontal = action;
    this.callback(action);
  }
  release(action) {
    this.held.delete(action);
    if (this.horizontal === action) this.horizontal = [...this.held.keys()].reverse().find(key => key !== 'down') ?? null;
  }
  update(dt) {
    for (const [action, timer] of this.held) {
      if (action !== 'down' && action !== this.horizontal) continue;
      let remaining = timer - dt;
      while (remaining <= 0) { this.callback(action); remaining += 0.055; }
      this.held.set(action, remaining);
    }
  }
}
