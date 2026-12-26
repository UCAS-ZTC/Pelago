// Store-compliant deterministic CDP input helper with clean CJK IME composition support.
// Uses direct CDP mouse, keyboard, wheel, and IME composition events only.

import { fault, send } from "./cdp.js";

const SPECIAL_KEYS = {
  Enter: { code: "Enter", keyCode: 13, text: "\r" },
  Tab: { code: "Tab", keyCode: 9 },
  Backspace: { code: "Backspace", keyCode: 8 },
  Delete: { code: "Delete", keyCode: 46 },
  Escape: { code: "Escape", keyCode: 27 },
  Space: { key: " ", code: "Space", keyCode: 32, text: " " },
  " ": { code: "Space", keyCode: 32, text: " " },
  ArrowUp: { code: "ArrowUp", keyCode: 38 },
  ArrowDown: { code: "ArrowDown", keyCode: 40 },
  ArrowLeft: { code: "ArrowLeft", keyCode: 37 },
  ArrowRight: { code: "ArrowRight", keyCode: 39 },
  Home: { code: "Home", keyCode: 36 },
  End: { code: "End", keyCode: 35 },
  PageUp: { code: "PageUp", keyCode: 33 },
  PageDown: { code: "PageDown", keyCode: 34 },
  Insert: { code: "Insert", keyCode: 45 },
  Shift: { code: "ShiftLeft", keyCode: 16 },
  Control: { code: "ControlLeft", keyCode: 17 },
  Alt: { code: "AltLeft", keyCode: 18 },
  Meta: { code: "MetaLeft", keyCode: 91 },
};
for (let i = 1; i <= 12; i++) {
  SPECIAL_KEYS[`F${i}`] = { code: `F${i}`, keyCode: 111 + i };
}

const KEY_ALIASES = {
  return: "Enter",
  esc: "Escape",
  del: "Delete",
  up: "ArrowUp",
  down: "ArrowDown",
  left: "ArrowLeft",
  right: "ArrowRight",
  space: "Space",
  ctrl: "Control",
  control: "Control",
  cmd: "Meta",
  command: "Meta",
  meta: "Meta",
  option: "Alt",
  alt: "Alt",
  shift: "Shift",
  pageup: "PageUp",
  pagedown: "PageDown",
  backspace: "Backspace",
  tab: "Tab",
  enter: "Enter",
  escape: "Escape",
  delete: "Delete",
  home: "Home",
  end: "End",
};

const MODIFIER_BITS = { Alt: 1, Control: 2, Meta: 4, Shift: 8 };
const MAC_EDIT_COMMANDS = { a: "selectAll", c: "copy", x: "cut", v: "paste", z: "undo" };
const CJK_OR_IME_CHAR_RE = /[\u3000-\u30ff\u3400-\u9fff\uac00-\ud7af\uff00-\uffef]/;

function assertNotStopped(t) {
  if (t.stoppedByUser) {
    throw fault(
      "USER_STOPPED",
      "Automation was stopped by the user; input aborted immediately."
    );
  }
}

function normalizeKeyName(raw) {
  if (SPECIAL_KEYS[raw]) return raw;
  const alias = KEY_ALIASES[raw.toLowerCase()];
  if (alias) return alias;
  if (/^f\d{1,2}$/i.test(raw)) return raw.toUpperCase();
  return raw;
}

function describeKey(rawKey, shift) {
  const name = normalizeKeyName(rawKey);
  if (SPECIAL_KEYS[name]) {
    return { key: SPECIAL_KEYS[name].key || name, ...SPECIAL_KEYS[name] };
  }
  if (name.length !== 1) {
    throw fault(
      "BAD_ARGS",
      `Unsupported key "${rawKey}". Use Enter, Tab, Escape, Arrow keys, F1-F12, or a single character.`
    );
  }
  const ch = shift ? name.toUpperCase() : name;
  const upper = name.toUpperCase();
  let code = "";
  if (/[a-z]/i.test(name)) code = `Key${upper}`;
  else if (/[0-9]/.test(name)) code = `Digit${name}`;
  return {
    key: ch,
    code,
    keyCode: /[a-z0-9]/i.test(name) ? upper.charCodeAt(0) : 0,
    text: ch,
  };
}

function isMacPlatform() {
  return typeof navigator !== "undefined" && /Mac/i.test(navigator.platform || navigator.userAgent);
}

/** Dispatches a direct deterministic click at viewport coordinates (x, y). */
export async function clickAt(t, x, y, opts = {}) {
  assertNotStopped(t);
  const button = opts.button || "left";
  const modifiers = opts.modifiers || 0;
  const clicks = opts.double ? 2 : 1;

  await send(t.tabId, "Input.dispatchMouseEvent", {
    type: "mouseMoved",
    x,
    y,
    modifiers,
  });

  for (let count = 1; count <= clicks; count++) {
    assertNotStopped(t);
    await send(t.tabId, "Input.dispatchMouseEvent", {
      type: "mousePressed",
      x,
      y,
      button,
      clickCount: count,
      modifiers,
    });
    await send(t.tabId, "Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x,
      y,
      button,
      clickCount: count,
      modifiers,
    });
  }
}

export async function movePointer(t, x, y, modifiers = 0) {
  assertNotStopped(t);
  await send(t.tabId, "Input.dispatchMouseEvent", {
    type: "mouseMoved",
    x,
    y,
    modifiers,
  });
}

export async function scrollWheel(t, x, y, deltaX, deltaY) {
  assertNotStopped(t);
  await send(t.tabId, "Input.dispatchMouseEvent", {
    type: "mouseWheel",
    x,
    y,
    deltaX,
    deltaY,
  });
}

/** Dispatches a single key or modifier chord cleanly via CDP Input.dispatchKeyEvent. */
export async function pressKey(t, combo) {
  assertNotStopped(t);
  const parts = String(combo)
    .split("+")
    .map((part) => part.trim());
  if (parts.some((p) => p === "")) {
    const idx = parts.lastIndexOf("");
    parts.splice(idx - (idx > 0 ? 1 : 0), 2, "+");
  }
  const keyName = parts.pop();
  const mods = parts.map(normalizeKeyName);
  for (const mod of mods) {
    if (!(mod in MODIFIER_BITS)) {
      throw fault("BAD_ARGS", `Unsupported modifier "${mod}". Use Control, Alt, Shift, or Meta.`);
    }
  }
  const modifiers = mods.reduce((mask, mod) => mask | MODIFIER_BITS[mod], 0);
  const info = describeKey(keyName, !!(modifiers & MODIFIER_BITS.Shift));
  const location = /Left$/.test(info.code || "") ? 1 : 0;
  const commands = [];
  if (isMacPlatform() && modifiers & MODIFIER_BITS.Meta) {
    const cmd = MAC_EDIT_COMMANDS[info.key.toLowerCase()];
    if (cmd) commands.push(cmd);
  }

  let held = 0;
  for (const mod of mods) {
    held |= MODIFIER_BITS[mod];
    await send(t.tabId, "Input.dispatchKeyEvent", {
      type: "rawKeyDown",
      modifiers: held,
      key: mod,
      code: SPECIAL_KEYS[mod].code,
      location: 1,
      windowsVirtualKeyCode: SPECIAL_KEYS[mod].keyCode,
    });
  }

  const emitsText = Boolean(info.text) && !(modifiers & 7);
  await send(t.tabId, "Input.dispatchKeyEvent", {
    type: emitsText ? "keyDown" : "rawKeyDown",
    modifiers,
    key: info.key,
    code: info.code || "",
    location,
    windowsVirtualKeyCode: info.keyCode || 0,
    ...(emitsText ? { text: info.text, unmodifiedText: info.text } : {}),
    ...(commands.length ? { commands } : {}),
  });
  await send(t.tabId, "Input.dispatchKeyEvent", {
    type: "keyUp",
    modifiers,
    key: info.key,
    code: info.code || "",
    location,
    windowsVirtualKeyCode: info.keyCode || 0,
  });

  for (const mod of mods.reverse()) {
    held &= ~MODIFIER_BITS[mod];
    await send(t.tabId, "Input.dispatchKeyEvent", {
      type: "keyUp",
      modifiers: held,
      key: mod,
      code: SPECIAL_KEYS[mod].code,
      location: 1,
      windowsVirtualKeyCode: SPECIAL_KEYS[mod].keyCode,
    });
  }
}

/**
 * Splits input text into deterministic runs:
 * - 'newline' for \n
 * - 'ime' for contiguous CJK / fullwidth IME segments
 * - 'ascii' for regular non-IME text
 */
export function segmentTextForInput(text) {
  const segments = [];
  const normalized = String(text).replace(/\r\n?/g, "\n");
  let mode = null;
  let buf = "";

  const flush = () => {
    if (buf) {
      segments.push({ kind: mode, value: buf });
      buf = "";
    }
  };

  for (const ch of normalized) {
    if (ch === "\n") {
      flush();
      segments.push({ kind: "newline", value: "\n" });
      mode = null;
      continue;
    }
    const nextMode = CJK_OR_IME_CHAR_RE.test(ch) ? "ime" : "ascii";
    if (mode !== nextMode) {
      flush();
      mode = nextMode;
    }
    buf += ch;
  }
  flush();
  return segments;
}

/**
 * Types text cleanly into the focused element:
 * - CJK / IME runs use CDP Input.imeSetComposition followed by Input.insertText (commit) so
 *   composition-aware editors (React, ProseMirror, Slate, Feishu/Notion/Docs) receive valid
 *   compositionstart -> compositionupdate -> compositionend events.
 * - ASCII runs use direct Input.insertText without artificial delays or evasion.
 */
export async function typeText(t, text, opts = {}) {
  const newlineKey = opts.newlineKey || "Shift+Enter";
  const segments = segmentTextForInput(text);

  for (const segment of segments) {
    assertNotStopped(t);
    if (segment.kind === "newline") {
      if (newlineKey) {
        await pressKey(t, newlineKey);
      }
      continue;
    }
    if (segment.kind === "ime") {
      await send(t.tabId, "Input.imeSetComposition", {
        text: segment.value,
        selectionStart: segment.value.length,
        selectionEnd: segment.value.length,
      }).catch(() => {});
      await send(t.tabId, "Input.insertText", { text: segment.value });
      await send(t.tabId, "Input.imeSetComposition", {
        text: "",
        selectionStart: 0,
        selectionEnd: 0,
      }).catch(() => {});
      continue;
    }
    await send(t.tabId, "Input.insertText", { text: segment.value });
  }
}
