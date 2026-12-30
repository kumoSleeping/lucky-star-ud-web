import { rdiv } from '../math/ruby18';
import { Color, Tone } from '../rvdata/types';

export interface PictureSnapshot {
  number: number;
  name: string;
  origin: number;
  x: number;
  y: number;
  zoomX: number;
  zoomY: number;
  opacity: number;
  blendType: number;
  duration: number;
  targetX: number;
  targetY: number;
  targetZoomX: number;
  targetZoomY: number;
  targetOpacity: number;
  tone: [number, number, number, number];
  toneTarget: [number, number, number, number];
  toneDuration: number;
  angle: number;
  rotateSpeed: number;
}

/**
 * Exact IEEE-754 float64 port of `.work-scripts/014_Game_Picture.rb`.
 */
export class Game_Picture {
  public number: number;
  public name = '';
  public origin = 0;
  public x = 0.0;
  public y = 0.0;
  public zoomX = 100.0;
  public zoomY = 100.0;
  public opacity = 255.0;
  public blendType = 1;
  private duration = 0;
  private targetX = 0.0;
  private targetY = 0.0;
  private targetZoomX = 100.0;
  private targetZoomY = 100.0;
  private targetOpacity = 255.0;
  public tone = new Tone(0, 0, 0, 0);
  private toneTarget = new Tone(0, 0, 0, 0);
  private toneDuration = 0;
  public angle = 0;
  private rotateSpeed = 0;

  constructor(number: number) {
    this.number = number;
  }

  public show(
    name: string,
    origin: number,
    x: number,
    y: number,
    zoomX: number,
    zoomY: number,
    opacity: number,
    blendType: number,
  ): void {
    this.name = name;
    this.origin = origin;
    this.x = Number(x);
    this.y = Number(y);
    this.zoomX = Number(zoomX);
    this.zoomY = Number(zoomY);
    this.opacity = Number(opacity);
    this.blendType = blendType;
    this.duration = 0;
    this.targetX = this.x;
    this.targetY = this.y;
    this.targetZoomX = this.zoomX;
    this.targetZoomY = this.zoomY;
    this.targetOpacity = this.opacity;
    this.tone = new Tone(0, 0, 0, 0);
    this.toneTarget = new Tone(0, 0, 0, 0);
    this.toneDuration = 0;
    this.angle = 0;
    this.rotateSpeed = 0;
  }

  public move(
    origin: number,
    x: number,
    y: number,
    zoomX: number,
    zoomY: number,
    opacity: number,
    blendType: number,
    duration: number,
  ): void {
    this.origin = origin;
    this.targetX = Number(x);
    this.targetY = Number(y);
    this.targetZoomX = Number(zoomX);
    this.targetZoomY = Number(zoomY);
    this.targetOpacity = Number(opacity);
    this.blendType = blendType;
    this.duration = Math.trunc(duration);
  }

  public rotate(speed: number): void {
    this.rotateSpeed = speed;
  }

  public startToneChange(tone: Tone, duration: number): void {
    this.toneTarget = tone.clone();
    this.toneDuration = Math.trunc(duration);
    if (this.toneDuration === 0) {
      this.tone = this.toneTarget.clone();
    }
  }

  public erase(): void {
    this.name = '';
  }

  public update(): void {
    if (this.duration >= 1) {
      const d = this.duration;
      this.x = (this.x * (d - 1) + this.targetX) / d;
      this.y = (this.y * (d - 1) + this.targetY) / d;
      this.zoomX = (this.zoomX * (d - 1) + this.targetZoomX) / d;
      this.zoomY = (this.zoomY * (d - 1) + this.targetZoomY) / d;
      this.opacity = (this.opacity * (d - 1) + this.targetOpacity) / d;
      this.duration -= 1;
    }
    if (this.toneDuration >= 1) {
      const d = this.toneDuration;
      this.tone.red = (this.tone.red * (d - 1) + this.toneTarget.red) / d;
      this.tone.green = (this.tone.green * (d - 1) + this.toneTarget.green) / d;
      this.tone.blue = (this.tone.blue * (d - 1) + this.toneTarget.blue) / d;
      this.tone.gray = (this.tone.gray * (d - 1) + this.toneTarget.gray) / d;
      this.toneDuration -= 1;
    }
    if (this.rotateSpeed !== 0) {
      this.angle += this.rotateSpeed / 2.0;
      while (this.angle < 0) {
        this.angle += 360;
      }
      this.angle %= 360;
    }
  }

  public toJSON(): PictureSnapshot {
    return {
      number: this.number,
      name: this.name,
      origin: this.origin,
      x: this.x,
      y: this.y,
      zoomX: this.zoomX,
      zoomY: this.zoomY,
      opacity: this.opacity,
      blendType: this.blendType,
      duration: this.duration,
      targetX: this.targetX,
      targetY: this.targetY,
      targetZoomX: this.targetZoomX,
      targetZoomY: this.targetZoomY,
      targetOpacity: this.targetOpacity,
      tone: [this.tone.red, this.tone.green, this.tone.blue, this.tone.gray],
      toneTarget: [
        this.toneTarget.red,
        this.toneTarget.green,
        this.toneTarget.blue,
        this.toneTarget.gray,
      ],
      toneDuration: this.toneDuration,
      angle: this.angle,
      rotateSpeed: this.rotateSpeed,
    };
  }

  public loadJSON(s: PictureSnapshot): void {
    this.number = s.number;
    this.name = s.name;
    this.origin = s.origin;
    this.x = s.x;
    this.y = s.y;
    this.zoomX = s.zoomX;
    this.zoomY = s.zoomY;
    this.opacity = s.opacity;
    this.blendType = s.blendType;
    this.duration = s.duration;
    this.targetX = s.targetX;
    this.targetY = s.targetY;
    this.targetZoomX = s.targetZoomX;
    this.targetZoomY = s.targetZoomY;
    this.targetOpacity = s.targetOpacity;
    this.tone = new Tone(s.tone[0], s.tone[1], s.tone[2], s.tone[3]);
    this.toneTarget = new Tone(
      s.toneTarget[0],
      s.toneTarget[1],
      s.toneTarget[2],
      s.toneTarget[3],
    );
    this.toneDuration = s.toneDuration;
    this.angle = s.angle;
    this.rotateSpeed = s.rotateSpeed;
  }
}

export interface ScreenSnapshot {
  brightness: number;
  fadeoutDuration: number;
  fadeinDuration: number;
  tone: [number, number, number, number];
  toneTarget: [number, number, number, number];
  toneDuration: number;
  flashColor: [number, number, number, number];
  flashDuration: number;
  shakePower: number;
  shakeSpeed: number;
  shakeDuration: number;
  shakeDirection: number;
  shake: number;
  pictures: PictureSnapshot[];
  weatherType: number;
  weatherMax: number;
  weatherTypeTarget: number;
  weatherMaxTarget: number;
  weatherDuration: number;
}

/**
 * Exact port of `.work-scripts/013_Game_Screen.rb`.
 * Note: `@brightness` uses Ruby integer division (`rdiv`), while `@tone`,
 * `@flash_color.alpha`, `@shake`, and `@weather_max` use IEEE-754 float64!
 */
export class Game_Screen {
  public brightness = 255;
  private fadeoutDuration = 0;
  private fadeinDuration = 0;
  public tone = new Tone(0, 0, 0, 0);
  private toneTarget = new Tone(0, 0, 0, 0);
  private toneDuration = 0;
  public flashColor = new Color(0, 0, 0, 0);
  private flashDuration = 0;
  private shakePower = 0;
  private shakeSpeed = 0;
  private shakeDuration = 0;
  private shakeDirection = 1;
  public shake = 0;
  public pictures: Game_Picture[] = [];
  public weatherType = 0;
  public weatherMax = 0.0;
  private weatherTypeTarget = 0;
  private weatherMaxTarget = 0.0;
  private weatherDuration = 0;

  constructor() {
    this.clear();
  }

  public clear(): void {
    this.brightness = 255;
    this.fadeoutDuration = 0;
    this.fadeinDuration = 0;
    this.tone = new Tone(0, 0, 0, 0);
    this.toneTarget = new Tone(0, 0, 0, 0);
    this.toneDuration = 0;
    this.flashColor = new Color(0, 0, 0, 0);
    this.flashDuration = 0;
    this.shakePower = 0;
    this.shakeSpeed = 0;
    this.shakeDuration = 0;
    this.shakeDirection = 1;
    this.shake = 0;
    this.pictures = [];
    for (let i = 0; i <= 20; i++) {
      this.pictures.push(new Game_Picture(i));
    }
    this.weatherType = 0;
    this.weatherMax = 0.0;
    this.weatherTypeTarget = 0;
    this.weatherMaxTarget = 0.0;
    this.weatherDuration = 0;
  }

  public startFadeout(duration: number): void {
    this.fadeoutDuration = Math.trunc(duration);
    this.fadeinDuration = 0;
  }

  public startFadein(duration: number): void {
    this.fadeinDuration = Math.trunc(duration);
    this.fadeoutDuration = 0;
  }

  public startToneChange(tone: Tone, duration: number): void {
    this.toneTarget = tone.clone();
    this.toneDuration = Math.trunc(duration);
    if (this.toneDuration === 0) {
      this.tone = this.toneTarget.clone();
    }
  }

  public startFlash(color: Color, duration: number): void {
    this.flashColor = color.clone();
    this.flashDuration = Math.trunc(duration);
  }

  public startShake(power: number, speed: number, duration: number): void {
    this.shakePower = power;
    this.shakeSpeed = speed;
    this.shakeDuration = Math.trunc(duration);
  }

  public weather(type: number, power: number, duration: number): void {
    this.weatherTypeTarget = type;
    if (this.weatherTypeTarget !== 0) {
      this.weatherType = this.weatherTypeTarget;
    }
    if (this.weatherTypeTarget === 0) {
      this.weatherMaxTarget = 0.0;
    } else {
      this.weatherMaxTarget = (power + 1) * 4.0;
    }
    this.weatherDuration = Math.trunc(duration);
    if (this.weatherDuration === 0) {
      this.weatherType = this.weatherTypeTarget;
      this.weatherMax = this.weatherMaxTarget;
    }
  }

  public update(): void {
    this.updateFadeout();
    this.updateFadein();
    this.updateTone();
    this.updateFlash();
    this.updateShake();
    this.updateWeather();
    this.updatePictures();
  }

  private updateFadeout(): void {
    if (this.fadeoutDuration >= 1) {
      const d = this.fadeoutDuration;
      this.brightness = rdiv(this.brightness * (d - 1), d);
      this.fadeoutDuration -= 1;
    }
  }

  private updateFadein(): void {
    if (this.fadeinDuration >= 1) {
      const d = this.fadeinDuration;
      this.brightness = rdiv(this.brightness * (d - 1) + 255, d);
      this.fadeinDuration -= 1;
    }
  }

  private updateTone(): void {
    if (this.toneDuration >= 1) {
      const d = this.toneDuration;
      this.tone.red = (this.tone.red * (d - 1) + this.toneTarget.red) / d;
      this.tone.green = (this.tone.green * (d - 1) + this.toneTarget.green) / d;
      this.tone.blue = (this.tone.blue * (d - 1) + this.toneTarget.blue) / d;
      this.tone.gray = (this.tone.gray * (d - 1) + this.toneTarget.gray) / d;
      this.toneDuration -= 1;
    }
  }

  private updateFlash(): void {
    if (this.flashDuration >= 1) {
      const d = this.flashDuration;
      this.flashColor.alpha = (this.flashColor.alpha * (d - 1)) / d;
      this.flashDuration -= 1;
    }
  }

  private updateShake(): void {
    if (this.shakeDuration >= 1 || this.shake !== 0) {
      const delta = (this.shakePower * this.shakeSpeed * this.shakeDirection) / 10.0;
      if (this.shakeDuration <= 1 && this.shake * (this.shake + delta) < 0) {
        this.shake = 0;
      } else {
        this.shake += delta;
      }
      if (this.shake > this.shakePower * 2) {
        this.shakeDirection = -1;
      }
      if (this.shake < -this.shakePower * 2) {
        this.shakeDirection = 1;
      }
      if (this.shakeDuration >= 1) {
        this.shakeDuration -= 1;
      }
    }
  }

  private updateWeather(): void {
    if (this.weatherDuration >= 1) {
      const d = this.weatherDuration;
      this.weatherMax = (this.weatherMax * (d - 1) + this.weatherMaxTarget) / d;
      this.weatherDuration -= 1;
      if (this.weatherDuration === 0) {
        this.weatherType = this.weatherTypeTarget;
      }
    }
  }

  private updatePictures(): void {
    for (const picture of this.pictures) {
      picture.update();
    }
  }

  public toJSON(): ScreenSnapshot {
    return {
      brightness: this.brightness,
      fadeoutDuration: this.fadeoutDuration,
      fadeinDuration: this.fadeinDuration,
      tone: [this.tone.red, this.tone.green, this.tone.blue, this.tone.gray],
      toneTarget: [
        this.toneTarget.red,
        this.toneTarget.green,
        this.toneTarget.blue,
        this.toneTarget.gray,
      ],
      toneDuration: this.toneDuration,
      flashColor: [
        this.flashColor.red,
        this.flashColor.green,
        this.flashColor.blue,
        this.flashColor.alpha,
      ],
      flashDuration: this.flashDuration,
      shakePower: this.shakePower,
      shakeSpeed: this.shakeSpeed,
      shakeDuration: this.shakeDuration,
      shakeDirection: this.shakeDirection,
      shake: this.shake,
      pictures: this.pictures.map((p) => p.toJSON()),
      weatherType: this.weatherType,
      weatherMax: this.weatherMax,
      weatherTypeTarget: this.weatherTypeTarget,
      weatherMaxTarget: this.weatherMaxTarget,
      weatherDuration: this.weatherDuration,
    };
  }

  public loadJSON(s: ScreenSnapshot): void {
    this.brightness = s.brightness;
    this.fadeoutDuration = s.fadeoutDuration;
    this.fadeinDuration = s.fadeinDuration;
    this.tone = new Tone(s.tone[0], s.tone[1], s.tone[2], s.tone[3]);
    this.toneTarget = new Tone(
      s.toneTarget[0],
      s.toneTarget[1],
      s.toneTarget[2],
      s.toneTarget[3],
    );
    this.toneDuration = s.toneDuration;
    this.flashColor = new Color(
      s.flashColor[0],
      s.flashColor[1],
      s.flashColor[2],
      s.flashColor[3],
    );
    this.flashDuration = s.flashDuration;
    this.shakePower = s.shakePower;
    this.shakeSpeed = s.shakeSpeed;
    this.shakeDuration = s.shakeDuration;
    this.shakeDirection = s.shakeDirection;
    this.shake = s.shake;
    this.pictures = s.pictures.map((ps) => {
      const p = new Game_Picture(ps.number);
      p.loadJSON(ps);
      return p;
    });
    this.weatherType = s.weatherType;
    this.weatherMax = s.weatherMax;
    this.weatherTypeTarget = s.weatherTypeTarget;
    this.weatherMaxTarget = s.weatherMaxTarget;
    this.weatherDuration = s.weatherDuration;
  }
}
