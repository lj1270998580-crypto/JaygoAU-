import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateCredentialStatus } from '../src/lib/credentialStatus';

test('reports model hub ready when only LLM providers are configured without Volc speech key', () => {
  const res = evaluateCredentialStatus({
    hasVolcSpeechKey: false,
    modelHubSettings: {
      defaultProvider: 'custom',
      providers: {
        doubao: {
          type: 'doubao',
          enabled: true,
          apiKey: '',
          baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
          selectedModel: '',
        },
        deepseek: {
          type: 'deepseek',
          enabled: true,
          apiKey: 'sk-ds-test',
          baseUrl: 'https://api.deepseek.com/v1',
          selectedModel: 'deepseek-chat',
        },
        qwen: {
          type: 'qwen',
          enabled: true,
          apiKey: 'sk-qwen-test',
          baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
          selectedModel: 'qwen-plus',
        },
        custom: {
          type: 'custom',
          enabled: true,
          apiKey: 'sk-sf-test',
          baseUrl: 'https://api.siliconflow.cn/v1',
          selectedModel: '',
          customProviderName: '硅基流动',
        },
      },
    },
    settings: null,
  });

  assert.equal(res.hasVolcSpeechKey, false);
  assert.equal(res.modelHubReadyCount, 3);
  assert.equal(res.modelHubTotalCount, 4);
  assert.equal(res.defaultProviderLabel, '硅基流动');
  assert.equal(res.defaultProviderReady, true);
  assert.equal(res.hasAnyCredential, true);
  assert.equal(res.capsuleLabel, '大模型已连');
  assert.equal(res.capsuleTone, 'blue');
  assert.equal(res.popoverBadge, '大模型就绪 (3)');
  assert.equal(res.settingsTabBadge, '大模型已就绪');
});

test('reports full emerald readiness when both Volc speech key and Model Hub providers are set', () => {
  const res = evaluateCredentialStatus({
    hasVolcSpeechKey: true,
    modelHubSettings: {
      defaultProvider: 'deepseek',
      providers: {
        deepseek: {
          type: 'deepseek',
          enabled: true,
          apiKey: 'sk-ds-test',
          baseUrl: 'https://api.deepseek.com/v1',
          selectedModel: 'deepseek-chat',
        },
      },
    },
  });

  assert.equal(res.capsuleLabel, '已连接');
  assert.equal(res.capsuleTone, 'emerald');
  assert.equal(res.popoverBadge, '语音 + 大模型正常');
  assert.equal(res.settingsTabBadge, '全部就绪');
});

test('reports speech-only readiness when only Volc speech X-Api-Key is configured', () => {
  const res = evaluateCredentialStatus({
    hasVolcSpeechKey: true,
    modelHubSettings: {
      defaultProvider: 'doubao',
      providers: {
        doubao: {
          type: 'doubao',
          enabled: true,
          apiKey: '   ',
          baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
          selectedModel: '',
        },
      },
    },
  });

  assert.equal(res.modelHubReadyCount, 0);
  assert.equal(res.capsuleLabel, '已连接');
  assert.equal(res.capsuleTone, 'emerald');
  assert.equal(res.popoverBadge, '语音 Key 正常');
  assert.equal(res.settingsTabBadge, '语音已就绪');
});

test('reports partial readiness when standalone SenseNova or complete Chanjing keys are set', () => {
  const partialSn = evaluateCredentialStatus({
    hasVolcSpeechKey: false,
    modelHubSettings: null,
    settings: { sensenovaApiKey: 'sn-key' },
  });
  assert.equal(partialSn.hasSenseNovaKey, true);
  assert.equal(partialSn.hasAnyCredential, true);
  assert.equal(partialSn.capsuleLabel, '部分已连');
  assert.equal(partialSn.capsuleTone, 'blue');

  const incompleteChanjing = evaluateCredentialStatus({
    hasVolcSpeechKey: false,
    modelHubSettings: null,
    settings: { chanjingAppId: 'only-app-id', chanjingSecretKey: '  ' },
  });
  assert.equal(incompleteChanjing.hasChanjingKey, false);
  assert.equal(incompleteChanjing.hasAnyCredential, false);
  assert.equal(incompleteChanjing.capsuleLabel, '未配密钥');
  assert.equal(incompleteChanjing.capsuleTone, 'rose');
  assert.equal(incompleteChanjing.settingsTabBadge, undefined);
});
