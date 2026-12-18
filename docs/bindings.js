/** Editable keyboard controls, with Escape permanently reserved for pause. */

export const ACTION_LABELS = Object.freeze({
  left: 'Move left', right: 'Move right', down: 'Soft drop', drop: 'Hard drop',
  cw: 'Rotate clockwise', ccw: 'Rotate counter-clockwise',
  pause: 'Pause', restart: 'Restart', mute: 'Mute', quieter: 'Volume down', louder: 'Volume up',
});

// Freeze both levels: every KeyboardBindings instance receives its own copies.
export const DEFAULT_BINDINGS = Object.freeze(Object.fromEntries([
  ['left', ['ArrowLeft']], ['right', ['ArrowRight']], ['down', ['ArrowDown']],
  ['drop', ['Space']], ['cw', ['ArrowUp', 'KeyX']], ['ccw', ['KeyZ']],
  ['pause', ['KeyP']],
  ['restart', ['KeyR']], ['mute', ['KeyM']],
  ['quieter', ['Minus', 'NumpadSubtract']], ['louder', ['Equal', 'NumpadAdd']],
].map(([action, codes]) => [action, Object.freeze(codes)])));

const STORAGE_KEY = 'tetris-flow-bindings-v1';
const ACTIONS = Object.freeze(Object.keys(ACTION_LABELS));
const KEY_LABELS = Object.freeze({
  ArrowLeft: 'Left', ArrowRight: 'Right', ArrowUp: 'Up', ArrowDown: 'Down',
  Space: 'Space', Enter: 'Enter', Backspace: 'Backspace',
  ShiftLeft: 'L Shift', ShiftRight: 'R Shift',
  Backquote: '`', Minus: '−', Equal: '+', BracketLeft: '[', BracketRight: ']',
  Backslash: '\\', IntlBackslash: 'Intl \\', IntlRo: 'Intl /', IntlYen: '¥',
  Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/',
  NumpadEnter: 'Num Enter', NumpadAdd: 'Num +', NumpadSubtract: 'Num −',
  NumpadMultiply: 'Num ×', NumpadDivide: 'Num /', NumpadDecimal: 'Num .',
  NumpadEqual: 'Num =', NumpadComma: 'Num ,',
});

/** Only normal game keys are assignable; browser/modifier keys stay reserved. */
export function isSupportedKey(code) {
  return typeof code === 'string' && (
    /^Key[A-Z]$/.test(code) || /^Digit[0-9]$/.test(code) || /^Numpad[0-9]$/.test(code)
    || Object.hasOwn(KEY_LABELS, code)
  );
}

/** Plain text for UI labels. Unknown input is never echoed as HTML or code. */
export function keyLabel(code) {
  if (code === 'Escape') return 'Esc';
  if (typeof code !== 'string') return 'Unknown key';
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (/^Numpad[0-9]$/.test(code)) return `Num ${code.slice(6)}`;
  return Object.hasOwn(KEY_LABELS, code) ? KEY_LABELS[code] : 'Unknown key';
}

function freshDefaults() {
  return Object.fromEntries(ACTIONS.map(action => [action, [...DEFAULT_BINDINGS[action]]]));
}

function storageOrNull(provided) {
  try {
    // A default parameter reading localStorage would throw before we could catch
    // blocked-storage errors. Access it inside this guarded function instead.
    const storage = provided === undefined ? globalThis.localStorage : provided;
    return storage && typeof storage.getItem === 'function'
      && typeof storage.setItem === 'function' ? storage : null;
  } catch {
    return null;
  }
}

function validatedBindings(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  // Retain existing custom controls when upgrading from the version with Hold.
  if (Object.hasOwn(value, 'hold')) { const { hold, ...remaining } = value; value = remaining; }
  const names = Object.keys(value);
  if (names.length !== ACTIONS.length || names.some(name => !ACTIONS.includes(name))) return null;
  const seen = new Set();
  const result = {};
  for (const action of ACTIONS) {
    if (!Object.hasOwn(value, action) || !Array.isArray(value[action]) || value[action].length === 0) return null;
    result[action] = [];
    for (const code of value[action]) {
      // Check the complete table together, including aliases on the same action.
      if (!isSupportedKey(code) || seen.has(code)) return null;
      seen.add(code);
      result[action].push(code);
    }
  }
  return result;
}

export class KeyboardBindings {
  constructor(storage) {
    this.storage = storageOrNull(storage);
    this.bindings = freshDefaults();
    this.error = null;
    this.load();
  }

  load() {
    this.bindings = freshDefaults();
    this.error = null;
    if (!this.storage) {
      this.error = 'Browser storage is unavailable. Controls apply for this visit.';
      return false;
    }
    try {
      const text = this.storage.getItem(STORAGE_KEY);
      if (text === null) return true;
      const bindings = validatedBindings(JSON.parse(text));
      if (!bindings) throw new TypeError('Invalid keyboard bindings');
      this.bindings = bindings;
      return true;
    } catch {
      this.error = 'Saved controls could not be read. Default controls are ready to use.';
      return false;
    }
  }

  actionFor(code) {
    // This safety key cannot be removed by storage data or a custom binding.
    if (code === 'Escape') return 'pause';
    return ACTIONS.find(action => this.bindings[action].includes(code)) ?? null;
  }

  /** Return editable keys only. Escape is fixed and displayed by label(). */
  keysFor(action) {
    return ACTIONS.includes(action) ? [...this.bindings[action]] : [];
  }

  label(action) {
    const keys = this.keysFor(action);
    if (action === 'pause') keys.push('Escape');
    return keys.map(keyLabel).join(' / ');
  }

  rebind(action, code) {
    let error = null;
    if (!ACTIONS.includes(action)) error = 'Choose a valid game action.';
    else if (code === 'Escape') error = 'Escape is reserved for pause and back. Choose another key.';
    else if (!isSupportedKey(code)) error = 'Choose a letter, number, arrow, Shift, punctuation, or a standard keypad key.';
    else {
      const owner = this.actionFor(code);
      if (owner !== null && owner !== action) {
        error = `${keyLabel(code)} is already used for ${ACTION_LABELS[owner]}. Choose another key.`;
      }
    }
    if (error !== null) {
      this.error = error;
      return { ok: false, error };
    }
    // Replace every old alias only after validation, leaving conflicts untouched.
    this.bindings[action] = [code];
    this.save();
    return { ok: true, error: this.error };
  }

  reset() {
    this.bindings = freshDefaults();
    return this.save();
  }

  save() {
    this.error = null;
    try {
      if (!this.storage || !validatedBindings(this.bindings)) throw new Error('Cannot persist controls');
      this.storage.setItem(STORAGE_KEY, JSON.stringify(this.bindings));
      return true;
    } catch {
      this.error = 'Controls apply for this visit, but could not be saved in this browser.';
      return false;
    }
  }
}
