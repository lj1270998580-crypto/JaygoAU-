import * as fs from 'node:fs';
import * as path from 'node:path';

export interface SecretCodec {
  isEncryptionAvailable: () => boolean;
  encryptString: (plainText: string) => Buffer;
  decryptString: (cipherBuffer: Buffer) => string;
}

export interface ProtectedSecretsPayload {
  volcAccessKeyId?: string;
  volcSecretKey?: string;
  chanjingAppId?: string;
  chanjingSecretKey?: string;
  bilibiliCookie?: string;
  xhsCookie?: string;
  sensenovaApiKey?: string;
  modelHubApiKeys?: Record<string, string>;
}

const TOP_LEVEL_SECRET_KEYS: Array<keyof Omit<ProtectedSecretsPayload, 'modelHubApiKeys'>> = [
  'volcAccessKeyId',
  'volcSecretKey',
  'chanjingAppId',
  'chanjingSecretKey',
  'bilibiliCookie',
  'xhsCookie',
  'sensenovaApiKey',
];

/**
 * 原子写入 JSON 文件：先写临时文件再 rename 覆盖，避免意外断电或进程异常退出导致配置文件截断损毁。
 */
export function writeJsonAtomicSync(filePath: string, data: unknown): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  const content = JSON.stringify(data, null, 2);
  fs.writeFileSync(tmpPath, content, 'utf-8');
  fs.renameSync(tmpPath, filePath);
}

/**
 * 落盘前剥离敏感字段并使用 Electron safeStorage（Windows DPAPI）统一加密至 secretsEnc。
 */
export function serializeSettingsWithSecrets(
  settingsObj: Record<string, any>,
  codec: SecretCodec,
  extraMeta?: { apiKeyEnc?: string }
): Record<string, any> {
  const disk = structuredCloneSafe(settingsObj);
  const secrets: ProtectedSecretsPayload = {};

  for (const field of TOP_LEVEL_SECRET_KEYS) {
    if (typeof disk[field] === 'string' && disk[field]) {
      secrets[field] = disk[field];
    }
    delete disk[field];
  }

  if (disk.modelHubSettings?.providers && typeof disk.modelHubSettings.providers === 'object') {
    const modelKeys: Record<string, string> = {};
    for (const [providerId, conf] of Object.entries<any>(disk.modelHubSettings.providers)) {
      if (conf && typeof conf.apiKey === 'string' && conf.apiKey) {
        modelKeys[providerId] = conf.apiKey;
        conf.apiKey = '';
      }
    }
    if (Object.keys(modelKeys).length > 0) {
      secrets.modelHubApiKeys = modelKeys;
    }
  }

  const hasAnySecret =
    Object.keys(secrets).length > 0 &&
    (TOP_LEVEL_SECRET_KEYS.some((k) => Boolean(secrets[k])) || Boolean(secrets.modelHubApiKeys));

  if (hasAnySecret) {
    const jsonStr = JSON.stringify(secrets);
    if (codec.isEncryptionAvailable()) {
      disk.secretsEnc = `dpapi:${codec.encryptString(jsonStr).toString('base64')}`;
    } else if (secrets.modelHubApiKeys) {
      throw new Error('系统加密不可用，无法保存大模型 API Key。');
    } else {
      disk.secretsEnc = `b64:${Buffer.from(jsonStr, 'utf-8').toString('base64')}`;
    }
  } else {
    delete disk.secretsEnc;
  }

  if (extraMeta?.apiKeyEnc != null) {
    disk.apiKeyEnc = extraMeta.apiKeyEnc;
  }

  return disk;
}

export function needsModelHubSecretMigration(raw: Record<string, any>, restored: Record<string, any>): boolean {
  if (hasModelHubKeys(raw)) return true;
  return typeof raw.secretsEnc === 'string' && !raw.secretsEnc.startsWith('dpapi:') && hasModelHubKeys(restored);
}

function hasModelHubKeys(settings: Record<string, any>): boolean {
  return Object.values(settings.modelHubSettings?.providers ?? {}).some((config: any) =>
    typeof config?.apiKey === 'string' && config.apiKey.length > 0,
  );
}

/**
 * 启动读取配置时还原加密凭证；同时无缝兼容旧版本明文存储字段（下次保存自动完成加密迁移）。
 */
export function restoreSettingsSecrets(
  rawDisk: Record<string, any>,
  codec: SecretCodec
): Record<string, any> {
  const out = structuredCloneSafe(rawDisk);
  let decryptedSecrets: ProtectedSecretsPayload | null = null;

  if (typeof out.secretsEnc === 'string' && out.secretsEnc) {
    try {
      let jsonStr = '';
      if (out.secretsEnc.startsWith('dpapi:')) {
        const buf = Buffer.from(out.secretsEnc.slice(6), 'base64');
        jsonStr = codec.decryptString(buf);
      } else if (out.secretsEnc.startsWith('b64:')) {
        jsonStr = Buffer.from(out.secretsEnc.slice(4), 'base64').toString('utf-8');
      } else {
        const buf = Buffer.from(out.secretsEnc, 'base64');
        jsonStr = codec.isEncryptionAvailable() ? codec.decryptString(buf) : buf.toString('utf-8');
      }
      if (jsonStr) {
        decryptedSecrets = JSON.parse(jsonStr);
      }
    } catch {
      decryptedSecrets = null;
    }
  }

  if (decryptedSecrets) {
    for (const field of TOP_LEVEL_SECRET_KEYS) {
      if (decryptedSecrets[field] && !out[field]) {
        out[field] = decryptedSecrets[field];
      }
    }
    if (
      decryptedSecrets.modelHubApiKeys &&
      out.modelHubSettings?.providers &&
      typeof out.modelHubSettings.providers === 'object'
    ) {
      for (const [providerId, keyVal] of Object.entries(decryptedSecrets.modelHubApiKeys)) {
        const target = out.modelHubSettings.providers[providerId];
        if (target && typeof target === 'object' && !target.apiKey && keyVal) {
          target.apiKey = keyVal;
        }
      }
    }
  }

  delete out.secretsEnc;
  return out;
}

function structuredCloneSafe<T>(obj: T): T {
  try {
    return JSON.parse(JSON.stringify(obj));
  } catch {
    return { ...(obj as any) };
  }
}
