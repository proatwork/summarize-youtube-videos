import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_FONT_SIZE,
  FONT_SIZE_STORAGE_KEY,
  FONT_SIZES,
  fontSizePx,
  readFontSize,
  saveFontSize,
} from '../extension/lib/font-size.js';

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
    data,
  };
}

const throwingStorage = {
  getItem() {
    throw new Error('blocked');
  },
  setItem() {
    throw new Error('blocked');
  },
};

test('there are small, medium and large sizes, and medium is the 18px default', () => {
  assert.deepEqual(Object.keys(FONT_SIZES), ['small', 'medium', 'large']);
  assert.equal(DEFAULT_FONT_SIZE, 'medium');
  assert.equal(fontSizePx(DEFAULT_FONT_SIZE), '18px');
  assert.ok(FONT_SIZES.small < FONT_SIZES.medium && FONT_SIZES.medium < FONT_SIZES.large);
});

test('nothing saved reads as the default', () => {
  assert.equal(readFontSize(memoryStorage()), 'medium');
});

test('a saved size is read back', () => {
  for (const key of Object.keys(FONT_SIZES)) {
    assert.equal(readFontSize(memoryStorage({ [FONT_SIZE_STORAGE_KEY]: key })), key);
  }
});

test('an unknown or inherited-property value reads as the default', () => {
  for (const bad of ['huge', '', 'toString', '__proto__', 'Medium']) {
    assert.equal(readFontSize(memoryStorage({ [FONT_SIZE_STORAGE_KEY]: bad })), 'medium', bad);
  }
});

test('a storage that throws reads as the default and fails to save', () => {
  assert.equal(readFontSize(throwingStorage), 'medium');
  assert.equal(saveFontSize(throwingStorage, 'large'), false);
});

test('saving a valid size stores it and round-trips', () => {
  const storage = memoryStorage();
  assert.equal(saveFontSize(storage, 'large'), true);
  assert.equal(storage.data.get(FONT_SIZE_STORAGE_KEY), 'large');
  assert.equal(readFontSize(storage), 'large');
});

test('saving an unknown size stores nothing', () => {
  const storage = memoryStorage({ [FONT_SIZE_STORAGE_KEY]: 'small' });
  assert.equal(saveFontSize(storage, 'huge'), false);
  assert.equal(storage.data.get(FONT_SIZE_STORAGE_KEY), 'small');
});

test('fontSizePx maps each size and falls back to medium for unknown keys', () => {
  assert.equal(fontSizePx('small'), `${FONT_SIZES.small}px`);
  assert.equal(fontSizePx('large'), `${FONT_SIZES.large}px`);
  assert.equal(fontSizePx('huge'), '18px');
});
