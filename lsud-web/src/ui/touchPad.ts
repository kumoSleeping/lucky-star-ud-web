import type { Bitmap } from '../render/bitmap';
import { drawVxCursorRect, drawVxWindowFrame, sampleWindowTextColor } from '../render/windowVx';
import type { VxUiSkinManager } from './vxSkin';

export type TouchDirMode = 'joystick' | 'dpad';
export type CardinalDirKey = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight';

const ALL_DIR_KEYS: readonly CardinalDirKey[] = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];

const DIR_CENTER_DEG: Record<CardinalDirKey, number> = {
  ArrowRight: 0,
  ArrowDown: 90,
  ArrowLeft: 180,
  ArrowUp: -90,
};

function shortestAngleDeg(a: number, b: number): number {
  let diff = ((a - b + 540) % 360) - 180;
  if (diff < -180) diff += 360;
  return Math.abs(diff);
}

/**
 * Pure 4-direction resolver with radial deadzone + angular hysteresis (`±hysteresisDeg`).
 * Prevents rapid jitter when holding near 45-degree diagonals while remaining snappy on intentful turns.
 */
export function computeJoystickDir4(
  dx: number,
  dy: number,
  deadzonePx: number,
  currentDir: CardinalDirKey | null,
  hysteresisDeg = 14,
): CardinalDirKey | null {
  const dist = Math.hypot(dx, dy);
  const threshold = currentDir !== null ? deadzonePx * 0.78 : deadzonePx;
  if (dist < threshold || dist === 0) {
    return null;
  }

  const deg = (Math.atan2(dy, dx) * 180) / Math.PI;
  if (currentDir !== null) {
    const stayLimit = 45 + Math.max(0, hysteresisDeg);
    if (shortestAngleDeg(deg, DIR_CENTER_DEG[currentDir]) <= stayLimit) {
      return currentDir;
    }
  }

  if (deg >= -45 && deg < 45) return 'ArrowRight';
  if (deg >= 45 && deg < 135) return 'ArrowDown';
  if (deg >= -135 && deg < -45) return 'ArrowUp';
  return 'ArrowLeft';
}

export interface TouchPadOptions {
  joystickRoot: HTMLElement;
  dpadRoot: HTMLElement;
  actionButtons: Iterable<HTMLButtonElement>;
  skin: VxUiSkinManager;
  onVirtualKey: (key: string, pressed: boolean) => void;
  initialMode?: TouchDirMode;
}

/**
 * Unified Touch Controller managing:
 * 1. Authentic `Window.png`-skinned 4-way floating-origin virtual joystick (default on touch)
 * 2. Pointer-captured sliding 4-way D-pad (`.dpad-cross`) that glides across directions without dropping
 * 3. Multi-touch independent action buttons (`pointerId` + `setPointerCapture` + `lostpointercapture`)
 */
export class TouchPadController {
  private readonly joyEl: HTMLElement;
  private readonly joyCanvas: HTMLCanvasElement;
  private readonly dpadEl: HTMLElement;
  private readonly dpadBtnMap = new Map<CardinalDirKey, HTMLButtonElement>();
  private readonly actionBtns: HTMLButtonElement[];
  private readonly skin: VxUiSkinManager;
  private readonly onVirtualKey: (key: string, pressed: boolean) => void;

  private skinBitmap: Bitmap | null = null;
  private mode: TouchDirMode;

  private joyPointerId: number | null = null;
  private originOffsetX = 0;
  private originOffsetY = 0;
  private puckOffsetX = 0;
  private puckOffsetY = 0;
  private activeDir: CardinalDirKey | null = null;

  private dpadPointerId: number | null = null;
  private activeActionPointers = new Map<number, { btn: HTMLButtonElement; key: string }>();
  private resizeObserver: ResizeObserver | null = null;

  constructor(opts: TouchPadOptions) {
    this.joyEl = opts.joystickRoot;
    this.dpadEl = opts.dpadRoot;
    this.actionBtns = Array.from(opts.actionButtons);
    this.skin = opts.skin;
    this.onVirtualKey = opts.onVirtualKey;
    this.mode = opts.initialMode ?? 'joystick';

    this.joyCanvas = document.createElement('canvas');
    this.joyCanvas.className = 'vx-joystick-canvas';
    this.joyCanvas.setAttribute('aria-hidden', 'true');
    this.joyEl.replaceChildren(this.joyCanvas);

    for (const k of ALL_DIR_KEYS) {
      const btn = this.dpadEl.querySelector<HTMLButtonElement>(`button[data-key="${k}"]`);
      if (btn) this.dpadBtnMap.set(k, btn);
    }

    this.bindJoystickEvents();
    this.bindSlidingDpadEvents();
    this.bindActionButtons();

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.paintJoystick());
      this.resizeObserver.observe(this.joyEl);
    }

    this.applyModeVisibility();
    this.paintJoystick();
  }

  public getMode(): TouchDirMode {
    return this.mode;
  }

  public setMode(next: TouchDirMode): void {
    if (this.mode === next) return;
    this.releaseAll();
    this.mode = next;
    this.applyModeVisibility();
    this.paintJoystick();
    this.skin.repaintAll();
  }

  public setWindowSkin(bmp: Bitmap | null): void {
    this.skinBitmap = bmp;
    this.paintJoystick();
  }

  public releaseAll(): void {
    this.joyPointerId = null;
    this.dpadPointerId = null;
    this.originOffsetX = 0;
    this.originOffsetY = 0;
    this.puckOffsetX = 0;
    this.puckOffsetY = 0;
    this.setActiveDirection(null, false);

    for (const [, rec] of this.activeActionPointers) {
      this.skin.setCursorActive(rec.btn, false);
      this.onVirtualKey(rec.key, false);
    }
    this.activeActionPointers.clear();
    this.paintJoystick();
  }

  private applyModeVisibility(): void {
    const isJoy = this.mode === 'joystick';
    this.joyEl.hidden = !isJoy;
    this.dpadEl.hidden = isJoy;
  }

  private setActiveDirection(next: CardinalDirKey | null, allowHaptic: boolean): void {
    if (this.activeDir === next) return;
    const prev = this.activeDir;
    this.activeDir = next;

    if (prev) {
      const prevBtn = this.dpadBtnMap.get(prev);
      if (prevBtn) this.skin.setCursorActive(prevBtn, false);
      this.onVirtualKey(prev, false);
    }
    if (next) {
      const nextBtn = this.dpadBtnMap.get(next);
      if (nextBtn) this.skin.setCursorActive(nextBtn, true);
      this.onVirtualKey(next, true);
      if (allowHaptic && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try {
          navigator.vibrate(8);
        } catch {
          // Ignore unsupported vibration policies
        }
      }
    }
  }

  private tryCapture(el: HTMLElement, pointerId: number): void {
    if (typeof el.setPointerCapture === 'function') {
      try {
        el.setPointerCapture(pointerId);
      } catch {
        // Synthetic test events may not have active browser pointer id
      }
    }
  }

  private bindJoystickEvents(): void {
    const updateFromClient = (clientX: number, clientY: number, isInitialDown: boolean): void => {
      const rect = this.joyEl.getBoundingClientRect();
      const halfW = rect.width / 2;
      const halfH = rect.height / 2;
      const radius = Math.max(24, Math.min(halfW, halfH));
      const cx = rect.left + halfW;
      const cy = rect.top + halfH;

      const relX = clientX - cx;
      const relY = clientY - cy;

      if (isInitialDown) {
        // Floating origin clamped to 24% of radius: resting near center stays in deadzone,
        // while tapping an outer cardinal arrow (>44% radius) engages immediately!
        const maxFloat = radius * 0.24;
        const dist = Math.hypot(relX, relY);
        if (dist > maxFloat && dist > 0) {
          this.originOffsetX = (relX / dist) * maxFloat;
          this.originOffsetY = (relY / dist) * maxFloat;
        } else {
          this.originOffsetX = relX;
          this.originOffsetY = relY;
        }
      }

      const rawDx = relX - this.originOffsetX;
      const rawDy = relY - this.originOffsetY;
      const maxTravel = radius * 0.44;
      const dist = Math.hypot(rawDx, rawDy);
      if (dist > maxTravel && dist > 0) {
        this.puckOffsetX = (rawDx / dist) * maxTravel;
        this.puckOffsetY = (rawDy / dist) * maxTravel;
      } else {
        this.puckOffsetX = rawDx;
        this.puckOffsetY = rawDy;
      }

      const deadzonePx = radius * 0.2;
      const nextDir = computeJoystickDir4(rawDx, rawDy, deadzonePx, this.activeDir, 14);
      this.setActiveDirection(nextDir, !isInitialDown || nextDir !== null);
      this.paintJoystick();
    };

    this.joyEl.addEventListener('pointerdown', (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (this.joyPointerId !== null) return;
      e.preventDefault();
      this.joyPointerId = e.pointerId;
      this.tryCapture(this.joyEl, e.pointerId);
      updateFromClient(e.clientX, e.clientY, true);
    });

    this.joyEl.addEventListener('pointermove', (e: PointerEvent) => {
      if (e.pointerId !== this.joyPointerId) return;
      e.preventDefault();
      updateFromClient(e.clientX, e.clientY, false);
    });

    const endJoy = (e: PointerEvent): void => {
      if (e.pointerId !== this.joyPointerId) return;
      e.preventDefault();
      this.joyPointerId = null;
      this.originOffsetX = 0;
      this.originOffsetY = 0;
      this.puckOffsetX = 0;
      this.puckOffsetY = 0;
      this.setActiveDirection(null, false);
      this.paintJoystick();
    };

    this.joyEl.addEventListener('pointerup', endJoy);
    this.joyEl.addEventListener('pointercancel', endJoy);
    this.joyEl.addEventListener('lostpointercapture', endJoy);
  }

  private bindSlidingDpadEvents(): void {
    const updateDpadFromClient = (clientX: number, clientY: number): void => {
      const rect = this.dpadEl.getBoundingClientRect();
      const radius = Math.max(24, Math.min(rect.width, rect.height) / 2);
      const dx = clientX - (rect.left + rect.width / 2);
      const dy = clientY - (rect.top + rect.height / 2);
      const deadzonePx = radius * 0.16;
      const nextDir = computeJoystickDir4(dx, dy, deadzonePx, this.activeDir, 12);
      this.setActiveDirection(nextDir, true);
    };

    this.dpadEl.addEventListener('pointerdown', (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (this.dpadPointerId !== null) return;
      e.preventDefault();
      this.dpadPointerId = e.pointerId;
      this.tryCapture(this.dpadEl, e.pointerId);
      updateDpadFromClient(e.clientX, e.clientY);
    });

    this.dpadEl.addEventListener('pointermove', (e: PointerEvent) => {
      if (e.pointerId !== this.dpadPointerId) return;
      e.preventDefault();
      updateDpadFromClient(e.clientX, e.clientY);
    });

    const endDpad = (e: PointerEvent): void => {
      if (e.pointerId !== this.dpadPointerId) return;
      e.preventDefault();
      this.dpadPointerId = null;
      this.setActiveDirection(null, false);
    };

    this.dpadEl.addEventListener('pointerup', endDpad);
    this.dpadEl.addEventListener('pointercancel', endDpad);
    this.dpadEl.addEventListener('lostpointercapture', endDpad);
  }

  private bindActionButtons(): void {
    for (const btn of this.actionBtns) {
      const key = btn.dataset.key;
      if (!key) continue;

      btn.addEventListener('pointerdown', (e: PointerEvent) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.preventDefault();
        this.activeActionPointers.set(e.pointerId, { btn, key });
        this.tryCapture(btn, e.pointerId);
        this.skin.setCursorActive(btn, true);
        this.onVirtualKey(key, true);
      });

      const release = (e: PointerEvent): void => {
        const rec = this.activeActionPointers.get(e.pointerId);
        if (!rec || rec.btn !== btn) return;
        e.preventDefault();
        this.activeActionPointers.delete(e.pointerId);
        const stillPressed = Array.from(this.activeActionPointers.values()).some((r) => r.btn === btn);
        if (!stillPressed) {
          this.skin.setCursorActive(btn, false);
          this.onVirtualKey(key, false);
        }
      };

      btn.addEventListener('pointerup', release);
      btn.addEventListener('pointercancel', release);
      btn.addEventListener('lostpointercapture', release);
    }
  }

  public paintJoystick(): void {
    if (this.joyEl.hidden) return;
    const w = Math.round(this.joyEl.offsetWidth);
    const h = Math.round(this.joyEl.offsetHeight);
    if (w < 24 || h < 24) return;

    if (this.joyCanvas.width !== w || this.joyCanvas.height !== h) {
      this.joyCanvas.width = w;
      this.joyCanvas.height = h;
    }
    const ctx = this.joyCanvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, w, h);
    ctx.imageSmoothingEnabled = false;

    const skinCanvas =
      this.skinBitmap && !this.skinBitmap.disposed && !this.skinBitmap.isPlaceholder
        ? this.skinBitmap.getCanvas()
        : null;

    // 1. Authentic VX Window.png 9-slice base pad
    drawVxWindowFrame(ctx, skinCanvas, 2, 2, w - 4, h - 4, 255, 224);

    const cx = w / 2;
    const cy = h / 2;
    const sysCol = sampleWindowTextColor(this.skinBitmap, 16);
    const normCol = sampleWindowTextColor(this.skinBitmap, 0);
    const activeColor = `rgb(${sysCol.red | 0}, ${sysCol.green | 0}, ${sysCol.blue | 0})`;
    const idleColor = `rgba(${normCol.red | 0}, ${normCol.green | 0}, ${normCol.blue | 0}, 0.58)`;

    // 2. Highlighted VX cursor zone on the active cardinal side
    const zoneThick = Math.max(16, Math.round(Math.min(w, h) * 0.24));
    const zoneSpan = Math.max(24, Math.round(Math.min(w, h) * 0.44));
    if (this.activeDir === 'ArrowUp') {
      drawVxCursorRect(ctx, skinCanvas, Math.round(cx - zoneSpan / 2), 6, zoneSpan, zoneThick, 0.88);
    } else if (this.activeDir === 'ArrowDown') {
      drawVxCursorRect(ctx, skinCanvas, Math.round(cx - zoneSpan / 2), h - 6 - zoneThick, zoneSpan, zoneThick, 0.88);
    } else if (this.activeDir === 'ArrowLeft') {
      drawVxCursorRect(ctx, skinCanvas, 6, Math.round(cy - zoneSpan / 2), zoneThick, zoneSpan, 0.88);
    } else if (this.activeDir === 'ArrowRight') {
      drawVxCursorRect(ctx, skinCanvas, w - 6 - zoneThick, Math.round(cy - zoneSpan / 2), zoneThick, zoneSpan, 0.88);
    }

    // 3. Cardinal directional arrows
    const arrowInset = Math.max(13, Math.round(Math.min(w, h) * 0.14));
    ctx.save();
    ctx.font = '700 13px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.92)';
    ctx.shadowOffsetX = 1;
    ctx.shadowOffsetY = 1;

    ctx.fillStyle = this.activeDir === 'ArrowUp' ? activeColor : idleColor;
    ctx.fillText('▲', cx, arrowInset);
    ctx.fillStyle = this.activeDir === 'ArrowDown' ? activeColor : idleColor;
    ctx.fillText('▼', cx, h - arrowInset);
    ctx.fillStyle = this.activeDir === 'ArrowLeft' ? activeColor : idleColor;
    ctx.fillText('◀', arrowInset, cy);
    ctx.fillStyle = this.activeDir === 'ArrowRight' ? activeColor : idleColor;
    ctx.fillText('▶', w - arrowInset, cy);
    ctx.restore();

    // 4. Movable VX Window.png 9-slice thumb puck
    const puckSize = Math.max(32, Math.round(Math.min(w, h) * 0.36));
    const px = Math.round(cx + this.originOffsetX * 0.45 + this.puckOffsetX - puckSize / 2);
    const py = Math.round(cy + this.originOffsetY * 0.45 + this.puckOffsetY - puckSize / 2);
    drawVxWindowFrame(ctx, skinCanvas, px, py, puckSize, puckSize, 255, 248);
    if (this.joyPointerId !== null) {
      drawVxCursorRect(ctx, skinCanvas, px + 3, py + 3, puckSize - 6, puckSize - 6, 0.95);
    }
  }
}
