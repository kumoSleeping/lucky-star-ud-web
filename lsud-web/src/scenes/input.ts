import { RGSS_HEIGHT, RGSS_WIDTH } from '../render/bitmap';
import type { WindowInputSnapshot } from '../render/windowVx';

export type RgssButton =
  | 'DOWN'
  | 'LEFT'
  | 'RIGHT'
  | 'UP'
  | 'A'
  | 'B'
  | 'C'
  | 'X'
  | 'Y'
  | 'Z'
  | 'L'
  | 'R'
  | 'F9';

/**
 * RGSS2 numeric `Input` button constants (`Input::DOWN = 2` .. `Input::R = 18`).
 */
export const RGSS_CODE_TO_BUTTON: Readonly<Record<number, RgssButton>> = {
  2: 'DOWN',
  4: 'LEFT',
  6: 'RIGHT',
  8: 'UP',
  11: 'A',
  12: 'B',
  13: 'C',
  14: 'X',
  15: 'Y',
  16: 'Z',
  17: 'L',
  18: 'R',
};

export type KeymapPreset = 'classic' | 'modern';

/**
 * Authentic RGSS2 / RPG Maker VX default keyboard mapping:
 * - Arrow keys: DOWN / LEFT / RIGHT / UP
 * - Shift: A (Dash)
 * - X / Esc / Backspace / Insert / Numpad0 / Digit0: B (Cancel / Menu)
 * - Z / Enter / Space: C (Confirm)
 * - A / S / D: X / Y / Z (event `Input.press?` keys)
 * - Q / PageUp: L, W / PageDown / E: R
 * - F9: Debug
 */
export const KEY_TO_BUTTON: Readonly<Record<string, RgssButton>> = {
  ArrowDown: 'DOWN',
  ArrowLeft: 'LEFT',
  ArrowRight: 'RIGHT',
  ArrowUp: 'UP',
  ShiftLeft: 'A',
  ShiftRight: 'A',
  KeyX: 'B',
  Escape: 'B',
  Backspace: 'B',
  Insert: 'B',
  Numpad0: 'B',
  Digit0: 'B',
  KeyZ: 'C',
  Enter: 'C',
  NumpadEnter: 'C',
  Space: 'C',
  KeyA: 'X',
  KeyS: 'Y',
  KeyD: 'Z',
  KeyQ: 'L',
  PageUp: 'L',
  KeyW: 'R',
  KeyE: 'R',
  PageDown: 'R',
  F9: 'F9',
};

/**
 * Modern WASD + F keyboard preset (shared by both in-game `InputManager` and shell modals):
 * - WASD + Arrow keys: UP / LEFT / DOWN / RIGHT
 * - F + Z / Enter / Space: C (Confirm)
 * - X / Esc / Backspace / Insert / 0: B (Cancel / Menu / Switch)
 * - Shift: A (Dash)
 * - Q / PageUp: L, E / PageDown: R (`W` moves UP instead of triggering `R`)
 */
export const MODERN_KEY_TO_BUTTON: Readonly<Record<string, RgssButton>> = {
  ArrowDown: 'DOWN',
  ArrowLeft: 'LEFT',
  ArrowRight: 'RIGHT',
  ArrowUp: 'UP',
  KeyS: 'DOWN',
  KeyA: 'LEFT',
  KeyD: 'RIGHT',
  KeyW: 'UP',
  ShiftLeft: 'A',
  ShiftRight: 'A',
  KeyX: 'B',
  Escape: 'B',
  Backspace: 'B',
  Insert: 'B',
  Numpad0: 'B',
  Digit0: 'B',
  KeyF: 'C',
  KeyZ: 'C',
  Enter: 'C',
  NumpadEnter: 'C',
  Space: 'C',
  KeyQ: 'L',
  PageUp: 'L',
  KeyE: 'R',
  PageDown: 'R',
  F9: 'F9',
};

export function resolveRgssButtonForKey(code: string, preset: KeymapPreset): RgssButton | undefined {
  return (preset === 'modern' ? MODERN_KEY_TO_BUTTON : KEY_TO_BUTTON)[code];
}

const VIRTUAL_KEY_MAP: Record<string, RgssButton> = {
  down: 'DOWN',
  up: 'UP',
  left: 'LEFT',
  right: 'RIGHT',
  arrowdown: 'DOWN',
  arrowup: 'UP',
  arrowleft: 'LEFT',
  arrowright: 'RIGHT',
  a: 'A',
  shift: 'A',
  b: 'B',
  cancel: 'B',
  x: 'B',
  escape: 'B',
  digit0: 'B',
  '0': 'B',
  c: 'C',
  confirm: 'C',
  ok: 'C',
  z: 'C',
  enter: 'C',
  space: 'C',
  rgss_x: 'X',
  rgss_y: 'Y',
  rgss_z: 'Z',
  l: 'L',
  q: 'L',
  keyq: 'L',
  pageup: 'L',
  r: 'R',
  w: 'R',
  keyw: 'R',
  pagedown: 'R',
  f9: 'F9',
};

const ALL_BUTTONS: readonly RgssButton[] = [
  'DOWN',
  'LEFT',
  'RIGHT',
  'UP',
  'A',
  'B',
  'C',
  'X',
  'Y',
  'Z',
  'L',
  'R',
  'F9',
];

/**
 * RGSS2 Input manager supporting Keyboard (RGSS2 default layout: Arrows, Z/X/Shift,
 * A/S/D -> X/Y/Z, Q/W/PageUp/PageDown -> L/R, F9), Virtual Pad buttons, and
 * Pointer/Touch mapped to native `544 × 416` coordinates.
 */
export class InputManager {
  private heldSources = new Map<RgssButton, Set<string>>();
  private pendingPresses = new Set<RgssButton>();
  private pulseDir: RgssButton | null = null;
  private holdFrames = new Map<RgssButton, number>();
  private prevFrames = new Map<RgssButton, number>();
  private dirHistory: RgssButton[] = [];

  public pointerX = -1;
  public pointerY = -1;
  public pointerDown = false;
  public pointerMoved = false;
  public pointerClicked = false;
  public pointerRightClicked = false;

  private pendingMoved = false;
  private pendingClicked = false;
  private pendingRightClicked = false;

  private cleanupFns: Array<() => void> = [];
  private keymapPreset: KeymapPreset = 'classic';
  public onSoftResetShortcut?: () => void;
  public isBlocked?: () => boolean;

  constructor(initialPreset: KeymapPreset = 'classic') {
    this.keymapPreset = initialPreset;
    for (const b of ALL_BUTTONS) {
      this.heldSources.set(b, new Set());
      this.holdFrames.set(b, 0);
      this.prevFrames.set(b, 0);
    }
  }

  public getKeymapPreset(): KeymapPreset {
    return this.keymapPreset;
  }

  public setKeymapPreset(next: KeymapPreset): void {
    if (this.keymapPreset === next) return;
    this.keymapPreset = next;
    this.clearAll();
  }

  public attach(canvas: HTMLCanvasElement, targetWindow: Window = window): void {
    this.detach();

    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.ctrlKey || e.metaKey) return;
      if (e.altKey) {
        if (e.code === 'KeyR' && !e.shiftKey) {
          e.preventDefault();
          this.onSoftResetShortcut?.();
        }
        return;
      }
      if (this.isBlocked?.()) return;
      if (typeof document !== 'undefined' && document.querySelector('dialog[open]')) return;
      const targetEl = e.target as HTMLElement | null;
      const tag = targetEl?.tagName;
      if (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        tag === 'BUTTON' ||
        tag === 'SUMMARY' ||
        tag === 'A'
      ) {
        return;
      }

      if (e.code === 'F12') {
        e.preventDefault();
        this.onSoftResetShortcut?.();
        return;
      }
      // F9 is bound to Save Backup shell shortcut rather than RGSS $TEST debug
      if (e.code === 'F9') {
        return;
      }

      const btn = resolveRgssButtonForKey(e.code, this.keymapPreset);
      if (!btn) return;
      e.preventDefault();
      this.setSourceState(btn, `key:${e.code}`, true);
    };

    const onKeyUp = (e: KeyboardEvent): void => {
      const btn = resolveRgssButtonForKey(e.code, this.keymapPreset);
      if (!btn) return;
      this.setSourceState(btn, `key:${e.code}`, false);
    };

    const onBlur = (): void => {
      this.clearAll();
    };

    const mapPointer = (e: PointerEvent | MouseEvent): void => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const nx = ((e.clientX - rect.left) / rect.width) * RGSS_WIDTH;
      const ny = ((e.clientY - rect.top) / rect.height) * RGSS_HEIGHT;
      this.pointerX = Math.max(0, Math.min(RGSS_WIDTH - 1, Math.floor(nx)));
      this.pointerY = Math.max(0, Math.min(RGSS_HEIGHT - 1, Math.floor(ny)));
      this.pendingMoved = true;
    };

    const onPointerMove = (e: PointerEvent): void => {
      mapPointer(e);
    };

    const onPointerDown = (e: PointerEvent): void => {
      mapPointer(e);
      if (e.button === 2) {
        this.pendingRightClicked = true;
      } else {
        this.pointerDown = true;
        this.pendingClicked = true;
      }
    };

    const onPointerUp = (): void => {
      this.pointerDown = false;
    };

    const onContextMenu = (e: MouseEvent): void => {
      e.preventDefault();
    };

    targetWindow.addEventListener('keydown', onKeyDown);
    targetWindow.addEventListener('keyup', onKeyUp);
    targetWindow.addEventListener('blur', onBlur);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerdown', onPointerDown);
    targetWindow.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('contextmenu', onContextMenu);

    this.cleanupFns.push(() => {
      targetWindow.removeEventListener('keydown', onKeyDown);
      targetWindow.removeEventListener('keyup', onKeyUp);
      targetWindow.removeEventListener('blur', onBlur);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerdown', onPointerDown);
      targetWindow.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('contextmenu', onContextMenu);
    });
  }

  public detach(): void {
    for (const fn of this.cleanupFns) fn();
    this.cleanupFns = [];
  }

  public setVirtualKey(key: string, pressed: boolean): void {
    const btn = VIRTUAL_KEY_MAP[key.toLowerCase()];
    if (!btn) return;
    this.setSourceState(btn, `virtual:${key.toLowerCase()}`, pressed);
  }

  private setSourceState(btn: RgssButton, source: string, pressed: boolean): void {
    const set = this.heldSources.get(btn)!;
    if (pressed) {
      if (set.size === 0) {
        this.pendingPresses.add(btn);
        if (btn === 'DOWN' || btn === 'LEFT' || btn === 'RIGHT' || btn === 'UP') {
          this.pulseDir = btn;
        }
      }
      set.add(source);
      if (btn === 'DOWN' || btn === 'LEFT' || btn === 'RIGHT' || btn === 'UP') {
        this.dirHistory = this.dirHistory.filter((d) => d !== btn);
        this.dirHistory.push(btn);
      }
    } else {
      set.delete(source);
      if (set.size === 0) {
        this.dirHistory = this.dirHistory.filter((d) => d !== btn);
      }
    }
  }

  public clearAll(): void {
    for (const b of ALL_BUTTONS) {
      this.heldSources.get(b)!.clear();
      this.holdFrames.set(b, 0);
      this.prevFrames.set(b, 0);
    }
    this.pendingPresses.clear();
    this.pulseDir = null;
    this.dirHistory = [];
    this.pointerDown = false;
    this.pendingClicked = false;
    this.pendingRightClicked = false;
    this.pendingMoved = false;
  }

  public update(): void {
    for (const b of ALL_BUTTONS) {
      const prev = this.holdFrames.get(b) ?? 0;
      this.prevFrames.set(b, prev);
      const isDown = this.heldSources.get(b)!.size > 0;
      const pulsed = this.pendingPresses.has(b);
      if (isDown) {
        this.holdFrames.set(b, prev + 1);
      } else if (pulsed && prev === 0) {
        this.holdFrames.set(b, 1);
      } else {
        this.holdFrames.set(b, 0);
      }
    }
    this.pendingPresses.clear();
    this.pointerMoved = this.pendingMoved;
    this.pointerClicked = this.pendingClicked;
    this.pointerRightClicked = this.pendingRightClicked;
    this.pendingMoved = false;
    this.pendingClicked = false;
    this.pendingRightClicked = false;
  }

  public press(btn: RgssButton): boolean {
    return (this.holdFrames.get(btn) ?? 0) > 0;
  }

  /**
   * Checks RGSS2 numeric `Input.press?(code)` constants:
   * `2=DOWN, 4=LEFT, 6=RIGHT, 8=UP, 11=A, 12=B, 13=C, 14=X, 15=Y, 16=Z, 17=L, 18=R`.
   */
  public pressRgssCode(code: number): boolean {
    const btn = RGSS_CODE_TO_BUTTON[code | 0];
    return btn ? this.press(btn) : false;
  }

  public trigger(btn: RgssButton): boolean {
    return (this.holdFrames.get(btn) ?? 0) === 1;
  }

  public anyTriggered(): boolean {
    for (const b of ALL_BUTTONS) {
      if (this.trigger(b)) return true;
    }
    return this.pointerClicked;
  }

  /** RGSS2 repeat cadence: frame 1, then every 5 frames after frame 18 */
  public repeat(btn: RgssButton): boolean {
    const f = this.holdFrames.get(btn) ?? 0;
    if (f === 1) return true;
    return f >= 18 && (f - 18) % 5 === 0;
  }

  public dir4(): 0 | 2 | 4 | 6 | 8 {
    for (let i = this.dirHistory.length - 1; i >= 0; i--) {
      const d = this.dirHistory[i]!;
      if (this.press(d)) {
        if (d === 'DOWN') return 2;
        if (d === 'LEFT') return 4;
        if (d === 'RIGHT') return 6;
        if (d === 'UP') return 8;
      }
    }
    if (this.pulseDir && this.press(this.pulseDir)) {
      const d = this.pulseDir;
      this.pulseDir = null;
      if (d === 'DOWN') return 2;
      if (d === 'LEFT') return 4;
      if (d === 'RIGHT') return 6;
      if (d === 'UP') return 8;
    }
    return 0;
  }

  public toWindowSnapshot(): WindowInputSnapshot & { confirmHeld: boolean } {
    return {
      up: this.repeat('UP'),
      down: this.repeat('DOWN'),
      left: this.repeat('LEFT'),
      right: this.repeat('RIGHT'),
      pageUp: this.repeat('L'),
      pageDown: this.repeat('R'),
      confirm: this.trigger('C'),
      cancel: this.trigger('B') || this.pointerRightClicked,
      confirmHeld: this.press('C'),
      pointerX: this.pointerX,
      pointerY: this.pointerY,
      pointerMoved: this.pointerMoved,
      pointerClicked: this.pointerClicked,
    };
  }
}
