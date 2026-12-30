import { rdiv, rmod, rto_i } from '../math/ruby18';
import type {
  RPGArea,
  RPGAudioFile,
  RPGEvent,
  RPGEventPage,
  RPGMap,
  RPGMoveCommand,
  RPGMoveRoute,
  Table,
} from '../rvdata/types';
import { Game_Interpreter, type InterpreterSnapshot } from './GameInterpreter';
import { Game_Screen } from './GameScreen';
import type { RuntimeContext } from './RuntimeContext';

/**
 * Exact port of `.work-scripts/025_Game_Character.rb`.
 */
export class Game_Character {
  public id = 0;
  public x = 0;
  public y = 0;
  public realX = 0;
  public realY = 0;
  public tileId = 0;
  public characterName = '';
  public characterIndex = 0;
  public opacity = 255;
  public blendType = 0;
  public direction = 2;
  public pattern = 1;
  public moveRouteForcing = false;
  public priorityType = 1;
  public through = false;
  public bushDepth = 0;
  public animationId = 0;
  public balloonId = 0;
  public transparent = false;

  protected originalDirection = 2;
  protected originalPattern = 1;
  public moveType = 0;
  public moveSpeed = 4;
  public moveFrequency = 6;
  public moveRoute: RPGMoveRoute | null = null;
  protected moveRouteIndex = 0;
  protected originalMoveRoute: RPGMoveRoute | null = null;
  protected originalMoveRouteIndex = 0;
  public walkAnime = true;
  public stepAnime = false;
  public directionFix = false;
  protected animeCount = 0;
  protected stopCount = 0;
  protected jumpCount = 0;
  protected jumpPeak = 0;
  public locked = false;
  protected prelockDirection = 0;
  protected moveFailed = false;
  protected waitCount = 0;

  constructor(protected readonly rt: RuntimeContext) {}

  public isMoving(): boolean {
    return this.realX !== this.x * 256 || this.realY !== this.y * 256;
  }

  public isJumping(): boolean {
    return this.jumpCount > 0;
  }

  public isStopping(): boolean {
    return !(this.isMoving() || this.isJumping());
  }

  public isDash(): boolean {
    return false;
  }

  public isDebugThrough(): boolean {
    return false;
  }

  public straighten(): void {
    if (this.walkAnime || this.stepAnime) this.pattern = 1;
    this.animeCount = 0;
  }

  public forceMoveRoute(moveRoute: RPGMoveRoute): void {
    if (this.originalMoveRoute === null) {
      this.originalMoveRoute = this.moveRoute;
      this.originalMoveRouteIndex = this.moveRouteIndex;
    }
    this.moveRoute = moveRoute;
    this.moveRouteIndex = 0;
    this.moveRouteForcing = true;
    this.prelockDirection = 0;
    this.waitCount = 0;
    this.moveTypeCustom();
  }

  public isPos(x: number, y: number): boolean {
    return this.x === x && this.y === y;
  }

  public isPosNt(x: number, y: number): boolean {
    return this.isPos(x, y) && !this.through;
  }

  public isPassable(x: number, y: number): boolean {
    const rx = this.rt.map.roundX(x);
    const ry = this.rt.map.roundY(y);
    if (!this.rt.map.isValid(rx, ry)) return false;
    if (this.through || this.isDebugThrough()) return true;
    if (!this.mapPassable(rx, ry)) return false;
    if (this.collideWithCharacters(rx, ry)) return false;
    return true;
  }

  public mapPassable(x: number, y: number): boolean {
    return this.rt.map.isPassable(x, y);
  }

  protected isEventCharacter(): boolean {
    return false;
  }

  public collideWithCharacters(x: number, y: number): boolean {
    for (const ev of this.rt.map.eventsXy(x, y)) {
      if (!ev.through) {
        if (this.isEventCharacter() || ev.priorityType === 1) return true;
      }
    }
    if (this.priorityType === 1) {
      if (this.rt.player.isPosNt(x, y)) return true;
      if (this.rt.map.boat.isPosNt(x, y)) return true;
      if (this.rt.map.ship.isPosNt(x, y)) return true;
    }
    return false;
  }

  public lock(): void {
    if (!this.locked) {
      this.prelockDirection = this.direction;
      this.turnTowardPlayer();
      this.locked = true;
    }
  }

  public unlock(): void {
    if (this.locked) {
      this.locked = false;
      this.setDirection(this.prelockDirection);
    }
  }

  public moveto(x: number, y: number): void {
    this.x = rmod(x, this.rt.map.width || 1);
    this.y = rmod(y, this.rt.map.height || 1);
    this.realX = this.x * 256;
    this.realY = this.y * 256;
    this.prelockDirection = 0;
    this.straighten();
    this.updateBushDepth();
  }

  public setDirection(direction: number): void {
    if (!this.directionFix && direction !== 0) {
      this.direction = direction;
      this.stopCount = 0;
    }
  }

  public isObject(): boolean {
    return this.tileId > 0 || this.characterName.startsWith('!');
  }

  public screenX(): number {
    return rdiv(this.rt.map.adjustX(this.realX) + 8007, 8) - 1000 + 16;
  }

  public screenY(): number {
    const th = this.isObject() ? 0 : 4;
    return (
      rdiv(this.rt.map.adjustY(this.realY) + 8007, 8) -
      1000 +
      32 -
      th -
      this.jumpHeight()
    );
  }

  public screenZ(): number {
    if (this.priorityType === 2) return 200;
    if (this.priorityType === 0) return 60;
    if (this.tileId > 0) {
      const passage = this.rt.map.passages?.get(this.tileId) ?? 0;
      if ((passage & 0x10) !== 0) return 160;
    }
    return 100;
  }

  public jumpHeight(): number {
    return rdiv(
      this.jumpPeak * this.jumpPeak -
        Math.pow(Math.abs(this.jumpCount - this.jumpPeak), 2),
      2,
    );
  }

  public update(): void {
    if (this.isJumping()) {
      this.updateJump();
    } else if (this.isMoving()) {
      this.updateMove();
    } else {
      this.updateStop();
    }
    if (this.waitCount > 0) {
      this.waitCount -= 1;
    } else if (this.moveRouteForcing) {
      this.moveTypeCustom();
    } else if (!this.locked) {
      this.updateSelfMovement();
    }
    this.updateAnimation();
  }

  protected updateJump(): void {
    this.jumpCount -= 1;
    this.realX = rdiv(this.realX * this.jumpCount + this.x * 256, this.jumpCount + 1);
    this.realY = rdiv(this.realY * this.jumpCount + this.y * 256, this.jumpCount + 1);
    this.updateBushDepth();
  }

  protected updateMove(): void {
    const distance = 1 << (this.moveSpeed + (this.isDash() ? 1 : 0));
    if (this.y * 256 > this.realY) this.realY = Math.min(this.realY + distance, this.y * 256);
    if (this.x * 256 < this.realX) this.realX = Math.max(this.realX - distance, this.x * 256);
    if (this.x * 256 > this.realX) this.realX = Math.min(this.realX + distance, this.x * 256);
    if (this.y * 256 < this.realY) this.realY = Math.max(this.realY - distance, this.y * 256);
    this.updateBushDepth();
    if (this.walkAnime) {
      this.animeCount += 1.5;
    } else if (this.stepAnime) {
      this.animeCount += 1;
    }
  }

  protected updateStop(): void {
    if (this.stepAnime) {
      this.animeCount += 1;
    } else if (this.pattern !== this.originalPattern) {
      this.animeCount += 1.5;
    }
    if (!this.locked) {
      this.stopCount += 1;
    }
  }

  protected updateSelfMovement(): void {
    if (this.stopCount > 30 * (5 - this.moveFrequency)) {
      switch (this.moveType) {
        case 1: this.moveTypeRandom(); break;
        case 2: this.moveTypeTowardPlayer(); break;
        case 3: this.moveTypeCustom(); break;
      }
    }
  }

  protected updateAnimation(): void {
    let speed = this.moveSpeed + (this.isDash() ? 1 : 0);
    if (this.animeCount > 18 - speed * 2) {
      if (!this.stepAnime && this.stopCount > 0) {
        this.pattern = this.originalPattern;
      } else {
        this.pattern = (this.pattern + 1) % 4;
      }
      this.animeCount = 0;
    }
  }

  public updateBushDepth(): void {
    if (this.isObject() || this.priorityType !== 1 || this.jumpCount > 0) {
      this.bushDepth = 0;
    } else {
      const bush = this.rt.map.isBush(this.x, this.y);
      if (bush && !this.isMoving()) this.bushDepth = 8;
      else if (!bush) this.bushDepth = 0;
    }
  }

  protected moveTypeRandom(): void {
    switch (this.rt.rng.rand(6)) {
      case 0: case 1: this.moveRandom(); break;
      case 2: case 3: case 4: this.moveForward(); break;
      case 5: this.stopCount = 0; break;
    }
  }

  protected moveTypeTowardPlayer(): void {
    const sx = this.x - this.rt.player.x;
    const sy = this.y - this.rt.player.y;
    if (Math.abs(sx) + Math.abs(sy) >= 20) {
      this.moveRandom();
    } else {
      switch (this.rt.rng.rand(6)) {
        case 0: case 1: case 2: case 3: this.moveTowardPlayer(); break;
        case 4: this.moveRandom(); break;
        case 5: this.moveForward(); break;
      }
    }
  }

  protected moveTypeCustom(): void {
    if (!this.isStopping() || !this.moveRoute) return;
    this.moveFailed = false;
    const command: RPGMoveCommand | undefined = this.moveRoute.list[this.moveRouteIndex];
    if (!command) return;

    if (command.code === 0) {
      if (this.moveRoute.repeat) {
        this.moveRouteIndex = 0;
      } else if (this.moveRouteForcing) {
        this.moveRouteForcing = false;
        this.moveRoute = this.originalMoveRoute;
        this.moveRouteIndex = this.originalMoveRouteIndex;
        this.originalMoveRoute = null;
      }
      return;
    }

    const params = command.parameters;
    switch (command.code) {
      case 1: this.moveDown(); break;
      case 2: this.moveLeft(); break;
      case 3: this.moveRight(); break;
      case 4: this.moveUp(); break;
      case 5: this.moveLowerLeft(); break;
      case 6: this.moveLowerRight(); break;
      case 7: this.moveUpperLeft(); break;
      case 8: this.moveUpperRight(); break;
      case 9: this.moveRandom(); break;
      case 10: this.moveTowardPlayer(); break;
      case 11: this.moveAwayFromPlayer(); break;
      case 12: this.moveForward(); break;
      case 13: this.moveBackward(); break;
      case 14: this.jump(Number(params[0]), Number(params[1])); break;
      case 15: this.waitCount = Number(params[0]) - 1; break;
      case 16: this.turnDown(); break;
      case 17: this.turnLeft(); break;
      case 18: this.turnRight(); break;
      case 19: this.turnUp(); break;
      case 20: this.turnRight90(); break;
      case 21: this.turnLeft90(); break;
      case 22: this.turn180(); break;
      case 23: this.turnRightOrLeft90(); break;
      case 24: this.turnRandom(); break;
      case 25: this.turnTowardPlayer(); break;
      case 26: this.turnAwayFromPlayer(); break;
      case 27: this.rt.switches.set(Number(params[0]), true); this.rt.map.needRefresh = true; break;
      case 28: this.rt.switches.set(Number(params[0]), false); this.rt.map.needRefresh = true; break;
      case 29: this.moveSpeed = Number(params[0]); break;
      case 30: this.moveFrequency = Number(params[0]); break;
      case 31: this.walkAnime = true; break;
      case 32: this.walkAnime = false; break;
      case 33: this.stepAnime = true; break;
      case 34: this.stepAnime = false; break;
      case 35: this.directionFix = true; break;
      case 36: this.directionFix = false; break;
      case 37: this.through = true; break;
      case 38: this.through = false; break;
      case 39: this.transparent = true; break;
      case 40: this.transparent = false; break;
      case 41: this.setGraphic(String(params[0]), Number(params[1])); break;
      case 42: this.opacity = Number(params[0]); break;
      case 43: this.blendType = Number(params[0]); break;
      case 44: this.rt.audio?.playSe?.(params[0] as RPGAudioFile); break;
    }

    if (!this.moveRoute.skippable && this.moveFailed) return;
    this.moveRouteIndex += 1;
  }

  public increaseSteps(): void {
    this.stopCount = 0;
    this.updateBushDepth();
  }

  public distanceXFromPlayer(): number {
    let sx = this.x - this.rt.player.x;
    if (this.rt.map.isLoopHorizontal()) {
      if (Math.abs(sx) > rdiv(this.rt.map.width, 2)) {
        sx -= this.rt.map.width;
      }
    }
    return sx;
  }

  public distanceYFromPlayer(): number {
    let sy = this.y - this.rt.player.y;
    if (this.rt.map.isLoopVertical()) {
      if (Math.abs(sy) > rdiv(this.rt.map.height, 2)) {
        sy -= this.rt.map.height;
      }
    }
    return sy;
  }

  public moveDown(turnOk = true): void {
    if (this.isPassable(this.x, this.y + 1)) {
      this.turnDown();
      this.y = this.rt.map.roundY(this.y + 1);
      this.realY = (this.y - 1) * 256;
      this.increaseSteps();
      this.moveFailed = false;
    } else {
      if (turnOk) this.turnDown();
      this.checkEventTriggerTouch(this.x, this.y + 1);
      this.moveFailed = true;
    }
  }

  public moveLeft(turnOk = true): void {
    if (this.isPassable(this.x - 1, this.y)) {
      this.turnLeft();
      this.x = this.rt.map.roundX(this.x - 1);
      this.realX = (this.x + 1) * 256;
      this.increaseSteps();
      this.moveFailed = false;
    } else {
      if (turnOk) this.turnLeft();
      this.checkEventTriggerTouch(this.x - 1, this.y);
      this.moveFailed = true;
    }
  }

  public moveRight(turnOk = true): void {
    if (this.isPassable(this.x + 1, this.y)) {
      this.turnRight();
      this.x = this.rt.map.roundX(this.x + 1);
      this.realX = (this.x - 1) * 256;
      this.increaseSteps();
      this.moveFailed = false;
    } else {
      if (turnOk) this.turnRight();
      this.checkEventTriggerTouch(this.x + 1, this.y);
      this.moveFailed = true;
    }
  }

  public moveUp(turnOk = true): void {
    if (this.isPassable(this.x, this.y - 1)) {
      this.turnUp();
      this.y = this.rt.map.roundY(this.y - 1);
      this.realY = (this.y + 1) * 256;
      this.increaseSteps();
      this.moveFailed = false;
    } else {
      if (turnOk) this.turnUp();
      this.checkEventTriggerTouch(this.x, this.y - 1);
      this.moveFailed = true;
    }
  }

  public moveLowerLeft(): void {
    if (!this.directionFix) {
      this.direction = this.direction === 6 ? 4 : this.direction === 8 ? 2 : this.direction;
    }
    if (
      (this.isPassable(this.x, this.y + 1) && this.isPassable(this.x - 1, this.y + 1)) ||
      (this.isPassable(this.x - 1, this.y) && this.isPassable(this.x - 1, this.y + 1))
    ) {
      this.x -= 1;
      this.y += 1;
      this.increaseSteps();
      this.moveFailed = false;
    } else {
      this.moveFailed = true;
    }
  }

  public moveLowerRight(): void {
    if (!this.directionFix) {
      this.direction = this.direction === 4 ? 6 : this.direction === 8 ? 2 : this.direction;
    }
    if (
      (this.isPassable(this.x, this.y + 1) && this.isPassable(this.x + 1, this.y + 1)) ||
      (this.isPassable(this.x + 1, this.y) && this.isPassable(this.x + 1, this.y + 1))
    ) {
      this.x += 1;
      this.y += 1;
      this.increaseSteps();
      this.moveFailed = false;
    } else {
      this.moveFailed = true;
    }
  }

  public moveUpperLeft(): void {
    if (!this.directionFix) {
      this.direction = this.direction === 6 ? 4 : this.direction === 2 ? 8 : this.direction;
    }
    if (
      (this.isPassable(this.x, this.y - 1) && this.isPassable(this.x - 1, this.y - 1)) ||
      (this.isPassable(this.x - 1, this.y) && this.isPassable(this.x - 1, this.y - 1))
    ) {
      this.x -= 1;
      this.y -= 1;
      this.increaseSteps();
      this.moveFailed = false;
    } else {
      this.moveFailed = true;
    }
  }

  public moveUpperRight(): void {
    if (!this.directionFix) {
      this.direction = this.direction === 4 ? 6 : this.direction === 2 ? 8 : this.direction;
    }
    if (
      (this.isPassable(this.x, this.y - 1) && this.isPassable(this.x + 1, this.y - 1)) ||
      (this.isPassable(this.x + 1, this.y) && this.isPassable(this.x + 1, this.y - 1))
    ) {
      this.x += 1;
      this.y -= 1;
      this.increaseSteps();
      this.moveFailed = false;
    } else {
      this.moveFailed = true;
    }
  }

  public moveRandom(): void {
    switch (this.rt.rng.rand(4)) {
      case 0: this.moveDown(false); break;
      case 1: this.moveLeft(false); break;
      case 2: this.moveRight(false); break;
      case 3: this.moveUp(false); break;
    }
  }

  public moveTowardPlayer(): void {
    const sx = this.distanceXFromPlayer();
    const sy = this.distanceYFromPlayer();
    if (sx !== 0 || sy !== 0) {
      if (Math.abs(sx) > Math.abs(sy)) {
        if (sx > 0) this.moveLeft();
        else this.moveRight();
        if (this.moveFailed && sy !== 0) {
          if (sy > 0) this.moveUp();
          else this.moveDown();
        }
      } else {
        if (sy > 0) this.moveUp();
        else this.moveDown();
        if (this.moveFailed && sx !== 0) {
          if (sx > 0) this.moveLeft();
          else this.moveRight();
        }
      }
    }
  }

  public moveAwayFromPlayer(): void {
    const sx = this.distanceXFromPlayer();
    const sy = this.distanceYFromPlayer();
    if (sx !== 0 || sy !== 0) {
      if (Math.abs(sx) > Math.abs(sy)) {
        if (sx > 0) this.moveRight();
        else this.moveLeft();
        if (this.moveFailed && sy !== 0) {
          if (sy > 0) this.moveDown();
          else this.moveUp();
        }
      } else {
        if (sy > 0) this.moveDown();
        else this.moveUp();
        if (this.moveFailed && sx !== 0) {
          if (sx > 0) this.moveRight();
          else this.moveLeft();
        }
      }
    }
  }

  public moveForward(): void {
    switch (this.direction) {
      case 2: this.moveDown(false); break;
      case 4: this.moveLeft(false); break;
      case 6: this.moveRight(false); break;
      case 8: this.moveUp(false); break;
    }
  }

  public moveBackward(): void {
    const lastFix = this.directionFix;
    this.directionFix = true;
    switch (this.direction) {
      case 2: this.moveUp(false); break;
      case 4: this.moveRight(false); break;
      case 6: this.moveLeft(false); break;
      case 8: this.moveDown(false); break;
    }
    this.directionFix = lastFix;
  }

  public jump(xPlus: number, yPlus: number): void {
    if (Math.abs(xPlus) > Math.abs(yPlus)) {
      if (xPlus < 0) this.turnLeft();
      else this.turnRight();
    } else if (Math.abs(xPlus) < Math.abs(yPlus)) {
      if (yPlus < 0) this.turnUp();
      else this.turnDown();
    }
    this.x += xPlus;
    this.y += yPlus;
    const distance = Math.round(Math.sqrt(xPlus * xPlus + yPlus * yPlus));
    this.jumpPeak = 10 + distance - this.moveSpeed;
    this.jumpCount = this.jumpPeak * 2;
    this.stopCount = 0;
    this.straighten();
  }

  public turnDown(): void { this.setDirection(2); }
  public turnLeft(): void { this.setDirection(4); }
  public turnRight(): void { this.setDirection(6); }
  public turnUp(): void { this.setDirection(8); }

  public turnRight90(): void {
    switch (this.direction) {
      case 2: this.turnLeft(); break;
      case 4: this.turnUp(); break;
      case 6: this.turnDown(); break;
      case 8: this.turnRight(); break;
    }
  }

  public turnLeft90(): void {
    switch (this.direction) {
      case 2: this.turnRight(); break;
      case 4: this.turnDown(); break;
      case 6: this.turnUp(); break;
      case 8: this.turnLeft(); break;
    }
  }

  public turn180(): void {
    this.setDirection(10 - this.direction);
  }

  public turnRightOrLeft90(): void {
    if (this.rt.rng.rand(2) === 0) this.turnRight90();
    else this.turnLeft90();
  }

  public turnRandom(): void {
    this.setDirection(2 + this.rt.rng.rand(4) * 2);
  }

  public turnTowardPlayer(): void {
    const sx = this.distanceXFromPlayer();
    const sy = this.distanceYFromPlayer();
    if (Math.abs(sx) > Math.abs(sy)) {
      if (sx > 0) this.turnLeft();
      else this.turnRight();
    } else if (Math.abs(sx) < Math.abs(sy)) {
      if (sy > 0) this.turnUp();
      else this.turnDown();
    }
  }

  public turnAwayFromPlayer(): void {
    const sx = this.distanceXFromPlayer();
    const sy = this.distanceYFromPlayer();
    if (Math.abs(sx) > Math.abs(sy)) {
      if (sx > 0) this.turnRight();
      else this.turnLeft();
    } else if (Math.abs(sx) < Math.abs(sy)) {
      if (sy > 0) this.turnDown();
      else this.turnUp();
    }
  }

  public setGraphic(characterName: string, characterIndex: number): void {
    this.tileId = 0;
    this.characterName = characterName;
    this.characterIndex = characterIndex;
  }

  public checkEventTriggerTouch(_x: number, _y: number): void {
    // Overridden by subclasses
  }
}

export interface EventRuntimeSnapshot {
  id: number;
  x: number;
  y: number;
  realX: number;
  realY: number;
  direction: number;
  pattern: number;
  originalDirection: number;
  originalPattern: number;
  through: boolean;
  transparent: boolean;
  opacity: number;
  moveSpeed: number;
  moveFrequency: number;
  moveRouteIndex: number;
  moveRouteForcing: boolean;
  locked: boolean;
  prelockDirection: number;
  erased: boolean;
  waitCount: number;
  parallelInterpreter?: InterpreterSnapshot | null;
}

/**
 * Exact port of `.work-scripts/026_Game_Event.rb`.
 */
export class Game_Event extends Game_Character {
  protected override isEventCharacter(): boolean {
    return true;
  }
  public readonly mapId: number;
  public readonly eventData: RPGEvent;
  public page: RPGEventPage | null = null;
  public pageIndex = -1;
  public trigger: number | null = null;
  public starting = false;
  public erased = false;
  private interpreter: Game_Interpreter | null = null;

  constructor(rt: RuntimeContext, mapId: number, eventData: RPGEvent) {
    super(rt);
    this.mapId = mapId;
    this.eventData = eventData;
    this.id = eventData.id;
    this.erased = false;
    this.starting = false;
    this.through = true; // 026_Game_Event.rb:27 — unactivated events must not block!
    this.moveto(eventData.x, eventData.y);
    this.refresh();
  }

  public clearStarting(): void {
    this.starting = false;
  }

  public isConditionsMet(page: RPGEventPage): boolean {
    const c = page.condition;
    if (c.switch1_valid && !this.rt.switches.get(c.switch1_id)) return false;
    if (c.switch2_valid && !this.rt.switches.get(c.switch2_id)) return false;
    if (c.variable_valid && this.rt.variables.get(c.variable_id) < c.variable_value) {
      return false;
    }
    if (
      c.self_switch_valid &&
      !this.rt.selfSwitches.get(this.mapId, this.eventData.id, c.self_switch_ch)
    ) {
      return false;
    }
    if (c.item_valid) {
      const item = this.rt.db.items[c.item_id];
      if (!item || !this.rt.party.hasItem(item)) return false;
    }
    if (c.actor_valid) {
      const actor = this.rt.actors.get(c.actor_id);
      if (!actor || !this.rt.party.members().includes(actor)) return false;
    }
    return true;
  }

  public setup(newPage: RPGEventPage | null, newPageIndex: number): void {
    this.page = newPage;
    this.pageIndex = newPageIndex;
    if (this.page === null) {
      this.tileId = 0;
      this.characterName = '';
      this.characterIndex = 0;
      this.moveType = 0;
      this.through = true;
      this.trigger = null;
      this.interpreter = null;
    } else {
      this.tileId = this.page.graphic.tile_id;
      this.characterName = this.page.graphic.character_name;
      this.characterIndex = this.page.graphic.character_index;
      if (this.originalDirection !== this.page.graphic.direction) {
        this.direction = this.page.graphic.direction;
        this.originalDirection = this.direction;
        this.prelockDirection = 0;
      }
      if (this.originalPattern !== this.page.graphic.pattern) {
        this.pattern = this.page.graphic.pattern;
        this.originalPattern = this.pattern;
      }
      this.moveType = this.page.move_type;
      this.moveSpeed = this.page.move_speed;
      this.moveFrequency = this.page.move_frequency;
      this.moveRoute = this.page.move_route;
      this.moveRouteIndex = 0;
      this.moveRouteForcing = false;
      this.walkAnime = this.page.walk_anime;
      this.stepAnime = this.page.step_anime;
      this.directionFix = this.page.direction_fix;
      this.through = this.page.through;
      this.priorityType = this.page.priority_type;
      this.trigger = this.page.trigger;
      if (this.trigger === 4) {
        this.interpreter = new Game_Interpreter(this.rt);
      } else {
        this.interpreter = null;
      }
    }
    this.updateBushDepth();
  }

  public refresh(): void {
    let newPage: RPGEventPage | null = null;
    let newPageIndex = -1;
    if (!this.erased) {
      for (let i = this.eventData.pages.length - 1; i >= 0; i--) {
        const p = this.eventData.pages[i]!;
        if (this.isConditionsMet(p)) {
          newPage = p;
          newPageIndex = i;
          break;
        }
      }
    }
    if (newPage !== this.page) {
      this.clearStarting();
      this.setup(newPage, newPageIndex);
      this.checkEventTriggerAuto();
    }
  }

  public start(): void {
    if (this.page && this.page.list.length > 1) {
      this.starting = true;
    }
  }

  public erase(): void {
    this.erased = true;
    this.refresh();
  }

  public checkEventTriggerAuto(): void {
    if (this.trigger === 3) this.start();
  }

  public override checkEventTriggerTouch(x: number, y: number): void {
    if (this.rt.map.interpreter.isRunning()) return;
    if (this.trigger === 2 && this.rt.player.isPos(x, y)) {
      if (!this.isJumping() && this.priorityType === 1) {
        this.start();
      }
    }
  }

  public override update(): void {
    super.update();
    this.checkEventTriggerAuto();
    if (this.interpreter !== null) {
      if (!this.interpreter.isRunning() && this.page) {
        this.interpreter.setup(this.page.list, this.eventData.id, {
          kind: 'map',
          mapId: this.mapId,
          eventId: this.eventData.id,
          pageIndex: this.pageIndex,
        });
      }
      this.interpreter.update();
    }
  }

  public toRuntimeJSON(): EventRuntimeSnapshot {
    return {
      id: this.id,
      x: this.x,
      y: this.y,
      realX: this.realX,
      realY: this.realY,
      direction: this.direction,
      pattern: this.pattern,
      originalDirection: this.originalDirection,
      originalPattern: this.originalPattern,
      through: this.through,
      transparent: this.transparent,
      opacity: this.opacity,
      moveSpeed: this.moveSpeed,
      moveFrequency: this.moveFrequency,
      moveRouteIndex: this.moveRouteIndex,
      moveRouteForcing: this.moveRouteForcing,
      locked: this.locked,
      prelockDirection: this.prelockDirection,
      erased: this.erased,
      waitCount: this.waitCount,
      parallelInterpreter: this.interpreter ? this.interpreter.toJSON() : null,
    };
  }

  public loadRuntimeJSON(s: EventRuntimeSnapshot): void {
    this.erased = s.erased;
    this.refresh();
    this.x = s.x;
    this.y = s.y;
    this.realX = s.realX;
    this.realY = s.realY;
    this.direction = s.direction;
    this.pattern = s.pattern;
    this.originalDirection = s.originalDirection;
    this.originalPattern = s.originalPattern;
    this.through = s.through;
    this.transparent = s.transparent;
    this.opacity = s.opacity;
    this.moveSpeed = s.moveSpeed;
    this.moveFrequency = s.moveFrequency;
    this.moveRouteIndex = s.moveRouteIndex;
    this.moveRouteForcing = s.moveRouteForcing;
    this.locked = s.locked;
    this.prelockDirection = s.prelockDirection;
    this.waitCount = s.waitCount;
    if (this.trigger === 4 && s.parallelInterpreter) {
      if (!this.interpreter) {
        this.interpreter = new Game_Interpreter(this.rt);
      }
      this.interpreter.loadJSON(s.parallelInterpreter);
    }
    this.updateBushDepth();
  }
}

/**
 * Exact port of `.work-scripts/027_Game_Vehicle.rb`.
 */
export class Game_Vehicle extends Game_Character {
  public static readonly MAX_ALTITUDE = 32;

  public readonly type: number; // 0=boat, 1=ship, 2=airship
  public mapId = 0;
  public altitude = 0;
  public driving = false;
  public bgm: RPGAudioFile | null = null;

  constructor(rt: RuntimeContext, type: number) {
    super(rt);
    this.type = type;
    this.direction = 4;
    this.walkAnime = false;
    this.stepAnime = false;
    this.loadSystemSettings();
  }

  public loadSystemSettings(): void {
    const sys = this.rt.db.system;
    const v =
      this.type === 0 ? sys.boat : this.type === 1 ? sys.ship : this.type === 2 ? sys.airship : null;
    if (v) {
      this.characterName = v.character_name;
      this.characterIndex = v.character_index;
      this.bgm = v.bgm;
      this.mapId = v.start_map_id;
      this.x = v.start_x;
      this.y = v.start_y;
    }
  }

  public refresh(): void {
    if (this.driving) {
      this.mapId = this.rt.map.mapId;
      this.syncWithPlayer();
    } else if (this.mapId === this.rt.map.mapId) {
      this.moveto(this.x, this.y);
    }
    if (this.type === 0) {
      this.priorityType = 1;
      this.moveSpeed = 4;
    } else if (this.type === 1) {
      this.priorityType = 1;
      this.moveSpeed = 5;
    } else if (this.type === 2) {
      this.priorityType = this.driving ? 2 : 0;
      this.moveSpeed = 6;
    }
    this.walkAnime = this.driving;
    this.stepAnime = this.driving;
  }

  public setLocation(mapId: number, x: number, y: number): void {
    this.mapId = mapId;
    this.x = x;
    this.y = y;
    this.refresh();
  }

  public override isPos(x: number, y: number): boolean {
    return this.mapId === this.rt.map.mapId && super.isPos(x, y);
  }

  public getOn(): void {
    this.driving = true;
    this.walkAnime = true;
    this.stepAnime = true;
    if (this.type === 2) this.priorityType = 2;
    if (this.bgm) this.rt.audio?.playBgm?.(this.bgm);
  }

  public getOff(): void {
    this.driving = false;
    this.walkAnime = false;
    this.stepAnime = false;
    this.direction = 4;
  }

  public syncWithPlayer(): void {
    this.x = this.rt.player.x;
    this.y = this.rt.player.y;
    this.realX = this.rt.player.realX;
    this.realY = this.rt.player.realY;
    this.direction = this.rt.player.direction;
    this.updateBushDepth();
  }

  public override update(): void {
    super.update();
    if (this.type === 2) {
      if (this.driving) {
        if (this.altitude < Game_Vehicle.MAX_ALTITUDE) this.altitude += 1;
      } else if (this.altitude > 0) {
        this.altitude -= 1;
        if (this.altitude === 0) this.priorityType = 0;
      }
    }
  }
}

/**
 * Exact port of `.work-scripts/024_Game_CommonEvent.rb`.
 */
export class Game_CommonEvent {
  public readonly commonEventId: number;
  private interpreter: Game_Interpreter | null = null;

  constructor(
    private readonly rt: RuntimeContext,
    commonEventId: number,
  ) {
    this.commonEventId = commonEventId;
    this.refresh();
  }

  public get data() {
    return this.rt.db.commonEvents[this.commonEventId] ?? null;
  }

  public refresh(): void {
    const ce = this.data;
    if (ce && ce.trigger === 2 && this.rt.switches.get(ce.switch_id)) {
      if (this.interpreter === null) {
        this.interpreter = new Game_Interpreter(this.rt);
      }
    } else {
      this.interpreter = null;
    }
  }

  public update(): void {
    if (this.interpreter !== null) {
      if (!this.interpreter.isRunning() && this.data) {
        this.interpreter.setup(this.data.list, 0, {
          kind: 'common',
          commonEventId: this.commonEventId,
        });
      }
      this.interpreter.update();
    }
  }
}

/**
 * Exact port of `.work-scripts/023_Game_Map.rb`.
 */
export class Game_Map {
  public readonly screen = new Game_Screen();
  public readonly interpreter: Game_Interpreter;
  public mapId = 0;
  public mapData: RPGMap | null = null;
  public displayX = 0;
  public displayY = 0;
  public parallaxName = '';
  public parallaxLoopX = false;
  public parallaxLoopY = false;
  public parallaxSx = 0;
  public parallaxSy = 0;
  public parallaxX = 0;
  public parallaxY = 0;
  public passages: Table | null = null;
  public events: Record<number, Game_Event> = {};
  public commonEvents: Record<number, Game_CommonEvent> = {};
  public vehicles: [Game_Vehicle, Game_Vehicle, Game_Vehicle];
  public needRefresh = false;

  private scrollDirection = 2;
  private scrollRest = 0;
  private scrollSpeed = 4;
  private marginX = 0;
  private marginY = 0;

  constructor(private readonly rt: RuntimeContext) {
    this.interpreter = new Game_Interpreter(rt, 0, true);
    this.vehicles = [
      new Game_Vehicle(rt, 0),
      new Game_Vehicle(rt, 1),
      new Game_Vehicle(rt, 2),
    ];
  }

  public get boat(): Game_Vehicle { return this.vehicles[0]; }
  public get ship(): Game_Vehicle { return this.vehicles[1]; }
  public get airship(): Game_Vehicle { return this.vehicles[2]; }

  public setup(mapId: number, mapData?: RPGMap): void {
    this.mapId = mapId;
    if (mapData) {
      this.mapData = mapData;
    } else if (this.rt.db.loadMap) {
      const loaded = this.rt.db.loadMap(mapId);
      if (!(loaded instanceof Promise)) {
        this.mapData = loaded;
      }
    }
    this.displayX = 0;
    this.displayY = 0;
    this.passages = this.rt.db.system.passages;
    for (const v of this.vehicles) v.refresh();
    this.setupEvents();
    this.setupScroll();
    this.setupParallax();
    this.needRefresh = false;
  }

  public async setupAsync(mapId: number): Promise<void> {
    const mapData = this.rt.db.loadMap ? await this.rt.db.loadMap(mapId) : undefined;
    this.setup(mapId, mapData);
  }

  private setupEvents(): void {
    this.events = {};
    if (this.mapData) {
      for (const [idStr, ev] of Object.entries(this.mapData.events)) {
        this.events[Number(idStr)] = new Game_Event(this.rt, this.mapId, ev);
      }
    }
    this.commonEvents = {};
    for (let i = 1; i < this.rt.db.commonEvents.length; i++) {
      if (this.rt.db.commonEvents[i]) {
        this.commonEvents[i] = new Game_CommonEvent(this.rt, i);
      }
    }
  }

  private setupScroll(): void {
    this.scrollDirection = 2;
    this.scrollRest = 0;
    this.scrollSpeed = 4;
    this.marginX = rdiv((this.width - 17) * 256, 2);
    this.marginY = rdiv((this.height - 13) * 256, 2);
  }

  private setupParallax(): void {
    if (!this.mapData) return;
    this.parallaxName = this.mapData.parallax_name;
    this.parallaxLoopX = this.mapData.parallax_loop_x;
    this.parallaxLoopY = this.mapData.parallax_loop_y;
    this.parallaxSx = this.mapData.parallax_sx;
    this.parallaxSy = this.mapData.parallax_sy;
    this.parallaxX = 0;
    this.parallaxY = 0;
  }

  public get width(): number { return this.mapData?.width ?? 17; }
  public get height(): number { return this.mapData?.height ?? 13; }
  public get encounterList(): number[] { return this.mapData?.encounter_list ?? []; }
  public get encounterStep(): number { return this.mapData?.encounter_step ?? 30; }
  public get data(): Table | null { return this.mapData?.data ?? null; }
  public get disableDashing(): boolean { return this.mapData?.disable_dashing ?? false; }

  public isLoopHorizontal(): boolean {
    const t = this.mapData?.scroll_type ?? 0;
    return t === 2 || t === 3;
  }

  public isLoopVertical(): boolean {
    const t = this.mapData?.scroll_type ?? 0;
    return t === 1 || t === 3;
  }

  public autoplay(): void {
    if (this.mapData?.autoplay_bgm) {
      this.rt.audio?.playBgm?.(this.mapData.bgm);
    }
    if (this.mapData?.autoplay_bgs) {
      this.rt.audio?.playBgs?.(this.mapData.bgs);
    }
  }

  public refresh(): void {
    for (const ev of Object.values(this.events)) ev.refresh();
    for (const ce of Object.values(this.commonEvents)) ce.refresh();
    this.needRefresh = false;
  }

  public roundX(x: number): number {
    return this.isLoopHorizontal() ? rmod(x, this.width) : x;
  }

  public roundY(y: number): number {
    return this.isLoopVertical() ? rmod(y, this.height) : y;
  }

  public xWithDirection(x: number, direction: number): number {
    return this.roundX(x + (direction === 6 ? 1 : direction === 4 ? -1 : 0));
  }

  public yWithDirection(y: number, direction: number): number {
    return this.roundY(y + (direction === 2 ? 1 : direction === 8 ? -1 : 0));
  }

  public isValid(x: number, y: number): boolean {
    return x >= 0 && x < this.width && y >= 0 && y < this.height;
  }

  public adjustX(x: number): number {
    if (this.isLoopHorizontal() && x < this.displayX - this.marginX) {
      return x - this.displayX + this.width * 256;
    }
    return x - this.displayX;
  }

  public adjustY(y: number): number {
    if (this.isLoopVertical() && y < this.displayY - this.marginY) {
      return y - this.displayY + this.height * 256;
    }
    return y - this.displayY;
  }

  public setDisplayPos(x: number, y: number): void {
    if (this.isLoopHorizontal()) {
      this.displayX = rmod(x + this.width * 256, this.width * 256);
    } else {
      this.displayX = Math.max(0, Math.min(x, (this.width - 17) * 256));
    }
    if (this.isLoopVertical()) {
      this.displayY = rmod(y + this.height * 256, this.height * 256);
    } else {
      this.displayY = Math.max(0, Math.min(y, (this.height - 13) * 256));
    }
    this.parallaxX = x;
    this.parallaxY = y;
  }

  /** Exact port of `023_Game_Map.rb:133-149` `calc_parallax_x`. */
  public calcParallaxX(bitmapWidth: number): number {
    if (bitmapWidth <= 0) return 0;
    if (this.parallaxLoopX) return rdiv(this.parallaxX, 16);
    if (this.isLoopHorizontal()) return 0;
    const w1 = bitmapWidth - 544;
    const w2 = this.width * 32 - 544;
    if (w1 <= 0 || w2 <= 0) return 0;
    return rdiv(rdiv(this.parallaxX * w1, w2), 8);
  }

  /** Exact port of `023_Game_Map.rb:154-170` `calc_parallax_y`. */
  public calcParallaxY(bitmapHeight: number): number {
    if (bitmapHeight <= 0) return 0;
    if (this.parallaxLoopY) return rdiv(this.parallaxY, 16);
    if (this.isLoopVertical()) return 0;
    const h1 = bitmapHeight - 416;
    const h2 = this.height * 32 - 416;
    if (h1 <= 0 || h2 <= 0) return 0;
    return rdiv(rdiv(this.parallaxY * h1, h2), 8);
  }

  public startScroll(direction: number, distance: number, speed: number): void {
    this.scrollDirection = direction;
    this.scrollRest = distance * 256;
    this.scrollSpeed = speed;
  }

  public isScrolling(): boolean {
    return this.scrollRest > 0;
  }

  public scrollDown(distance: number): void {
    if (this.isLoopVertical()) {
      this.displayY = rmod(this.displayY + distance, this.height * 256);
      this.parallaxY += distance;
    } else {
      const lastY = this.displayY;
      this.displayY = Math.min(this.displayY + distance, (this.height - 13) * 256);
      this.parallaxY += this.displayY - lastY;
    }
  }

  public scrollLeft(distance: number): void {
    if (this.isLoopHorizontal()) {
      this.displayX = rmod(this.displayX + this.width * 256 - distance, this.width * 256);
      this.parallaxX -= distance;
    } else {
      const lastX = this.displayX;
      this.displayX = Math.max(this.displayX - distance, 0);
      this.parallaxX += this.displayX - lastX;
    }
  }

  public scrollRight(distance: number): void {
    if (this.isLoopHorizontal()) {
      this.displayX = rmod(this.displayX + distance, this.width * 256);
      this.parallaxX += distance;
    } else {
      const lastX = this.displayX;
      this.displayX = Math.min(this.displayX + distance, (this.width - 17) * 256);
      this.parallaxX += this.displayX - lastX;
    }
  }

  public scrollUp(distance: number): void {
    if (this.isLoopVertical()) {
      this.displayY = rmod(this.displayY + this.height * 256 - distance, this.height * 256);
      this.parallaxY -= distance;
    } else {
      const lastY = this.displayY;
      this.displayY = Math.max(this.displayY - distance, 0);
      this.parallaxY += this.displayY - lastY;
    }
  }

  public eventsXy(x: number, y: number): Game_Event[] {
    const result: Game_Event[] = [];
    for (const ev of Object.values(this.events)) {
      if (ev.isPos(x, y)) result.push(ev);
    }
    return result;
  }

  /**
   * Exact port of `023_Game_Map.rb:392-411` `passable?`.
   * Checks star (`0x10`) BEFORE pass/block bits so empty upper layers (`tileId == 0`,
   * where `passages[0] & 0x10 == 0x10`) cleanly fall through to lower layers.
   */
  public isPassable(x: number, y: number, flag = 0x01): boolean {
    if (!this.isValid(x, y)) return false;
    for (const ev of this.eventsXy(x, y)) {
      if (ev.tileId === 0 || ev.priorityType > 0 || ev.through) continue;
      const pass = this.passages?.get(ev.tileId) ?? 0;
      if ((pass & 0x10) === 0x10) continue; // [☆] star: does not affect passage
      if ((pass & flag) === 0x00) return true; // [○] passable
      if ((pass & flag) === flag) return false; // [×] impassable
    }
    if (!this.mapData) return true;
    for (const z of [2, 1, 0]) {
      const tileId = this.mapData.data.get(x, y, z);
      if (tileId === 0 && !this.passages) continue;
      const pass = this.passages?.get(tileId) ?? 0;
      if ((pass & 0x10) === 0x10) continue; // [☆] star (including empty tile 0!)
      if ((pass & flag) === 0x00) return true; // [○] passable
      if ((pass & flag) === flag) return false; // [×] impassable
    }
    return false;
  }

  public isBoatPassable(x: number, y: number): boolean {
    return this.isPassable(x, y, 0x02);
  }

  public isShipPassable(x: number, y: number): boolean {
    return this.isPassable(x, y, 0x04);
  }

  public isAirshipLandOk(x: number, y: number): boolean {
    return this.isPassable(x, y, 0x08);
  }

  public isBush(x: number, y: number): boolean {
    if (!this.isValid(x, y) || !this.mapData) return false;
    const pass = this.passages?.get(this.mapData.data.get(x, y, 1)) ?? 0;
    return (pass & 0x40) === 0x40;
  }

  public isCounter(x: number, y: number): boolean {
    if (!this.isValid(x, y) || !this.mapData) return false;
    const pass = this.passages?.get(this.mapData.data.get(x, y, 0)) ?? 0;
    return (pass & 0x80) === 0x80;
  }

  public update(): void {
    if (this.needRefresh) this.refresh();
    this.updateScroll();
    this.updateEvents();
    this.updateVehicles();
    this.updateParallax();
    this.screen.update();
  }

  private updateScroll(): void {
    if (this.scrollRest > 0) {
      const distance = 1 << this.scrollSpeed;
      switch (this.scrollDirection) {
        case 2: this.scrollDown(distance); break;
        case 4: this.scrollLeft(distance); break;
        case 6: this.scrollRight(distance); break;
        case 8: this.scrollUp(distance); break;
      }
      this.scrollRest -= distance;
    }
  }

  private updateEvents(): void {
    for (const ev of Object.values(this.events)) ev.update();
    for (const ce of Object.values(this.commonEvents)) ce.update();
  }

  private updateVehicles(): void {
    for (const v of this.vehicles) v.update();
  }

  private updateParallax(): void {
    if (this.parallaxLoopX) this.parallaxX += this.parallaxSx * 4;
    if (this.parallaxLoopY) this.parallaxY += this.parallaxSy * 4;
  }
}

/**
 * Exact port of `.work-scripts/028_Game_Player.rb`.
 */
export class Game_Player extends Game_Character {
  public static readonly CENTER_X = (544 / 2 - 16) * 8; // 2048
  public static readonly CENTER_Y = (416 / 2 - 16) * 8; // 1536

  public vehicleType = -1;
  public vehicleGettingOn = false;
  public vehicleGettingOff = false;
  public walkingBgm: RPGAudioFile | null = null;
  public transferring = false;
  public newMapId = 0;
  public newX = 0;
  public newY = 0;
  public newDirection = 0;
  public encounterCount = 0;

  constructor(rt: RuntimeContext) {
    super(rt);
  }

  public reserveTransfer(mapId: number, x: number, y: number, direction: number): void {
    this.transferring = true;
    this.newMapId = mapId;
    this.newX = x;
    this.newY = y;
    this.newDirection = direction;
  }

  public isTransfer(): boolean {
    return this.transferring;
  }

  public performTransfer(): void {
    if (!this.transferring) return;
    this.transferring = false;
    this.setDirection(this.newDirection);
    if (this.rt.map.mapId !== this.newMapId) {
      this.rt.map.setup(this.newMapId);
    }
    this.moveto(this.newX, this.newY);
  }

  public async performTransferAsync(): Promise<void> {
    if (!this.transferring) return;
    this.transferring = false;
    this.setDirection(this.newDirection);
    if (this.rt.map.mapId !== this.newMapId) {
      await this.rt.map.setupAsync(this.newMapId);
    }
    this.moveto(this.newX, this.newY);
  }

  public override mapPassable(x: number, y: number): boolean {
    switch (this.vehicleType) {
      case 0: return this.rt.map.isBoatPassable(x, y);
      case 1: return this.rt.map.isShipPassable(x, y);
      case 2: return true;
      default: return this.rt.map.isPassable(x, y);
    }
  }

  public dashingInput = false;

  public inVehicle(): boolean {
    return this.vehicleType >= 0;
  }

  public inAirship(): boolean {
    return this.vehicleType === 2;
  }

  /** Exact port of `028_Game_Player.rb:131-136` `dash?`. */
  public override isDash(): boolean {
    if (this.moveRouteForcing) return false;
    if (this.rt.map.disableDashing) return false;
    if (this.inVehicle()) return false;
    return this.dashingInput || Boolean(this.rt.isButtonPressed?.(11));
  }

  public center(x: number, y: number): void {
    const cx = (544 / 2 - 16) * 8; // 2048
    const cy = (416 / 2 - 16) * 8; // 1536
    let dx = x * 256 - cx;
    if (!this.rt.map.isLoopHorizontal()) {
      const maxX = (this.rt.map.width - 17) * 256;
      dx = Math.max(0, Math.min(dx, maxX));
    }
    let dy = y * 256 - cy;
    if (!this.rt.map.isLoopVertical()) {
      const maxY = (this.rt.map.height - 13) * 256;
      dy = Math.max(0, Math.min(dy, maxY));
    }
    this.rt.map.setDisplayPos(dx, dy);
  }

  public override moveto(x: number, y: number): void {
    super.moveto(x, y);
    this.center(x, y);
    this.makeEncounterCount();
    if (this.inVehicle()) {
      const v = this.rt.map.vehicles[this.vehicleType];
      v?.refresh();
    }
  }

  public override increaseSteps(): void {
    super.increaseSteps();
    if (this.moveRouteForcing) return;
    if (this.inVehicle()) return;
    this.rt.party.increaseSteps();
    this.rt.party.onPlayerWalk();
  }

  public makeEncounterCount(): void {
    if (this.rt.map.mapId !== 0) {
      const n = this.rt.map.encounterStep;
      this.encounterCount = this.rt.rng.rand(n) + this.rt.rng.rand(n) + 1;
    }
  }

  public inArea(area: RPGArea): boolean {
    if (!area) return false;
    if (this.rt.map.mapId !== area.map_id) return false;
    if (this.x < area.rect.x) return false;
    if (this.y < area.rect.y) return false;
    if (this.x >= area.rect.x + area.rect.width) return false;
    if (this.y >= area.rect.y + area.rect.height) return false;
    return true;
  }

  public inBush(): boolean {
    return this.rt.map.isBush(this.x, this.y);
  }

  /** Exact port of `028_Game_Player.rb:398-406` `update_encounter`. */
  public updateEncounter(): void {
    if (this.inVehicle()) return;
    if (this.inBush()) {
      this.encounterCount -= 2;
    } else {
      this.encounterCount -= 1;
    }
  }

  public makeEncounterTroopId(): number {
    const list = [...this.rt.map.encounterList];
    for (const area of Object.values(this.rt.db.areas)) {
      if (this.inArea(area)) list.push(...area.encounter_list);
    }
    if (list.length === 0) {
      this.makeEncounterCount();
      return 0;
    }
    return list[this.rt.rng.rand(list.length)]!;
  }

  public refresh(): void {
    const members = this.rt.party.members();
    if (members.length === 0) {
      this.characterName = '';
      this.characterIndex = 0;
    } else {
      this.characterName = members[0]!.characterName;
      this.characterIndex = members[0]!.characterIndex;
    }
  }

  public override checkEventTriggerTouch(x: number, y: number): void {
    if (this.rt.map.interpreter.isRunning()) return;
    for (const ev of this.rt.map.eventsXy(x, y)) {
      if (ev.trigger === 1 || ev.trigger === 2) {
        if (!ev.isJumping() && ev.priorityType === 1) {
          ev.start();
        }
      }
    }
  }

  public checkEventTriggerHere(triggers: number[]): boolean {
    if (this.rt.map.interpreter.isRunning()) return false;
    let result = false;
    for (const ev of this.rt.map.eventsXy(this.x, this.y)) {
      if (ev.trigger !== null && triggers.includes(ev.trigger) && ev.priorityType !== 1) {
        ev.start();
        if (ev.starting) result = true;
      }
    }
    return result;
  }

  public checkEventTriggerThere(triggers: number[]): boolean {
    if (this.rt.map.interpreter.isRunning()) return false;
    let result = false;
    const fx = this.rt.map.roundX(
      this.x + (this.direction === 6 ? 1 : this.direction === 4 ? -1 : 0),
    );
    const fy = this.rt.map.roundY(
      this.y + (this.direction === 2 ? 1 : this.direction === 8 ? -1 : 0),
    );
    for (const ev of this.rt.map.eventsXy(fx, fy)) {
      if (ev.trigger !== null && triggers.includes(ev.trigger) && ev.priorityType === 1) {
        ev.start();
        result = true;
      }
    }
    if (!result && this.rt.map.isCounter(fx, fy)) {
      const fx2 = this.rt.map.roundX(
        fx + (this.direction === 6 ? 1 : this.direction === 4 ? -1 : 0),
      );
      const fy2 = this.rt.map.roundY(
        fy + (this.direction === 2 ? 1 : this.direction === 8 ? -1 : 0),
      );
      for (const ev of this.rt.map.eventsXy(fx2, fy2)) {
        if (ev.trigger !== null && triggers.includes(ev.trigger) && ev.priorityType === 1) {
          ev.start();
          result = true;
        }
      }
    }
    return result;
  }

  public getOnOffVehicle(): boolean {
    if (!this.isMovable()) return false;
    return this.inVehicle() ? this.getOffVehicle() : this.getOnVehicle();
  }

  public canWalk(x: number, y: number): boolean {
    const lastVehicle = this.vehicleType;
    this.vehicleType = -1;
    const result = this.isPassable(x, y);
    this.vehicleType = lastVehicle;
    return result;
  }

  public airshipLandOk(x: number, y: number): boolean {
    if (!this.rt.map.isAirshipLandOk(x, y)) return false;
    if (this.rt.map.eventsXy(x, y).length > 0) return false;
    return true;
  }

  public forceMoveForward(): void {
    this.through = true;
    this.moveForward();
    this.through = false;
  }

  public getOnVehicle(): boolean {
    const fx = this.rt.map.xWithDirection(this.x, this.direction);
    const fy = this.rt.map.yWithDirection(this.y, this.direction);
    if (this.rt.map.airship.isPos(this.x, this.y)) {
      this.getOnAirship();
      return true;
    }
    if (this.rt.map.ship.isPos(fx, fy)) {
      this.getOnShip();
      return true;
    }
    if (this.rt.map.boat.isPos(fx, fy)) {
      this.getOnBoat();
      return true;
    }
    return false;
  }

  public getOnBoat(): void {
    this.vehicleGettingOn = true;
    this.vehicleType = 0;
    this.forceMoveForward();
    this.walkingBgm = this.rt.audio?.lastBgm?.() ?? null;
    this.rt.map.boat.getOn();
  }

  public getOnShip(): void {
    this.vehicleGettingOn = true;
    this.vehicleType = 1;
    this.forceMoveForward();
    this.walkingBgm = this.rt.audio?.lastBgm?.() ?? null;
    this.rt.map.ship.getOn();
  }

  public getOnAirship(): void {
    this.vehicleGettingOn = true;
    this.vehicleType = 2;
    this.through = true;
    this.walkingBgm = this.rt.audio?.lastBgm?.() ?? null;
    this.rt.map.airship.getOn();
  }

  public getOffVehicle(): boolean {
    if (this.inAirship()) {
      if (!this.airshipLandOk(this.x, this.y)) return false;
    } else {
      const fx = this.rt.map.xWithDirection(this.x, this.direction);
      const fy = this.rt.map.yWithDirection(this.y, this.direction);
      if (!this.canWalk(fx, fy)) return false;
    }
    this.rt.map.vehicles[this.vehicleType]?.getOff();
    if (this.inAirship()) {
      this.direction = 2;
    } else {
      this.forceMoveForward();
      this.transparent = false;
    }
    this.vehicleGettingOff = true;
    this.moveSpeed = 4;
    this.through = false;
    if (this.walkingBgm && this.walkingBgm.name) {
      this.rt.audio?.playBgm?.(this.walkingBgm);
    } else {
      this.rt.map.autoplay();
    }
    this.makeEncounterCount();
    return true;
  }

  /** Exact port of `028_Game_Player.rb:340-357` `update_scroll`. */
  public updateScroll(lastRealX: number, lastRealY: number): void {
    const ax1 = this.rt.map.adjustX(lastRealX);
    const ay1 = this.rt.map.adjustY(lastRealY);
    const ax2 = this.rt.map.adjustX(this.realX);
    const ay2 = this.rt.map.adjustY(this.realY);
    if (ay2 > ay1 && ay2 > Game_Player.CENTER_Y) {
      this.rt.map.scrollDown(ay2 - ay1);
    }
    if (ax2 < ax1 && ax2 < Game_Player.CENTER_X) {
      this.rt.map.scrollLeft(ax1 - ax2);
    }
    if (ax2 > ax1 && ax2 > Game_Player.CENTER_X) {
      this.rt.map.scrollRight(ax2 - ax1);
    }
    if (ay2 < ay1 && ay2 < Game_Player.CENTER_Y) {
      this.rt.map.scrollUp(ay1 - ay2);
    }
  }

  /** Exact port of `028_Game_Player.rb:361-380` `update_vehicle`. */
  public updateVehicle(): void {
    if (!this.inVehicle()) return;
    const vehicle = this.rt.map.vehicles[this.vehicleType];
    if (!vehicle) return;
    if (this.vehicleGettingOn) {
      if (!this.isMoving()) {
        this.direction = vehicle.direction;
        this.moveSpeed = vehicle.moveSpeed;
        this.vehicleGettingOn = false;
        this.transparent = true;
      }
    } else if (this.vehicleGettingOff) {
      if (!this.isMoving() && vehicle.altitude === 0) {
        this.vehicleGettingOff = false;
        this.vehicleType = -1;
        this.transparent = false;
      }
    } else {
      vehicle.syncWithPlayer();
    }
  }

  public override update(): void {
    const lastRealX = this.realX;
    const lastRealY = this.realY;
    super.update();
    this.updateScroll(lastRealX, lastRealY);
    this.updateVehicle();
  }

  public isMovable(): boolean {
    if (this.isMoving()) return false;
    if (this.moveRouteForcing) return false;
    if (this.vehicleGettingOn || this.vehicleGettingOff) return false;
    if (this.rt.message.visible) return false;
    if (this.inAirship() && this.rt.map.airship.altitude < Game_Vehicle.MAX_ALTITUDE) {
      return false;
    }
    return true;
  }
}
