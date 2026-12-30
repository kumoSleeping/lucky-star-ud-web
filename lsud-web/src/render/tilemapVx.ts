import type { Table } from '../rvdata/types';
import { rmod } from '../math/ruby18';
import { Bitmap, RGSS_HEIGHT, RGSS_WIDTH } from './bitmap';

export const TILE_SIZE = 32;
export const HALF_TILE = 16;

export const TILE_ID_B = 0;
export const TILE_ID_C = 256;
export const TILE_ID_D = 512;
export const TILE_ID_E = 768;
export const TILE_ID_A5 = 1536;
export const TILE_ID_A1 = 2048;
export const TILE_ID_A2 = 2816;
export const TILE_ID_A3 = 4352;
export const TILE_ID_A4 = 5888;
export const TILE_ID_MAX = 8192;

export type QuarterCoord = readonly [number, number];
export type AutotileQuarters = readonly [QuarterCoord, QuarterCoord, QuarterCoord, QuarterCoord];

/**
 * Exact RGSS2 / RPG Maker VX 48-entry Floor Autotile Quarter-Tile Table.
 * Coordinates `[qx, qy]` are in 16×16 pixel units inside each 64×96 autotile block.
 */
export const FLOOR_AUTOTILE_TABLE: readonly AutotileQuarters[] = [
  [[2, 4], [1, 4], [2, 3], [1, 3]], // 0
  [[2, 0], [1, 4], [2, 3], [1, 3]], // 1
  [[2, 4], [3, 0], [2, 3], [1, 3]], // 2
  [[2, 0], [3, 0], [2, 3], [1, 3]], // 3
  [[2, 4], [1, 4], [2, 3], [3, 1]], // 4
  [[2, 0], [1, 4], [2, 3], [3, 1]], // 5
  [[2, 4], [3, 0], [2, 3], [3, 1]], // 6
  [[2, 0], [3, 0], [2, 3], [3, 1]], // 7
  [[2, 4], [1, 4], [2, 1], [1, 3]], // 8
  [[2, 0], [1, 4], [2, 1], [1, 3]], // 9
  [[2, 4], [3, 0], [2, 1], [1, 3]], // 10
  [[2, 0], [3, 0], [2, 1], [1, 3]], // 11
  [[2, 4], [1, 4], [2, 1], [3, 1]], // 12
  [[2, 0], [1, 4], [2, 1], [3, 1]], // 13
  [[2, 4], [3, 0], [2, 1], [3, 1]], // 14
  [[2, 0], [3, 0], [2, 1], [3, 1]], // 15
  [[0, 4], [1, 4], [0, 3], [1, 3]], // 16: Left edge
  [[0, 4], [3, 0], [0, 3], [1, 3]], // 17
  [[0, 4], [1, 4], [0, 3], [3, 1]], // 18
  [[0, 4], [3, 0], [0, 3], [3, 1]], // 19
  [[2, 2], [1, 2], [2, 3], [1, 3]], // 20: Top edge
  [[2, 2], [1, 2], [2, 3], [3, 1]], // 21
  [[2, 2], [1, 2], [2, 1], [1, 3]], // 22
  [[2, 2], [1, 2], [2, 1], [3, 1]], // 23
  [[2, 4], [3, 4], [2, 3], [3, 3]], // 24: Right edge
  [[2, 4], [3, 4], [2, 1], [3, 3]], // 25
  [[2, 0], [3, 4], [2, 3], [3, 3]], // 26
  [[2, 0], [3, 4], [2, 1], [3, 3]], // 27
  [[2, 4], [1, 4], [2, 5], [1, 5]], // 28: Bottom edge
  [[2, 0], [1, 4], [2, 5], [1, 5]], // 29
  [[2, 4], [3, 0], [2, 5], [1, 5]], // 30
  [[2, 0], [3, 0], [2, 5], [1, 5]], // 31
  [[0, 4], [3, 4], [0, 3], [3, 3]], // 32: Left + Right
  [[2, 2], [1, 2], [2, 5], [1, 5]], // 33: Top + Bottom
  [[0, 2], [1, 2], [0, 3], [1, 3]], // 34: Top-Left corner
  [[0, 2], [1, 2], [0, 3], [3, 1]], // 35
  [[2, 2], [3, 2], [2, 3], [3, 3]], // 36: Top-Right corner
  [[2, 2], [3, 2], [2, 1], [3, 3]], // 37
  [[2, 4], [3, 4], [2, 5], [3, 5]], // 38: Bottom-Right corner
  [[2, 0], [3, 4], [2, 5], [3, 5]], // 39
  [[0, 4], [1, 4], [0, 5], [1, 5]], // 40: Bottom-Left corner
  [[0, 4], [3, 0], [0, 5], [1, 5]], // 41
  [[0, 2], [3, 2], [0, 3], [3, 3]], // 42: Top + Left + Right
  [[0, 2], [1, 2], [0, 5], [1, 5]], // 43: Left + Top + Bottom
  [[0, 4], [3, 4], [0, 5], [3, 5]], // 44: Bottom + Left + Right
  [[2, 2], [3, 2], [2, 5], [3, 5]], // 45: Right + Top + Bottom
  [[0, 2], [3, 2], [0, 5], [3, 5]], // 46: Isolated
  [[0, 2], [3, 2], [0, 5], [3, 5]], // 47: Isolated fallback
];

/**
 * Exact RGSS2 16-entry Wall Autotile Quarter-Tile Table (64×64 blocks in TileA3 & odd rows of TileA4).
 */
export const WALL_AUTOTILE_TABLE: readonly AutotileQuarters[] = [
  [[2, 2], [1, 2], [2, 1], [1, 1]], // 0
  [[0, 2], [1, 2], [0, 1], [1, 1]], // 1: Left
  [[2, 0], [1, 0], [2, 1], [1, 1]], // 2: Top
  [[0, 0], [1, 0], [0, 1], [1, 1]], // 3: Top + Left
  [[2, 2], [3, 2], [2, 1], [3, 1]], // 4: Right
  [[0, 2], [3, 2], [0, 1], [3, 1]], // 5: Left + Right
  [[2, 0], [3, 0], [2, 1], [3, 1]], // 6: Top + Right
  [[0, 0], [3, 0], [0, 1], [3, 1]], // 7: Top + Left + Right
  [[2, 2], [1, 2], [2, 3], [1, 3]], // 8: Bottom
  [[0, 2], [1, 2], [0, 3], [1, 3]], // 9: Bottom + Left
  [[2, 0], [1, 0], [2, 3], [1, 3]], // 10: Top + Bottom
  [[0, 0], [1, 0], [0, 3], [1, 3]], // 11: Top + Bottom + Left
  [[2, 2], [3, 2], [2, 3], [3, 3]], // 12: Bottom + Right
  [[0, 2], [3, 2], [0, 3], [3, 3]], // 13: Bottom + Left + Right
  [[2, 0], [3, 0], [2, 3], [3, 3]], // 14: Top + Bottom + Right
  [[0, 0], [3, 0], [0, 3], [3, 3]], // 15: All 4 sides
];

/**
 * Exact RGSS2 4-entry Waterfall Autotile Table (`TileA1` waterfall columns).
 */
export const WATERFALL_AUTOTILE_TABLE: readonly AutotileQuarters[] = [
  [[2, 0], [1, 0], [2, 1], [1, 1]], // 0
  [[0, 0], [1, 0], [0, 1], [1, 1]], // 1: Left
  [[2, 0], [3, 0], [2, 1], [3, 1]], // 2: Right
  [[0, 0], [3, 0], [0, 1], [3, 1]], // 3: Left + Right
];

export interface DecodedAutotile {
  /** Bitmap index in TilemapVX.bitmaps (`0` = A1, `1` = A2, `2` = A3, `3` = A4) */
  sheetIndex: 0 | 1 | 2 | 3;
  /** Source pixel rectangles `[sx, sy, 16, 16]` for the 4 quadrants (TL, TR, BL, BR) */
  quarters: readonly [
    readonly [number, number],
    readonly [number, number],
    readonly [number, number],
    readonly [number, number],
  ];
  kind: number;
  shape: number;
  isWall: boolean;
  isWaterfall: boolean;
}

export function isAutotile(tileId: number): boolean {
  return tileId >= TILE_ID_A1 && tileId < TILE_ID_MAX;
}

export function getAutotileKind(tileId: number): number {
  return Math.floor((tileId - TILE_ID_A1) / 48);
}

export function getAutotileShape(tileId: number): number {
  return (tileId - TILE_ID_A1) % 48;
}

export function isTileA1(tileId: number): boolean {
  return tileId >= TILE_ID_A1 && tileId < TILE_ID_A2;
}

export function isTileA2(tileId: number): boolean {
  return tileId >= TILE_ID_A2 && tileId < TILE_ID_A3;
}

export function isTileA3(tileId: number): boolean {
  return tileId >= TILE_ID_A3 && tileId < TILE_ID_A4;
}

export function isTileA4(tileId: number): boolean {
  return tileId >= TILE_ID_A4 && tileId < TILE_ID_MAX;
}

export function isTileA5(tileId: number): boolean {
  return tileId >= TILE_ID_A5 && tileId < TILE_ID_A1;
}

export function isTableTile(tileId: number): boolean {
  return isTileA2(tileId) && getAutotileKind(tileId) >= 32 + 16; // Lower A2 row 2-3 table types
}

/**
 * Pure RGSS2 autotile decoder: maps `(tileId, animFrame)` into exact `(sheetIndex, 4x [sx, sy])`
 * source coordinates in pixels.
 */
export function decodeAutotile(tileId: number, animFrame = 0): DecodedAutotile | null {
  if (!isAutotile(tileId)) return null;
  const kind = getAutotileKind(tileId);
  const shape = getAutotileShape(tileId);
  const animX = [0, 1, 2, 1][animFrame & 3]!;
  const animY = animFrame % 3;

  let sheetIndex: 0 | 1 | 2 | 3 = 0;
  let bx = 0; // Block origin X in 32px? Actually we compute directly in pixels!
  let by = 0;
  let table: AutotileQuarters = FLOOR_AUTOTILE_TABLE[0]!;
  let isWall = false;
  let isWaterfall = false;

  if (isTileA1(tileId)) {
    sheetIndex = 0;
    const localKind = kind; // 0..15
    if (localKind === 0) {
      bx = animX * 64;
      by = 0;
      table = FLOOR_AUTOTILE_TABLE[shape]!;
    } else if (localKind === 1) {
      bx = animX * 64;
      by = 96;
      table = FLOOR_AUTOTILE_TABLE[shape]!;
    } else if (localKind === 2) {
      bx = 3 * 64;
      by = 0;
      table = FLOOR_AUTOTILE_TABLE[shape]!;
    } else if (localKind === 3) {
      bx = 3 * 64;
      by = 96;
      table = FLOOR_AUTOTILE_TABLE[shape]!;
    } else {
      const half = localKind >= 8 ? 4 : 0;
      const row = localKind >= 8 ? Math.floor((localKind - 8) / 2) : Math.floor((localKind - 4) / 2) + 2;
      if (localKind % 2 === 1) {
        isWaterfall = true;
        bx = (half + 3) * 64;
        by = row * 96 + animY * 32;
        table = WATERFALL_AUTOTILE_TABLE[shape & 3]!;
      } else {
        bx = (half + animX) * 64;
        by = row * 96;
        table = FLOOR_AUTOTILE_TABLE[shape]!;
      }
    }
  } else if (isTileA2(tileId)) {
    sheetIndex = 1;
    const localKind = kind - 16; // 0..31
    bx = (localKind % 8) * 64;
    by = Math.floor(localKind / 8) * 96;
    table = FLOOR_AUTOTILE_TABLE[shape]!;
  } else if (isTileA3(tileId)) {
    sheetIndex = 2;
    const localKind = kind - 48; // 0..31
    bx = (localKind % 8) * 64;
    by = Math.floor(localKind / 8) * 64;
    table = WALL_AUTOTILE_TABLE[shape & 15]!;
    isWall = true;
  } else {
    // TileA4 (48 kinds = 6 rows of 8: even rows are 96px wall-tops, odd rows are 64px wall-sides)
    sheetIndex = 3;
    const localKind = kind - 80; // 0..47
    const col = localKind % 8;
    const row = Math.floor(localKind / 8);
    const pair = Math.floor(row / 2);
    const isWallSide = row % 2 === 1;
    bx = col * 64;
    by = pair * 160 + (isWallSide ? 96 : 0);
    if (isWallSide) {
      isWall = true;
      table = WALL_AUTOTILE_TABLE[shape & 15]!;
    } else {
      table = FLOOR_AUTOTILE_TABLE[shape]!;
    }
  }

  return {
    sheetIndex,
    quarters: [
      [bx + table[0][0] * HALF_TILE, by + table[0][1] * HALF_TILE],
      [bx + table[1][0] * HALF_TILE, by + table[1][1] * HALF_TILE],
      [bx + table[2][0] * HALF_TILE, by + table[2][1] * HALF_TILE],
      [bx + table[3][0] * HALF_TILE, by + table[3][1] * HALF_TILE],
    ],
    kind,
    shape,
    isWall,
    isWaterfall,
  };
}

/**
 * Computes source pixel rectangle `[sx, sy]` for a normal tile (`TileB..E`, `TileA5`).
 */
export function decodeNormalTile(tileId: number): { sheetIndex: number; sx: number; sy: number } | null {
  if (tileId <= 0) return null;
  if (isTileA5(tileId)) {
    const idx = tileId - TILE_ID_A5;
    return {
      sheetIndex: 4,
      sx: (idx % 8) * TILE_SIZE,
      sy: Math.floor(idx / 8) * TILE_SIZE,
    };
  }
  if (tileId < 1024) {
    const setNumber = Math.floor(tileId / 256); // 0=B, 1=C, 2=D, 3=E
    const sheetIndex = 5 + setNumber;
    const sx = (Math.floor(tileId / 128) % 2 * 8 + (tileId % 8)) * TILE_SIZE;
    const sy = (Math.floor((tileId % 256) / 8) % 16) * TILE_SIZE;
    return { sheetIndex, sx, sy };
  }
  return null;
}

/**
 * Checks whether a tile should render on the upper star layer (above characters).
 * In RGSS2 VX, `passages[tileId] & 0x10` is the star (★) priority bit.
 */
export function isUpperLayerTile(tileId: number, passages: Table | null): boolean {
  if (tileId <= 0 || !passages) return false;
  return (passages.get(tileId) & 0x10) !== 0;
}

/**
 * Draws the 4-quadrant shadow bitmask (`bits 0..3`: TL=1, TR=2, BL=4, BR=8)
 * at `rgba(0, 0, 0, 0.5)`.
 */
export function renderShadowBits(
  ctx: CanvasRenderingContext2D,
  dx: number,
  dy: number,
  shadowBits: number,
): void {
  const mask = shadowBits & 0x0f;
  if (mask === 0) return;
  ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
  if (mask & 0x01) ctx.fillRect(dx, dy, HALF_TILE, HALF_TILE);
  if (mask & 0x02) ctx.fillRect(dx + HALF_TILE, dy, HALF_TILE, HALF_TILE);
  if (mask & 0x04) ctx.fillRect(dx, dy + HALF_TILE, HALF_TILE, HALF_TILE);
  if (mask & 0x08) ctx.fillRect(dx + HALF_TILE, dy + HALF_TILE, HALF_TILE, HALF_TILE);
}

/**
 * Authentic RPG Maker VX Tilemap (`TileA1..A5`, `TileB..E`).
 */
export class TilemapVX {
  /**
   * 9 sheets matching `Spriteset_Map#create_tilemap`:
   * [0]=TileA1, [1]=TileA2, [2]=TileA3, [3]=TileA4, [4]=TileA5,
   * [5]=TileB,  [6]=TileC,  [7]=TileD,  [8]=TileE
   */
  public bitmaps: (Bitmap | null)[] = new Array(9).fill(null);
  public mapData: Table | null = null;
  public passages: Table | null = null;
  public ox = 0;
  public oy = 0;
  public loopHorizontal = false;
  public loopVertical = false;
  public visible = true;

  private frameCount = 0;

  public update(): void {
    this.frameCount = (this.frameCount + 1) | 0;
  }

  public getAnimationFrame(): number {
    return Math.floor(this.frameCount / 30);
  }

  private sampleTile(x: number, y: number, z: number): number {
    if (!this.mapData) return 0;
    const w = this.mapData.xsize;
    const h = this.mapData.ysize;
    if (w <= 0 || h <= 0) return 0;

    let mx = x;
    let my = y;
    if (this.loopHorizontal) {
      mx = rmod(mx, w);
    } else if (mx < 0 || mx >= w) {
      return 0;
    }
    if (this.loopVertical) {
      my = rmod(my, h);
    } else if (my < 0 || my >= h) {
      return 0;
    }
    return this.mapData.get(mx, my, z);
  }

  private drawTile(ctx: CanvasRenderingContext2D, tileId: number, dx: number, dy: number): void {
    if (tileId <= 0) return;
    if (isAutotile(tileId)) {
      const decoded = decodeAutotile(tileId, this.getAnimationFrame());
      if (!decoded) return;
      const bmp = this.bitmaps[decoded.sheetIndex];
      const canvas = bmp?.getCanvas();
      if (!canvas) return;
      const q = decoded.quarters;
      ctx.drawImage(canvas, q[0][0], q[0][1], HALF_TILE, HALF_TILE, dx, dy, HALF_TILE, HALF_TILE);
      ctx.drawImage(canvas, q[1][0], q[1][1], HALF_TILE, HALF_TILE, dx + HALF_TILE, dy, HALF_TILE, HALF_TILE);
      ctx.drawImage(canvas, q[2][0], q[2][1], HALF_TILE, HALF_TILE, dx, dy + HALF_TILE, HALF_TILE, HALF_TILE);
      ctx.drawImage(
        canvas,
        q[3][0],
        q[3][1],
        HALF_TILE,
        HALF_TILE,
        dx + HALF_TILE,
        dy + HALF_TILE,
        HALF_TILE,
        HALF_TILE,
      );
      return;
    }

    const normal = decodeNormalTile(tileId);
    if (!normal) return;
    const bmp = this.bitmaps[normal.sheetIndex];
    const canvas = bmp?.getCanvas();
    if (!canvas) return;
    ctx.drawImage(canvas, normal.sx, normal.sy, TILE_SIZE, TILE_SIZE, dx, dy, TILE_SIZE, TILE_SIZE);
  }

  /**
   * Computes VX automatic wall-right shadow + optional explicit 4-quadrant shadow bits.
   */
  private computeShadowBits(mx: number, my: number): number {
    if (!this.mapData) return 0;
    // If mapData has an explicit 4th layer (zsize >= 4), use bits 0..3 directly
    if (this.mapData.zsize >= 4) {
      const explicit = this.sampleTile(mx, my, 3) & 0x0f;
      if (explicit !== 0) return explicit;
    }
    // Check RPG Maker VX automatic wall shadow:
    // Cast a left-half shadow (bits 0 | 2 = 0x05) onto floors directly right of a wall tile
    const curGround = this.sampleTile(mx, my, 0);
    const isFloor = isTileA2(curGround) || isTileA5(curGround) || isTileA1(curGround);
    if (!isFloor) return 0;

    const leftGround = this.sampleTile(mx - 1, my, 0);
    const leftUpGround = this.sampleTile(mx - 1, my - 1, 0);
    const leftIsWall = isTileA3(leftGround) || isTileA4(leftGround);
    const leftUpIsWall = isTileA3(leftUpGround) || isTileA4(leftUpGround);
    if (leftIsWall && leftUpIsWall) {
      return 0x05; // Left-top + left-bottom 16×16 quadrants
    }
    return 0;
  }

  public renderLowerLayer(
    ctx: CanvasRenderingContext2D,
    viewWidth = RGSS_WIDTH,
    viewHeight = RGSS_HEIGHT,
  ): void {
    if (!this.visible || !this.mapData) return;

    const startX = Math.floor(this.ox / TILE_SIZE);
    const startY = Math.floor(this.oy / TILE_SIZE);
    const endX = startX + Math.ceil(viewWidth / TILE_SIZE) + 1;
    const endY = startY + Math.ceil(viewHeight / TILE_SIZE) + 1;

    for (let my = startY; my <= endY; my++) {
      const dy = my * TILE_SIZE - this.oy;
      for (let mx = startX; mx <= endX; mx++) {
        const dx = mx * TILE_SIZE - this.ox;

        const t0 = this.sampleTile(mx, my, 0);
        const t1 = this.sampleTile(mx, my, 1);
        const t2 = this.sampleTile(mx, my, 2);

        if (t0 > 0) this.drawTile(ctx, t0, dx, dy);
        if (t1 > 0) this.drawTile(ctx, t1, dx, dy);

        // Shadows sit above ground (z=0,1) and below upper B-E props (z=2)
        const shadowBits = this.computeShadowBits(mx, my);
        if (shadowBits !== 0) {
          renderShadowBits(ctx, dx, dy, shadowBits);
        }

        if (t2 > 0 && !isUpperLayerTile(t2, this.passages)) {
          this.drawTile(ctx, t2, dx, dy);
        }
      }
    }
  }

  public renderUpperLayer(
    ctx: CanvasRenderingContext2D,
    viewWidth = RGSS_WIDTH,
    viewHeight = RGSS_HEIGHT,
  ): void {
    if (!this.visible || !this.mapData) return;

    const startX = Math.floor(this.ox / TILE_SIZE);
    const startY = Math.floor(this.oy / TILE_SIZE);
    const endX = startX + Math.ceil(viewWidth / TILE_SIZE) + 1;
    const endY = startY + Math.ceil(viewHeight / TILE_SIZE) + 1;

    for (let my = startY; my <= endY; my++) {
      const dy = my * TILE_SIZE - this.oy;
      for (let mx = startX; mx <= endX; mx++) {
        const dx = mx * TILE_SIZE - this.ox;
        const t2 = this.sampleTile(mx, my, 2);
        if (t2 > 0 && isUpperLayerTile(t2, this.passages)) {
          this.drawTile(ctx, t2, dx, dy);
        }
      }
    }
  }
}
