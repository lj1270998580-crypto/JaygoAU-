import type { Settings } from '../types';
import {
  getProviderDisplayName,
  type ConfiguredProvider,
  type ModelHubSettings,
} from './modelHubTypes';

export interface CredentialStatusInput {
  hasVolcSpeechKey: boolean;
  modelHubSettings?: Pick<ModelHubSettings, 'defaultProvider' | 'providers'> | null;
  settings?: Pick<Settings, 'chanjingAppId' | 'chanjingSecretKey' | 'sensenovaApiKey'> | null;
}

export type CredentialTone = 'emerald' | 'blue' | 'rose';

export interface CredentialStatusSummary {
  hasVolcSpeechKey: boolean;
  modelHubReadyCount: number;
  modelHubTotalCount: number;
  defaultProviderType: string;
  defaultProviderLabel: string;
  defaultProviderReady: boolean;
  hasSenseNovaKey: boolean;
  hasChanjingKey: boolean;
  hasAnyCredential: boolean;
  capsuleLabel: string;
  capsuleTone: CredentialTone;
  popoverBadge: string;
  settingsTabBadge: string | undefined;
}

function hasNonEmptyKey(val: unknown): boolean {
  return typeof val === 'string' && val.trim().length > 0;
}

/**
 * 统一评估客户端各类 AI 凭据状态。
 * 将「火山语音 X-Api-Key」与「统一大模型中心 / 独立平台 Key」分层汇总，
 * 避免用户仅配置大模型 API 时底部胶囊仍误报「无Key」。
 */
export function evaluateCredentialStatus({
  hasVolcSpeechKey,
  modelHubSettings,
  settings,
}: CredentialStatusInput): CredentialStatusSummary {
  const providersMap: Record<string, ConfiguredProvider> = modelHubSettings?.providers || {};
  const entries = Object.entries(providersMap);
  const modelHubTotalCount = entries.length;
  const modelHubReadyCount = entries.filter(([, prov]) => hasNonEmptyKey(prov?.apiKey)).length;

  const defaultProviderType = modelHubSettings?.defaultProvider || 'doubao';
  const defaultProvider = providersMap[defaultProviderType];
  const defaultProviderLabel = getProviderDisplayName(defaultProviderType, defaultProvider);
  const defaultProviderReady = hasNonEmptyKey(defaultProvider?.apiKey);

  const hasSenseNovaKey = hasNonEmptyKey(settings?.sensenovaApiKey);
  const hasChanjingKey =
    hasNonEmptyKey(settings?.chanjingAppId) && hasNonEmptyKey(settings?.chanjingSecretKey);

  const hasAnyCredential =
    hasVolcSpeechKey || modelHubReadyCount > 0 || hasSenseNovaKey || hasChanjingKey;

  if (hasVolcSpeechKey) {
    const bothReady = modelHubReadyCount > 0;
    return {
      hasVolcSpeechKey,
      modelHubReadyCount,
      modelHubTotalCount,
      defaultProviderType,
      defaultProviderLabel,
      defaultProviderReady,
      hasSenseNovaKey,
      hasChanjingKey,
      hasAnyCredential,
      capsuleLabel: '已连接',
      capsuleTone: 'emerald',
      popoverBadge: bothReady ? '语音 + 大模型正常' : '语音 Key 正常',
      settingsTabBadge: bothReady ? '全部就绪' : '语音已就绪',
    };
  }

  if (modelHubReadyCount > 0) {
    return {
      hasVolcSpeechKey,
      modelHubReadyCount,
      modelHubTotalCount,
      defaultProviderType,
      defaultProviderLabel,
      defaultProviderReady,
      hasSenseNovaKey,
      hasChanjingKey,
      hasAnyCredential,
      capsuleLabel: '大模型已连',
      capsuleTone: 'blue',
      popoverBadge: `大模型就绪 (${modelHubReadyCount})`,
      settingsTabBadge: '大模型已就绪',
    };
  }

  if (hasSenseNovaKey || hasChanjingKey) {
    return {
      hasVolcSpeechKey,
      modelHubReadyCount,
      modelHubTotalCount,
      defaultProviderType,
      defaultProviderLabel,
      defaultProviderReady,
      hasSenseNovaKey,
      hasChanjingKey,
      hasAnyCredential,
      capsuleLabel: '部分已连',
      capsuleTone: 'blue',
      popoverBadge: '扩展 AI Key 就绪',
      settingsTabBadge: '部分就绪',
    };
  }

  return {
    hasVolcSpeechKey,
    modelHubReadyCount,
    modelHubTotalCount,
    defaultProviderType,
    defaultProviderLabel,
    defaultProviderReady,
    hasSenseNovaKey,
    hasChanjingKey,
    hasAnyCredential,
    capsuleLabel: '未配密钥',
    capsuleTone: 'rose',
    popoverBadge: '未配置 Key',
    settingsTabBadge: undefined,
  };
}
