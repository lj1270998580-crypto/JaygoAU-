import { contextBridge, ipcRenderer, webUtils } from 'electron';

export type VoiceRecord = {
  id: string;
  name: string;
  createdAt: number;
  status: number;
  modelType?: number;
  note?: string;
};

export type LibraryItem = {
  id: string;
  text: string;
  path: string;
  voiceName: string;
  voiceId: string;
  format: string;
  size: number;
  createdAt: number;
};

export type ScannedAudio = {
  path: string;
  name: string;
  size: number;
  createdAt: number;
  ext: string;
};

export type Settings = {
  outputDir: string;
  resourceId: string;
  officialResourceId: string;
  defaultFormat: 'mp3' | 'wav' | 'ogg_opus' | 'pcm';
  defaultSampleRate: number;
  speed: number;
  volume: number;
  language: number;
  denoise: boolean;
  voices: VoiceRecord[];
  library: LibraryItem[];
  // ---- 视音频转录（录音文件识别 2.0） ----
  asrResourceId: string;
  enableSpeakerInfo: boolean;
  // ---- 火山 AK/SK ----
  volcAccessKeyId: string;
  volcSecretKey: string;
  // ---- 蝉镜开放平台 ----
  chanjingAppId?: string;
  chanjingSecretKey?: string;
  // ---- 用户上次使用的音色记忆 ----
  lastSelectedVoiceId?: string | null;
  lastOfficialVoiceId?: string;
  closeToTray?: boolean;
  notifyOnTaskComplete?: boolean;
  modelHubSettings?: any;
  customSkills?: any[];
  workflowProjects?: any[];
  // ---- 商汤日日新 (SenseNova TokenPlan) ----
  sensenovaApiKey?: string;
  sensenovaDefaultModel?: string;
  sensenovaDefaultStyle?: string;
  sensenovaDefaultRatio?: string;
  sensenovaRoutingMode?: 'smart' | 'standard' | 'infographic';
  // ---- 哔哩哔哩画质增强配置 (SESSDATA Cookie) ----
  bilibiliCookie?: string;
  // ---- 小红书账号授权配置 (内置扫码登录 / Cookie) ----
  xhsCookie?: string;
  xhsLoggedIn?: boolean;
  xhsNickname?: string;
};

export type SynthProgress = { stage: 'streaming' | 'done'; pct: number; bytes: number };

export type UpdateEvent =
  | { type: 'checking' }
  | { type: 'available'; version: string; releaseNotes?: string }
  | { type: 'not-available'; version?: string }
  | { type: 'downloaded'; version: string }
  | { type: 'progress'; percent: number }
  | { type: 'error'; message: string };

const api = {
  getSettings: (): Promise<Settings> => ipcRenderer.invoke('getSettings'),
  hasApiKey: (): Promise<boolean> => ipcRenderer.invoke('hasApiKey'),
  setApiKey: (key: string): Promise<boolean> => ipcRenderer.invoke('setApiKey', key),
  clearApiKey: (): Promise<boolean> => ipcRenderer.invoke('clearApiKey'),
  saveSettings: (partial: Partial<Settings>): Promise<Settings> =>
    ipcRenderer.invoke('saveSettings', partial),

  pickAudioFile: (): Promise<string | null> => ipcRenderer.invoke('pickAudioFile'),
  getPathForFile: (file: File): string => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return (file as any).path || '';
    }
  },
  chooseOutputDir: (): Promise<(Settings & { migrated: number; skipped: number }) | null> =>
    ipcRenderer.invoke('chooseOutputDir'),
  openOutputDir: (): Promise<boolean> => ipcRenderer.invoke('openOutputDir'),

  cloneVoice: (args: { name: string; filePath: string; language: number; denoise: boolean }) =>
    ipcRenderer.invoke('cloneVoice', args),
  queryVoice: (speakerId: string) => ipcRenderer.invoke('queryVoice', speakerId),
  testApiKey: (): Promise<{
    ok: boolean;
    stage?: string;
    status: number;
    keyValid: boolean | null;
    resourceGranted: boolean | null;
    network?: boolean;
    message: string;
  }> => ipcRenderer.invoke('testApiKey'),
  addManualVoice: (args: { id: string; name: string }) =>
    ipcRenderer.invoke('addManualVoice', args),
  removeVoice: (speakerId: string) => ipcRenderer.invoke('removeVoice', speakerId),
  removeLibraryItem: (itemPath: string) => ipcRenderer.invoke('removeLibraryItem', itemPath),
  renameVoice: (args: { id: string; name: string }): Promise<boolean> =>
    ipcRenderer.invoke('renameVoice', args),
  importVoices: (rawIds: string): Promise<{ added: number; failed: string[] }> =>
    ipcRenderer.invoke('importVoices', rawIds),
  windowMinimize: (): Promise<void> => ipcRenderer.invoke('windowMinimize'),
  windowToggleMaximize: (): Promise<boolean> => ipcRenderer.invoke('windowToggleMaximize'),
  windowClose: (): Promise<void> => ipcRenderer.invoke('windowClose'),
  windowIsMaximized: (): Promise<boolean> => ipcRenderer.invoke('windowIsMaximized'),

  synthesize: (args: {
    speakerId: string;
    text: string;
    format: string;
    sampleRate: number;
    speed: number;
    volume: number;
    pitch?: number;
    emotion?: string;
    resourceId?: string;
    official?: boolean;
  }) => ipcRenderer.invoke('synthesize', args),

  previewVoice: (args: { speakerId: string; official?: boolean }) =>
    ipcRenderer.invoke('previewVoice', args),

  readAudio: (p: string): Promise<string> => ipcRenderer.invoke('readAudio', p),
  downloadAudio: (args: { path: string; suggestedName: string }): Promise<string | null> =>
    ipcRenderer.invoke('downloadAudio', args),
  listLibrary: (): Promise<ScannedAudio[]> => ipcRenderer.invoke('listLibrary'),

  // ---- 视音频转录 ----
  pickMediaFile: (): Promise<string | null> => ipcRenderer.invoke('pickMediaFile'),
  transcribe: (args: { filePath: string; enableSpeakerInfo: boolean }) =>
    ipcRenderer.invoke('transcribe', args),
  getBalance: (): Promise<{
    available: number;
    cash: number;
    arrears: number;
    freeze: number;
    fetchedAt: number;
  } | null> => ipcRenderer.invoke('getBalance'),

  onTranscribeStatus: (cb: (msg: string) => void) => {
    const listener = (_e: unknown, msg: string) => cb(msg);
    ipcRenderer.on('transcribe-status', listener);
    return () => ipcRenderer.removeListener('transcribe-status', listener);
  },

  onSynthProgress: (cb: (p: SynthProgress) => void) => {
    const listener = (_e: unknown, p: SynthProgress) => cb(p);
    ipcRenderer.on('synth-progress', listener);
    return () => ipcRenderer.removeListener('synth-progress', listener);
  },

  // ---- 在线更新 ----
  getAppVersion: (): Promise<string> => ipcRenderer.invoke('get-app-version'),
  checkUpdates: (): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke('check-updates'),
  downloadUpdate: (): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke('download-update'),
  quitInstallUpdate: (): Promise<{ ok: boolean }> => ipcRenderer.invoke('quit-install-update'),
  onUpdateEvent: (cb: (e: UpdateEvent) => void) => {
    const listener = (_e: unknown, payload: UpdateEvent) => cb(payload);
    ipcRenderer.on('update-event', listener);
    return () => ipcRenderer.removeListener('update-event', listener);
  },

  // ---- 蝉镜开放平台（数字人） ----
  chanjingAuth: () => ipcRenderer.invoke('chanjing-auth'),
  chanjingListAvatars: (args?: { page?: number; size?: number }) =>
    ipcRenderer.invoke('chanjing-list-avatars', args),
  chanjingListCustomAvatars: () => ipcRenderer.invoke('chanjing-list-custom-avatars'),
  chanjingGetFontList: () => ipcRenderer.invoke('chanjing-get-font-list'),
  chanjingCreateVideo: (params: any) => ipcRenderer.invoke('chanjing-create-video', params),
  chanjingQueryVideo: (id: string) => ipcRenderer.invoke('chanjing-query-video', id),
  chanjingListVideos: (args?: { page?: number; size?: number }) =>
    ipcRenderer.invoke('chanjing-list-videos', args),
  chanjingDeleteVideo: (id: string) => ipcRenderer.invoke('chanjing-delete-video', id),
  chanjingDownloadVideo: (args: { url: string; defaultName?: string }) =>
    ipcRenderer.invoke('chanjing-download-video', args),
  chanjingUploadTempAudio: (args: { localPath: string }) =>
    ipcRenderer.invoke('chanjing-upload-temp-audio', args),
  chanjingDeleteTempAudio: (args: { key: string }) =>
    ipcRenderer.invoke('chanjing-delete-temp-audio', args),
  // ---- 系统与桌面图标自愈 ----
  refreshDesktopIconCache: (args?: { deep?: boolean }) =>
    ipcRenderer.invoke('refresh-desktop-icon-cache', args),
  // ---- 系统托盘与原生桌面通知 ----
  showNotification: (args: { title: string; body: string; tab?: string }) =>
    ipcRenderer.invoke('show-notification', args),
  appQuit: () => ipcRenderer.invoke('app-quit'),
  onNavigateTab: (cb: (tab: string) => void) => {
    const listener = (_e: any, tab: string) => cb(tab);
    ipcRenderer.on('navigate-tab', listener);
    return () => ipcRenderer.removeListener('navigate-tab', listener);
  },
  // ---- 打点后上传自己的图片（v0.7.8） ----
  pickImageFile: (): Promise<string | null> => ipcRenderer.invoke('pick-image-file'),
  // ---- AI 配图历史作品持久化（v0.7.16） ----
  loadIllustrationHistory: (): Promise<{ ok: boolean; records: any[]; error?: string }> =>
    ipcRenderer.invoke('load-illustration-history'),
  saveIllustrationHistory: (records: unknown[]): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('save-illustration-history', records),
  deleteIllustrationHistory: (args: {
    id: string;
    records: unknown[];
    removedPaths: string[];
  }): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke('delete-illustration-history', args),
  // ---- 多平台媒体/短视频无水印提取 ----
  extractMedia: (input: string) => ipcRenderer.invoke('extract-media', input),
  openXhsLogin: (): Promise<{
    ok: boolean;
    loggedIn: boolean;
    canceled?: boolean;
    nickname?: string;
    userId?: string;
    cookie?: string;
    settings?: Settings;
  }> => ipcRenderer.invoke('open-xhs-login'),
  clearXhsLogin: (): Promise<Settings> => ipcRenderer.invoke('clear-xhs-login'),
  downloadExtractedMedia: (args: {
    mediaInfo: any;
    type: 'video' | 'audio';
    selectedResolutionId?: string;
    selectedVideoUrl?: string;
    selectedAudioUrl?: string;
  }) => ipcRenderer.invoke('download-extracted-media', args),
  onDownloadMediaProgress: (cb: (data: { stage: string; pct: number; detail?: string }) => void) => {
    const listener = (_e: any, data: any) => cb(data);
    ipcRenderer.on('download-media-progress', listener);
    return () => ipcRenderer.removeListener('download-media-progress', listener);
  },
  downloadExtractedImage: (args: { imageUrl: string; fallbackUrl?: string; defaultName?: string }) =>
    ipcRenderer.invoke('download-extracted-image', args),
  downloadAllExtractedImages: (args: { images: string[]; fallbackImages?: string[]; title: string }) =>
    ipcRenderer.invoke('download-all-extracted-images', args),
  extractMediaForTranscribe: (args: { mediaInfo: any }) =>
    ipcRenderer.invoke('extract-media-for-transcribe', args),
  showItemInFolder: (filePath: string) =>
    ipcRenderer.invoke('showItemInFolder', filePath),
  // ---- 历史文章与多格式文档解析 (.txt, .md, .pdf, .docx, .json, .csv) ----
  parseDocumentFile: (filePath: string) =>
    ipcRenderer.invoke('parse-document-file', filePath),
  pickDocumentFiles: () =>
    ipcRenderer.invoke('pick-document-files'),
  // ---- 商汤日日新 (SenseNova TokenPlan) & 智能视频配插图 ----
  sensenovaTestKey: (apiKey: string) =>
    ipcRenderer.invoke('sensenova-test-key', { apiKey }),
  sensenovaGenerateImage: (args: any) =>
    ipcRenderer.invoke('sensenova-generate-image', args),
  exportVideoWithOverlays: (args: any) =>
    ipcRenderer.invoke('export-video-with-overlays', args),
  // v0.7.11：Canvas 预合成叠加层（圆角/星标/光晕/缩放），返回恒定尺寸帧序列
  prepareOverlayFrames: (args: { imagePath: string; borderStyle: string; boxWidth: number; mode: string }) =>
    ipcRenderer.invoke('prepare-overlay-frames', args),
  onExportVideoProgress: (cb: (data: { currentTimeSec: number }) => void) => {
    const listener = (_e: any, data: any) => cb(data);
    ipcRenderer.on('export-video-progress', listener);
    return () => ipcRenderer.removeListener('export-video-progress', listener);
  },
  // ---- 剪映草稿工程导出 (v0.7.26) ----
  illustratorDetectJianying: (): Promise<{ installed: boolean; draftRootPath: string | null }> =>
    ipcRenderer.invoke('illustrator-detect-jianying'),
  illustratorExportJianying: (args: {
    draftDirName?: string;
    draftContent: any;
    draftMeta: any;
    customRootPath?: string;
  }): Promise<{ ok: boolean; draftPath?: string; error?: string }> =>
    ipcRenderer.invoke('illustrator-export-jianying', args),
  illustratorOpenFolder: (folderPath: string): Promise<boolean> =>
    ipcRenderer.invoke('illustrator-open-folder', folderPath),
  illustratorRenderFramedImages: (args: {
    items: Array<{ id: string; imagePath: string; boxWidth?: number }>;
    borderStyle: string;
  }): Promise<{ ok: boolean; framedPaths: Record<string, string>; error?: string }> =>
    ipcRenderer.invoke('illustrator-render-framed-images', args),
  // ---- 后台保活 / 防休眠 (PowerSaveBlocker) ----
  preventAppSuspension: (enable: boolean): Promise<{ ok: boolean; active?: boolean; error?: string }> =>
    ipcRenderer.invoke('prevent-app-suspension', { enable }),
};

contextBridge.exposeInMainWorld('JaygoAPI', api);
