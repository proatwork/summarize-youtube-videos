// Side panel text size: the choices, the default, and saving the choice in localStorage.

export const FONT_SIZES = Object.freeze({ small: 15, medium: 18, large: 21 });
export const DEFAULT_FONT_SIZE = 'medium';
export const FONT_SIZE_STORAGE_KEY = 'fontSize';

const isFontSize = (key) => Object.hasOwn(FONT_SIZES, key);

/** Returns the saved size key, or the default when nothing valid is saved or storage is unavailable. */
export function readFontSize(storage) {
  try {
    const saved = storage.getItem(FONT_SIZE_STORAGE_KEY);
    return isFontSize(saved) ? saved : DEFAULT_FONT_SIZE;
  } catch {
    return DEFAULT_FONT_SIZE;
  }
}

/** Saves a valid size key. Returns false for an unknown key or a storage failure. */
export function saveFontSize(storage, key) {
  if (!isFontSize(key)) return false;
  try {
    storage.setItem(FONT_SIZE_STORAGE_KEY, key);
    return true;
  } catch {
    return false;
  }
}

export function fontSizePx(key) {
  return `${FONT_SIZES[isFontSize(key) ? key : DEFAULT_FONT_SIZE]}px`;
}
