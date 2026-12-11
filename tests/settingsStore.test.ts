import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  serializeSettingsWithSecrets,
  restoreSettingsSecrets,
  writeJsonAtomicSync,
  type SecretCodec,
} from '../electron/settingsStore';

const mockCodec: SecretCodec = {
  isEncryptionAvailable: () => true,
  encryptString: (plain) => Buffer.from(`ENC(${plain})`, 'utf8'),
  decryptString: (buf) => {
    const str = buf.toString('utf8');
    if (!str.startsWith('ENC(') || !str.endsWith(')')) {
      throw new Error('bad cipher');
    }
    return str.slice(4, -1);
  },
};

test('serializeSettingsWithSecrets removes plaintext secrets from disk JSON and restores cleanly', () => {
  const input = {
    outputDir: 'D:/Audio',
    volcAccessKeyId: 'AKLT123',
    volcSecretKey: 'SECRET456',
    chanjingAppId: 'cj-app',
    chanjingSecretKey: 'cj-secret',
    bilibiliCookie: 'SESSDATA=bili_secret',
    xhsCookie: 'web_session=xhs_secret',
    sensenovaApiKey: 'sn-key',
    modelHubSettings: {
      defaultProvider: 'deepseek',
      providers: {
        deepseek: { type: 'deepseek', enabled: true, apiKey: 'sk-ds-999', selectedModel: 'deepseek-chat' },
        doubao: { type: 'doubao', enabled: true, apiKey: 'ark-888', selectedModel: 'ep-1' },
      },
    },
  };

  const disk = serializeSettingsWithSecrets(input, mockCodec, { apiKeyEnc: 'existing-enc' });

  assert.equal(disk.volcSecretKey, undefined);
  assert.equal(disk.chanjingSecretKey, undefined);
  assert.equal(disk.bilibiliCookie, undefined);
  assert.equal(disk.xhsCookie, undefined);
  assert.equal(disk.modelHubSettings.providers.deepseek.apiKey, '');
  assert.equal(disk.modelHubSettings.providers.doubao.apiKey, '');
  assert.equal(disk.apiKeyEnc, 'existing-enc');
  assert.ok(typeof disk.secretsEnc === 'string' && disk.secretsEnc.startsWith('dpapi:'));

  const diskText = JSON.stringify(disk);
  assert.equal(diskText.includes('SECRET456'), false);
  assert.equal(diskText.includes('sk-ds-999'), false);
  assert.equal(diskText.includes('xhs_secret'), false);

  const restored = restoreSettingsSecrets(disk, mockCodec);
  assert.equal(restored.volcSecretKey, 'SECRET456');
  assert.equal(restored.chanjingSecretKey, 'cj-secret');
  assert.equal(restored.bilibiliCookie, 'SESSDATA=bili_secret');
  assert.equal(restored.xhsCookie, 'web_session=xhs_secret');
  assert.equal(restored.sensenovaApiKey, 'sn-key');
  assert.equal(restored.modelHubSettings.providers.deepseek.apiKey, 'sk-ds-999');
  assert.equal(restored.modelHubSettings.providers.doubao.apiKey, 'ark-888');
  assert.equal(restored.secretsEnc, undefined);
});

test('restoreSettingsSecrets preserves legacy plaintext secrets when secretsEnc is absent', () => {
  const legacyDisk = {
    outputDir: 'D:/Audio',
    volcSecretKey: 'LEGACY_SK',
    bilibiliCookie: 'SESSDATA=legacy',
    modelHubSettings: {
      providers: {
        qwen: { apiKey: 'sk-legacy-qwen' },
      },
    },
  };
  const restored = restoreSettingsSecrets(legacyDisk, mockCodec);
  assert.equal(restored.volcSecretKey, 'LEGACY_SK');
  assert.equal(restored.bilibiliCookie, 'SESSDATA=legacy');
  assert.equal(restored.modelHubSettings.providers.qwen.apiKey, 'sk-legacy-qwen');
});

test('refuses to store model keys when the system cannot encrypt them', () => {
  const codec = { ...mockCodec, isEncryptionAvailable: () => false };
  assert.throws(() => serializeSettingsWithSecrets({
    modelHubSettings: { providers: { qwen: { apiKey: 'fixture-model-key' } } },
  }, codec), /系统加密/);
});

test('writeJsonAtomicSync writes valid JSON without leaving temp files', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jaygo-atomic-'));
  try {
    const target = path.join(tmpDir, 'settings.json');
    writeJsonAtomicSync(target, { ok: true, count: 42 });
    const parsed = JSON.parse(fs.readFileSync(target, 'utf-8'));
    assert.deepEqual(parsed, { ok: true, count: 42 });
    const files = fs.readdirSync(tmpDir);
    assert.deepEqual(files, ['settings.json']);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
