import { Color, Rect, Table, Tone } from './types';

/**
 * Pure TypeScript Ruby Marshal v4.8 (`0x04, 0x08`) decoder and encoder.
 * Runs identically in Browser and Node without any `Buffer` dependency.
 */

const MARSHAL_MAJOR = 4;
const MARSHAL_MINOR = 8;

const utf8Decoder = new TextDecoder('utf-8');
const utf8Encoder = new TextEncoder();

export interface MarshalLoadOptions {
  /**
   * When true, raw Ruby string (`'"'`) tokens are returned as `Uint8Array`
   * slices instead of UTF-8 decoded JS strings. Essential for `Scripts.rvdata`,
   * whose script bodies are raw zlib-compressed byte streams.
   */
  rawStrings?: boolean;
}

export interface MarshalObject {
  __class?: string;
  [key: string]: unknown;
}

export interface MarshalRawUserDefined {
  __class: string;
  __raw: Uint8Array;
}

export interface MarshalRegexp {
  __class: 'Regexp';
  source: string | Uint8Array;
  options: number;
}

function defineNonEnumerableClass(target: object, className: string): void {
  Object.defineProperty(target, '__class', {
    value: className,
    enumerable: false,
    writable: true,
    configurable: true,
  });
}

function isRawUserDefined(value: object): value is MarshalRawUserDefined {
  return (
    '__raw' in value &&
    (value as MarshalRawUserDefined).__raw instanceof Uint8Array &&
    typeof (value as MarshalRawUserDefined).__class === 'string'
  );
}

class MarshalReader {
  private readonly bytes: Uint8Array;
  private readonly view: DataView;
  private readonly symbols: string[] = [];
  private readonly objects: unknown[] = [];
  private readonly rawStrings: boolean;
  private pos = 0;

  constructor(bytes: Uint8Array, options?: MarshalLoadOptions) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.rawStrings = options?.rawStrings === true;
  }

  public load(): unknown {
    if (this.bytes.byteLength < 2) {
      throw new Error('Ruby Marshal stream too short (missing header)');
    }
    const major = this.readUint8();
    const minor = this.readUint8();
    if (major !== MARSHAL_MAJOR || minor !== MARSHAL_MINOR) {
      throw new Error(
        `Unsupported Ruby Marshal version ${major}.${minor} (expected ${MARSHAL_MAJOR}.${MARSHAL_MINOR})`,
      );
    }
    return this.readValue();
  }

  private ensureAvailable(count: number): void {
    if (count < 0 || this.pos + count > this.bytes.byteLength) {
      throw new Error(
        `Unexpected end of Ruby Marshal stream at offset ${this.pos} (needed ${count} bytes, have ${this.bytes.byteLength - this.pos})`,
      );
    }
  }

  private readUint8(): number {
    this.ensureAvailable(1);
    return this.bytes[this.pos++]!;
  }

  private readInt8(): number {
    this.ensureAvailable(1);
    const val = this.view.getInt8(this.pos);
    this.pos += 1;
    return val;
  }

  private readBytes(length: number): Uint8Array {
    this.ensureAvailable(length);
    const slice = this.bytes.subarray(this.pos, this.pos + length);
    this.pos += length;
    return slice;
  }

  private readFixnum(): number {
    const c = this.readInt8();
    if (c === 0) return 0;
    if (c > 0) {
      if (c >= 5) return c - 5;
      if (c > 4) {
        throw new Error(`Invalid positive Fixnum length ${c} at offset ${this.pos - 1}`);
      }
      let result = 0;
      for (let i = 0; i < c; i++) {
        result += this.readUint8() * 2 ** (i * 8);
      }
      return result;
    } else {
      if (c <= -5) return c + 5;
      const len = -c;
      if (len > 4) {
        throw new Error(`Invalid negative Fixnum length ${c} at offset ${this.pos - 1}`);
      }
      let result = -1;
      for (let i = 0; i < len; i++) {
        const shift = i * 8;
        result &= ~(0xff << shift);
        result |= this.readUint8() << shift;
      }
      return result;
    }
  }

  private readSymbol(): string {
    const tag = this.readUint8();
    if (tag === 0x3a /* ':' */) {
      const len = this.readFixnum();
      const raw = this.readBytes(len);
      const sym = utf8Decoder.decode(raw);
      this.symbols.push(sym);
      return sym;
    }
    if (tag === 0x3b /* ';' */) {
      const index = this.readFixnum();
      if (index < 0 || index >= this.symbols.length) {
        throw new Error(`Invalid symbol symlink index ${index} (table size ${this.symbols.length})`);
      }
      return this.symbols[index]!;
    }
    throw new Error(
      `Expected symbol (':' or ';') at offset ${this.pos - 1}, got 0x${tag.toString(16)}`,
    );
  }

  private registerObject<T>(obj: T): T {
    this.objects.push(obj);
    return obj;
  }

  private reserveObjectSlot(): number {
    const index = this.objects.length;
    this.objects.push(undefined);
    return index;
  }

  private readValue(): unknown {
    const tag = this.readUint8();
    switch (tag) {
      case 0x30 /* '0' nil */:
        return null;

      case 0x54 /* 'T' true */:
        return true;

      case 0x46 /* 'F' false */:
        return false;

      case 0x69 /* 'i' Fixnum */:
        return this.readFixnum();

      case 0x3a /* ':' Symbol */: {
        const len = this.readFixnum();
        const raw = this.readBytes(len);
        const sym = utf8Decoder.decode(raw);
        this.symbols.push(sym);
        return sym;
      }

      case 0x3b /* ';' Symbol symlink */: {
        const index = this.readFixnum();
        if (index < 0 || index >= this.symbols.length) {
          throw new Error(`Invalid symbol symlink index ${index} (table size ${this.symbols.length})`);
        }
        return this.symbols[index]!;
      }

      case 0x40 /* '@' Object link */: {
        const index = this.readFixnum();
        if (index < 0 || index >= this.objects.length) {
          throw new Error(`Invalid object link index ${index} (table size ${this.objects.length})`);
        }
        return this.objects[index];
      }

      case 0x22 /* '"' Raw byte string */: {
        const len = this.readFixnum();
        const raw = this.readBytes(len);
        const val = this.rawStrings ? raw.slice() : utf8Decoder.decode(raw);
        return this.registerObject(val);
      }

      case 0x49 /* 'I' Instance-variable wrapper */: {
        // NOTE: TYPE_IVAR does NOT allocate its own slot in Ruby's object table;
        // the wrapped inner value registers its slot directly.
        const val = this.readValue();
        const ivarCount = this.readFixnum();
        for (let i = 0; i < ivarCount; i++) {
          const ivarName = this.readSymbol();
          const ivarVal = this.readValue();
          if (ivarName === 'E' || ivarName === 'encoding') {
            continue;
          }
          if (
            val !== null &&
            typeof val === 'object' &&
            !(val instanceof Uint8Array) &&
            !(val instanceof Table) &&
            !(val instanceof Color) &&
            !(val instanceof Tone) &&
            !(val instanceof Rect)
          ) {
            const prop = ivarName.startsWith('@') ? ivarName.slice(1) : ivarName;
            (val as Record<string, unknown>)[prop] = ivarVal;
          }
        }
        return val;
      }

      case 0x66 /* 'f' Float */: {
        const len = this.readFixnum();
        const raw = this.readBytes(len);
        // Ruby 1.8 appends '\0' followed by raw mantissa bytes; truncate at first NUL.
        let end = raw.length;
        for (let i = 0; i < raw.length; i++) {
          if (raw[i] === 0) {
            end = i;
            break;
          }
        }
        const str = utf8Decoder.decode(raw.subarray(0, end)).trim();
        let num: number;
        if (str === 'inf') {
          num = Infinity;
        } else if (str === '-inf') {
          num = -Infinity;
        } else if (str === 'nan') {
          num = NaN;
        } else {
          num = Number(str);
        }
        return this.registerObject(num);
      }

      case 0x6c /* 'l' Bignum */: {
        const signByte = this.readUint8();
        const wordCount = this.readFixnum();
        const byteCount = wordCount * 2;
        const raw = this.readBytes(byteCount);
        let mag = 0n;
        for (let i = raw.length - 1; i >= 0; i--) {
          mag = (mag << 8n) | BigInt(raw[i]!);
        }
        const val = signByte === 0x2d /* '-' */ ? -mag : mag;
        return this.registerObject(val);
      }

      case 0x5b /* '[' Array */: {
        const arr: unknown[] = [];
        // Register container BEFORE reading elements for self/cyclic/shared links.
        this.registerObject(arr);
        const len = this.readFixnum();
        for (let i = 0; i < len; i++) {
          arr.push(this.readValue());
        }
        return arr;
      }

      case 0x7b /* '{' Hash */:
      case 0x7d /* '}' Hash with default value */: {
        const obj: Record<string | number, unknown> = {};
        // Register container BEFORE reading entries for self/cyclic/shared links.
        this.registerObject(obj);
        const len = this.readFixnum();
        for (let i = 0; i < len; i++) {
          const key = this.readValue();
          const val = this.readValue();
          if (typeof key === 'number' || typeof key === 'string') {
            obj[key] = val;
          } else {
            obj[String(key)] = val;
          }
        }
        if (tag === 0x7d /* '}' */) {
          // Read default value to keep stream and object table aligned.
          const defaultVal = this.readValue();
          Object.defineProperty(obj, '__default', {
            value: defaultVal,
            enumerable: false,
            writable: true,
            configurable: true,
          });
        }
        return obj;
      }

      case 0x6f /* 'o' Ruby Object */: {
        const className = this.readSymbol();
        const obj: MarshalObject = {};
        defineNonEnumerableClass(obj, className);
        // Register object BEFORE reading ivars for self/cyclic/shared links.
        this.registerObject(obj);
        const len = this.readFixnum();
        for (let i = 0; i < len; i++) {
          const ivarName = this.readSymbol();
          const ivarVal = this.readValue();
          const prop = ivarName.startsWith('@') ? ivarName.slice(1) : ivarName;
          obj[prop] = ivarVal;
        }
        return obj;
      }

      case 0x75 /* 'u' User-defined (_load/_dump) */: {
        const className = this.readSymbol();
        const len = this.readFixnum();
        const data = this.readBytes(len);
        const val = decodeUserDefined(className, data);
        return this.registerObject(val);
      }

      case 0x55 /* 'U' User Marshal (marshal_dump/marshal_load) */: {
        const className = this.readSymbol();
        const slot = this.reserveObjectSlot();
        const payload = this.readValue();
        const obj: MarshalObject = { data: payload };
        defineNonEnumerableClass(obj, className);
        this.objects[slot] = obj;
        return obj;
      }

      case 0x43 /* 'C' User class (subclass of Array/Hash/String/Regexp) */: {
        const className = this.readSymbol();
        const val = this.readValue();
        if (val !== null && typeof val === 'object' && !(val instanceof Uint8Array)) {
          defineNonEnumerableClass(val, className);
        }
        return val;
      }

      case 0x2f /* '/' Regexp */: {
        const len = this.readFixnum();
        const raw = this.readBytes(len);
        const options = this.readUint8();
        const regexp: MarshalRegexp = {
          __class: 'Regexp',
          source: this.rawStrings ? raw.slice() : utf8Decoder.decode(raw),
          options,
        };
        return this.registerObject(regexp);
      }

      case 0x53 /* 'S' Struct */: {
        const className = this.readSymbol();
        const obj: MarshalObject = {};
        defineNonEnumerableClass(obj, className);
        this.registerObject(obj);
        const len = this.readFixnum();
        for (let i = 0; i < len; i++) {
          const member = this.readSymbol();
          obj[member] = this.readValue();
        }
        return obj;
      }

      case 0x65 /* 'e' Extended module */: {
        this.readSymbol();
        return this.readValue();
      }

      case 0x63 /* 'c' Class */:
      case 0x6d /* 'm' Module */:
      case 0x4d /* 'M' ModuleOld */: {
        const len = this.readFixnum();
        const raw = this.readBytes(len);
        return this.registerObject(utf8Decoder.decode(raw));
      }

      default:
        throw new Error(
          `Unsupported Ruby Marshal tag 0x${tag.toString(16)} ('${String.fromCharCode(tag)}') at offset ${this.pos - 1}`,
        );
    }
  }
}

function decodeUserDefined(className: string, data: Uint8Array): unknown {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  switch (className) {
    case 'Table': {
      if (data.byteLength < 20) {
        throw new Error(`Invalid Table payload length ${data.byteLength} (expected >= 20)`);
      }
      const dims = view.getInt32(0, true);
      const xsize = view.getInt32(4, true);
      const ysize = view.getInt32(8, true);
      const zsize = view.getInt32(12, true);
      const total = view.getInt32(16, true);
      const expectedBytes = 20 + total * 2;
      if (data.byteLength < expectedBytes) {
        throw new Error(
          `Truncated Table payload: got ${data.byteLength} bytes, expected ${expectedBytes}`,
        );
      }
      if (total !== xsize * ysize * zsize) {
        throw new Error(
          `Inconsistent Table size: total=${total}, ${xsize}*${ysize}*${zsize}=${xsize * ysize * zsize}`,
        );
      }
      const table = new Table(
        xsize,
        dims >= 2 ? ysize : undefined,
        dims === 3 ? zsize : undefined,
      );
      for (let i = 0; i < total; i++) {
        table.data[i] = view.getInt16(20 + i * 2, true);
      }
      return table;
    }

    case 'Color': {
      if (data.byteLength !== 32) {
        throw new Error(`Invalid Color payload length ${data.byteLength} (expected 32)`);
      }
      const r = view.getFloat64(0, true);
      const g = view.getFloat64(8, true);
      const b = view.getFloat64(16, true);
      const a = view.getFloat64(24, true);
      return new Color(r, g, b, a);
    }

    case 'Tone': {
      if (data.byteLength !== 32) {
        throw new Error(`Invalid Tone payload length ${data.byteLength} (expected 32)`);
      }
      const r = view.getFloat64(0, true);
      const g = view.getFloat64(8, true);
      const b = view.getFloat64(16, true);
      const gray = view.getFloat64(24, true);
      return new Tone(r, g, b, gray);
    }

    case 'Rect': {
      if (data.byteLength !== 16) {
        throw new Error(`Invalid Rect payload length ${data.byteLength} (expected 16)`);
      }
      const x = view.getInt32(0, true);
      const y = view.getInt32(4, true);
      const width = view.getInt32(8, true);
      const height = view.getInt32(12, true);
      return new Rect(x, y, width, height);
    }

    default:
      return {
        __class: className,
        __raw: data.slice(),
      } satisfies MarshalRawUserDefined;
  }
}

class MarshalWriter {
  private buffer = new Uint8Array(256);
  private view = new DataView(this.buffer.buffer);
  private pos = 0;
  private readonly symbols = new Map<string, number>();
  private readonly objects = new Map<object, number>();
  private nextObjectId = 0;

  public dump(value: unknown): Uint8Array {
    this.writeUint8(MARSHAL_MAJOR);
    this.writeUint8(MARSHAL_MINOR);
    this.writeValue(value);
    return this.buffer.slice(0, this.pos);
  }

  private ensureCapacity(extra: number): void {
    const needed = this.pos + extra;
    if (needed <= this.buffer.byteLength) return;
    let nextLen = this.buffer.byteLength * 2;
    while (nextLen < needed) {
      nextLen *= 2;
    }
    const next = new Uint8Array(nextLen);
    next.set(this.buffer.subarray(0, this.pos));
    this.buffer = next;
    this.view = new DataView(this.buffer.buffer);
  }

  private writeUint8(val: number): void {
    this.ensureCapacity(1);
    this.buffer[this.pos++] = val & 0xff;
  }

  private writeInt8(val: number): void {
    this.ensureCapacity(1);
    this.view.setInt8(this.pos, val);
    this.pos += 1;
  }

  private writeBytes(bytes: Uint8Array): void {
    this.ensureCapacity(bytes.byteLength);
    this.buffer.set(bytes, this.pos);
    this.pos += bytes.byteLength;
  }

  private writeFixnum(n: number): void {
    if (n === 0) {
      this.writeInt8(0);
      return;
    }
    if (n > 0 && n < 123) {
      this.writeInt8(n + 5);
      return;
    }
    if (n < 0 && n > -124) {
      this.writeInt8(n - 5);
      return;
    }
    if (n > 0) {
      if (n <= 0xff) {
        this.writeInt8(1);
        this.writeUint8(n);
      } else if (n <= 0xffff) {
        this.writeInt8(2);
        this.writeUint8(n & 0xff);
        this.writeUint8((n >>> 8) & 0xff);
      } else if (n <= 0xffffff) {
        this.writeInt8(3);
        this.writeUint8(n & 0xff);
        this.writeUint8((n >>> 8) & 0xff);
        this.writeUint8((n >>> 16) & 0xff);
      } else {
        this.writeInt8(4);
        this.writeUint8(n & 0xff);
        this.writeUint8((n >>> 8) & 0xff);
        this.writeUint8((n >>> 16) & 0xff);
        this.writeUint8((n >>> 24) & 0xff);
      }
    } else {
      if (n >= -0x100) {
        this.writeInt8(-1);
        this.writeUint8(n & 0xff);
      } else if (n >= -0x10000) {
        this.writeInt8(-2);
        this.writeUint8(n & 0xff);
        this.writeUint8((n >>> 8) & 0xff);
      } else if (n >= -0x1000000) {
        this.writeInt8(-3);
        this.writeUint8(n & 0xff);
        this.writeUint8((n >>> 8) & 0xff);
        this.writeUint8((n >>> 16) & 0xff);
      } else {
        this.writeInt8(-4);
        this.writeUint8(n & 0xff);
        this.writeUint8((n >>> 8) & 0xff);
        this.writeUint8((n >>> 16) & 0xff);
        this.writeUint8((n >>> 24) & 0xff);
      }
    }
  }

  private writeSymbol(name: string): void {
    const existing = this.symbols.get(name);
    if (existing !== undefined) {
      this.writeUint8(0x3b /* ';' */);
      this.writeFixnum(existing);
      return;
    }
    this.symbols.set(name, this.symbols.size);
    const encoded = utf8Encoder.encode(name);
    this.writeUint8(0x3a /* ':' */);
    this.writeFixnum(encoded.byteLength);
    this.writeBytes(encoded);
  }

  private tryWriteObjectLink(obj: object): boolean {
    const existing = this.objects.get(obj);
    if (existing !== undefined) {
      this.writeUint8(0x40 /* '@' */);
      this.writeFixnum(existing);
      return true;
    }
    this.objects.set(obj, this.nextObjectId++);
    return false;
  }

  private writeValue(value: unknown): void {
    if (value === null || value === undefined) {
      this.writeUint8(0x30 /* '0' */);
      return;
    }

    if (value === true) {
      this.writeUint8(0x54 /* 'T' */);
      return;
    }

    if (value === false) {
      this.writeUint8(0x46 /* 'F' */);
      return;
    }

    if (typeof value === 'number') {
      if (
        Number.isInteger(value) &&
        !Object.is(value, -0) &&
        value >= -0x40000000 &&
        value <= 0x3fffffff
      ) {
        this.writeUint8(0x69 /* 'i' */);
        this.writeFixnum(value);
        return;
      }
      if (Number.isInteger(value) && !Object.is(value, -0) && Number.isFinite(value)) {
        // Large integers outside Ruby 1.8 Fixnum range serialize as Bignum.
        this.writeBignum(BigInt(value));
        return;
      }
      this.nextObjectId++;
      this.writeUint8(0x66 /* 'f' */);
      let str: string;
      if (Number.isNaN(value)) {
        str = 'nan';
      } else if (value === Infinity) {
        str = 'inf';
      } else if (value === -Infinity) {
        str = '-inf';
      } else if (Object.is(value, -0)) {
        str = '-0';
      } else {
        str = value.toString();
      }
      const encoded = utf8Encoder.encode(str);
      this.writeFixnum(encoded.byteLength);
      this.writeBytes(encoded);
      return;
    }

    if (typeof value === 'bigint') {
      this.writeBignum(value);
      return;
    }

    if (typeof value === 'string') {
      this.nextObjectId++;
      const encoded = utf8Encoder.encode(value);
      this.writeUint8(0x22 /* '"' */);
      this.writeFixnum(encoded.byteLength);
      this.writeBytes(encoded);
      return;
    }

    if (value instanceof Uint8Array) {
      if (this.tryWriteObjectLink(value)) return;
      this.writeUint8(0x22 /* '"' */);
      this.writeFixnum(value.byteLength);
      this.writeBytes(value);
      return;
    }

    if (value instanceof Table) {
      if (this.tryWriteObjectLink(value)) return;
      const total = value.xsize * value.ysize * value.zsize;
      const payloadLen = 20 + total * 2;
      this.writeUint8(0x75 /* 'u' */);
      this.writeSymbol('Table');
      this.writeFixnum(payloadLen);
      this.ensureCapacity(payloadLen);
      this.view.setInt32(this.pos, value.dims, true);
      this.view.setInt32(this.pos + 4, value.xsize, true);
      this.view.setInt32(this.pos + 8, value.ysize, true);
      this.view.setInt32(this.pos + 12, value.zsize, true);
      this.view.setInt32(this.pos + 16, total, true);
      this.pos += 20;
      for (let i = 0; i < total; i++) {
        this.view.setInt16(this.pos, value.data[i] ?? 0, true);
        this.pos += 2;
      }
      return;
    }

    if (value instanceof Color) {
      if (this.tryWriteObjectLink(value)) return;
      this.writeUint8(0x75 /* 'u' */);
      this.writeSymbol('Color');
      this.writeFixnum(32);
      this.ensureCapacity(32);
      this.view.setFloat64(this.pos, value.red, true);
      this.view.setFloat64(this.pos + 8, value.green, true);
      this.view.setFloat64(this.pos + 16, value.blue, true);
      this.view.setFloat64(this.pos + 24, value.alpha, true);
      this.pos += 32;
      return;
    }

    if (value instanceof Tone) {
      if (this.tryWriteObjectLink(value)) return;
      this.writeUint8(0x75 /* 'u' */);
      this.writeSymbol('Tone');
      this.writeFixnum(32);
      this.ensureCapacity(32);
      this.view.setFloat64(this.pos, value.red, true);
      this.view.setFloat64(this.pos + 8, value.green, true);
      this.view.setFloat64(this.pos + 16, value.blue, true);
      this.view.setFloat64(this.pos + 24, value.gray, true);
      this.pos += 32;
      return;
    }

    if (value instanceof Rect) {
      if (this.tryWriteObjectLink(value)) return;
      this.writeUint8(0x75 /* 'u' */);
      this.writeSymbol('Rect');
      this.writeFixnum(16);
      this.ensureCapacity(16);
      this.view.setInt32(this.pos, value.x, true);
      this.view.setInt32(this.pos + 4, value.y, true);
      this.view.setInt32(this.pos + 8, value.width, true);
      this.view.setInt32(this.pos + 12, value.height, true);
      this.pos += 16;
      return;
    }

    if (Array.isArray(value)) {
      if (this.tryWriteObjectLink(value)) return;
      this.writeUint8(0x5b /* '[' */);
      this.writeFixnum(value.length);
      for (let i = 0; i < value.length; i++) {
        this.writeValue(value[i]);
      }
      return;
    }

    if (value instanceof Map) {
      if (this.tryWriteObjectLink(value)) return;
      this.writeUint8(0x7b /* '{' */);
      this.writeFixnum(value.size);
      for (const [k, v] of value.entries()) {
        this.writeValue(k);
        this.writeValue(v);
      }
      return;
    }

    if (typeof value === 'object') {
      if (isRawUserDefined(value)) {
        if (this.tryWriteObjectLink(value)) return;
        this.writeUint8(0x75 /* 'u' */);
        this.writeSymbol(value.__class);
        this.writeFixnum(value.__raw.byteLength);
        this.writeBytes(value.__raw);
        return;
      }

      const obj = value as Record<string, unknown>;
      if (this.tryWriteObjectLink(obj)) return;

      const className = typeof obj.__class === 'string' ? obj.__class : undefined;
      if (className !== undefined) {
        this.writeUint8(0x6f /* 'o' */);
        this.writeSymbol(className);
        const keys = Object.keys(obj).filter((k) => k !== '__class');
        this.writeFixnum(keys.length);
        for (const key of keys) {
          this.writeSymbol(key.startsWith('@') ? key : `@${key}`);
          this.writeValue(obj[key]);
        }
        return;
      }

      const hasDefault = '__default' in obj && !Object.prototype.propertyIsEnumerable.call(obj, '__default');
      const keys = Object.keys(obj);
      this.writeUint8(hasDefault ? 0x7d /* '}' */ : 0x7b /* '{' */);
      this.writeFixnum(keys.length);
      for (const key of keys) {
        if (/^(0|[1-9]\d*)$/.test(key)) {
          const numKey = Number(key);
          if (numKey <= 0x3fffffff) {
            this.writeValue(numKey);
          } else {
            this.writeValue(key);
          }
        } else {
          this.writeValue(key);
        }
        this.writeValue(obj[key]);
      }
      if (hasDefault) {
        this.writeValue(obj.__default);
      }
      return;
    }

    throw new TypeError(`Cannot marshal unsupported JS value of type ${typeof value}`);
  }

  private writeBignum(value: bigint): void {
    this.nextObjectId++;
    this.writeUint8(0x6c /* 'l' */);
    const negative = value < 0n;
    this.writeUint8(negative ? 0x2d /* '-' */ : 0x2b /* '+' */);
    let mag = negative ? -value : value;
    const raw: number[] = [];
    while (mag > 0n) {
      raw.push(Number(mag & 0xffn));
      mag >>= 8n;
    }
    if (raw.length % 2 !== 0) {
      raw.push(0);
    }
    const wordCount = raw.length / 2;
    this.writeFixnum(wordCount);
    this.writeBytes(Uint8Array.from(raw));
  }
}

export function marshalLoad(bytes: Uint8Array, options?: MarshalLoadOptions): unknown {
  return new MarshalReader(bytes, options).load();
}

export function marshalDump(value: unknown): Uint8Array {
  return new MarshalWriter().dump(value);
}
