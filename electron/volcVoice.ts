import { randomUUID } from 'node:crypto';

export function makeSpeakerId(): string {
  return `custom_jaygo_${randomUUID()}`;
}

export function getVoiceBody(id: string): Record<string, string> {
  return /^(custom_|jaygo_)/.test(id)
    ? { speaker_id: 'custom_speaker_id', custom_speaker_id: id }
    : { speaker_id: id };
}

export interface VoiceDiagnostic {
  ok: boolean;
  status: number;
  stage: 'no-key' | 'no-voice' | 'verified' | 'voice-not-found' | 'resource-mismatch'
    | 'unauthorized' | 'forbidden' | 'server-error' | 'unexpected' | 'network';
  keyValid: boolean | null;
  resourceGranted: boolean | null;
  message: string;
}

export function diagnoseVoiceQuery(
  status: number,
  payload: { code?: number; status?: number; message?: string },
  voiceName?: string,
): VoiceDiagnostic {
  const detail = typeof payload.message === 'string' ? payload.message.trim().slice(0, 180) : '';
  const unknown = { ok: false, status, keyValid: null, resourceGranted: null };
  if (status === 401) {
    return { ...unknown, stage: 'unauthorized', keyValid: false,
      message: 'API Key 未通过认证。请使用火山引擎新版豆包语音控制台中的 API Key。' };
  }
  if (/resource\s*id\s+is\s+mismatched\s+with\s+speaker/i.test(detail)) {
    return { ...unknown, stage: 'resource-mismatch',
      message: '音色与当前资源不匹配。请确认音色 ID 来自此 API Key 所属项目，并已开通对应的声音复刻资源。' };
  }
  if (status === 403 || payload.code === 45000030) {
    const ungranted = payload.code === 45000030 || /not granted|未授权/i.test(detail);
    return { ...unknown, stage: 'forbidden', resourceGranted: ungranted ? false : null,
      message: ungranted
        ? '当前 API Key 未获此声音复刻资源授权。请检查控制台的项目、资源和音色服务。'
        : `火山引擎拒绝了请求。${detail ? `服务端返回：${detail}` : '请检查 API Key 的项目与权限。'}` };
  }
  if (status >= 500) {
    return { ...unknown, stage: 'server-error',
      message: `火山引擎暂时无法完成音色查询，凭据和资源权限仍待验证。${detail ? `服务端返回：${detail}` : ''}` };
  }
  if (status === 200 && !payload.code && payload.status === 0) {
    return { ...unknown, stage: 'voice-not-found', keyValid: true,
      message: '查询请求已通过认证，但未找到这个音色。请核对音色 ID 和项目后重试。' };
  }
  if (status === 200 && !payload.code && [1, 2, 3, 4].some((state) => state === payload.status)) {
    return { ok: true, status, stage: 'verified', keyValid: true, resourceGranted: true,
      message: voiceName ? `已查询到音色「${voiceName}」，API Key 可访问该声音复刻音色。` : 'API Key 可访问这个声音复刻音色。' };
  }
  return { ...unknown, stage: 'unexpected',
    message: `本次未能验证音色权限。${detail ? `服务端返回：${detail}` : '火山引擎未返回有效的音色状态。'}` };
}
