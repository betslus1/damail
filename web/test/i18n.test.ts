import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { test } from 'node:test';

function checkShape(en: unknown, ru: unknown, path: string) {
  assert.equal(typeof ru, typeof en, path);
  if (Array.isArray(en)) {
    assert.ok(Array.isArray(ru), path);
    assert.equal(ru.length, en.length, path);
    en.forEach((v, i) => checkShape(v, ru[i], path + '.' + i));
  } else if (en && typeof en === 'object') {
    assert.ok(ru && typeof ru === 'object', path);
    for (const [k, v] of Object.entries(en)) {
      assert.ok(k in ru, path + '.' + k);
      checkShape(v, (ru as Record<string, unknown>)[k], path + '.' + k);
    }
  }
}

test('Russian messages exist and match English message shapes', async () => {
  const dir = new URL('../src/i18n/messages/', import.meta.url);
  for (const file of await readdir(dir)) {
    if (!file.endsWith('.ts') || file === 'index.ts') continue;
    const { default: messages } = await import(new URL(file, dir).href);
    assert.ok(messages.ru, file);
    checkShape(messages.en, messages.ru, file);
  }
});
