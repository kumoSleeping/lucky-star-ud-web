import type {
  RPGArmor,
  RPGBaseItem,
  RPGItem,
  RPGSkill,
  RPGUsableItem,
  RPGWeapon,
} from '../rvdata/types';

export function isRPGSkill(obj: unknown): obj is RPGSkill {
  return (
    obj !== null &&
    typeof obj === 'object' &&
    'mp_cost' in obj &&
    'message1' in obj
  );
}

export function isRPGItem(obj: unknown): obj is RPGItem {
  return (
    obj !== null &&
    typeof obj === 'object' &&
    'consumable' in obj &&
    'hp_recovery' in obj
  );
}

export function isRPGWeapon(obj: unknown): obj is RPGWeapon {
  return (
    obj !== null &&
    typeof obj === 'object' &&
    'two_handed' in obj &&
    'dual_attack' in obj
  );
}

export function isRPGArmor(obj: unknown): obj is RPGArmor {
  return (
    obj !== null &&
    typeof obj === 'object' &&
    'kind' in obj &&
    'prevent_critical' in obj
  );
}

export type AnyEquippable = RPGWeapon | RPGArmor;
export type AnyInventoryItem = RPGItem | RPGWeapon | RPGArmor;

export function forOpponent(obj: RPGUsableItem): boolean {
  return obj.scope >= 1 && obj.scope <= 6;
}

export function forFriend(obj: RPGUsableItem): boolean {
  return obj.scope >= 7 && obj.scope <= 11;
}

export function forDeadFriend(obj: RPGUsableItem): boolean {
  return obj.scope === 9 || obj.scope === 10;
}

export function forUser(obj: RPGUsableItem): boolean {
  return obj.scope === 11;
}

export function forOne(obj: RPGUsableItem): boolean {
  return (
    obj.scope === 1 ||
    obj.scope === 3 ||
    obj.scope === 4 ||
    obj.scope === 7 ||
    obj.scope === 9 ||
    obj.scope === 11
  );
}

export function forTwo(obj: RPGUsableItem): boolean {
  return obj.scope === 5;
}

export function forThree(obj: RPGUsableItem): boolean {
  return obj.scope === 6;
}

export function forRandom(obj: RPGUsableItem): boolean {
  return obj.scope === 4 || obj.scope === 5 || obj.scope === 6;
}

export function forAll(obj: RPGUsableItem): boolean {
  return obj.scope === 2 || obj.scope === 8 || obj.scope === 10;
}

export function isDual(obj: RPGUsableItem): boolean {
  return obj.scope === 3;
}

export function needSelection(obj: RPGUsableItem): boolean {
  return (
    obj.scope === 1 ||
    obj.scope === 3 ||
    obj.scope === 7 ||
    obj.scope === 9
  );
}

export function battleOk(obj: RPGUsableItem): boolean {
  return obj.occasion === 0 || obj.occasion === 1;
}

export function menuOk(obj: RPGUsableItem): boolean {
  return obj.occasion === 0 || obj.occasion === 2;
}

export function getItemCategory(item: RPGBaseItem | null | undefined): 'item' | 'weapon' | 'armor' | 'skill' | null {
  if (!item) return null;
  if (isRPGSkill(item)) return 'skill';
  if (isRPGItem(item)) return 'item';
  if (isRPGWeapon(item)) return 'weapon';
  if (isRPGArmor(item)) return 'armor';
  return null;
}
