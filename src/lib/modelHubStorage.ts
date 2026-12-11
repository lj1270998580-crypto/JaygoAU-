import type { ModelHubSettings } from './modelHubTypes';

const LEGACY_MODEL_HUB_KEY = 'jaygo_model_hub_settings_v1';

export async function migrateLegacyModelHubSettings(
  storage: Pick<Storage, 'getItem' | 'removeItem'>,
  saved: ModelHubSettings | undefined,
  persist: (settings: ModelHubSettings) => Promise<unknown>,
): Promise<ModelHubSettings | undefined> {
  const raw = storage.getItem(LEGACY_MODEL_HUB_KEY);
  if (raw === null) return saved;

  let config = saved;
  if (!config) {
    try {
      const legacy = JSON.parse(raw);
      if (legacy?.providers && typeof legacy.providers === 'object' && !Array.isArray(legacy.providers)) {
        config = legacy;
      }
    } catch {
      // An unreadable cache has no configuration to migrate.
    }
  }

  if (config) await persist(config);
  storage.removeItem(LEGACY_MODEL_HUB_KEY);
  return config;
}
