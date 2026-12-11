import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_MODEL_HUB_SETTINGS } from '../src/lib/modelHubTypes';
import { migrateLegacyModelHubSettings } from '../src/lib/modelHubStorage';

test('removes the legacy cache only after the settings file has accepted the model configuration', async () => {
  const legacy = { ...DEFAULT_MODEL_HUB_SETTINGS, defaultProvider: 'qwen' };
  const legacyValue = JSON.stringify(legacy);
  let cached: string | null = legacyValue;
  const storage = {
    getItem: () => cached,
    removeItem: () => { cached = null; },
  };

  await assert.rejects(migrateLegacyModelHubSettings(storage, undefined, async () => {
    throw Error('write failed');
  }), /write failed/);
  assert.equal(cached, legacyValue);

  const restored = await migrateLegacyModelHubSettings(storage, undefined, async (config) => {
    assert.deepEqual(config, legacy);
    assert.equal(cached, legacyValue);
  });
  assert.deepEqual(restored, legacy);
  assert.equal(cached, null);
});

test('keeps an existing settings file authoritative over a stale cache', async () => {
  let cached: string | null = JSON.stringify({
    ...DEFAULT_MODEL_HUB_SETTINGS,
    defaultProvider: 'qwen',
    providers: { qwen: { apiKey: 'fixture-deleted-key' } },
  });
  const storage = {
    getItem: () => cached,
    removeItem: () => { cached = null; },
  };
  const restored = await migrateLegacyModelHubSettings(storage, DEFAULT_MODEL_HUB_SETTINGS, async (config) => {
    assert.equal(config.providers.qwen.apiKey, '');
  });
  assert.deepEqual(restored, DEFAULT_MODEL_HUB_SETTINGS);
  assert.equal(cached, null);
});
