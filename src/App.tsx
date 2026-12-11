import { useEffect, useState, useRef, lazy, Suspense, type ReactNode } from 'react';
import { useStore, type Tab } from './store';
import { evaluateCredentialStatus } from './lib/credentialStatus';
import { api } from './lib/ipc';
import BrandLogo from './components/BrandLogo';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Users, MessageSquarePlus } from 'lucide-react';
import { getWorkflowProjects } from './lib/workflowStorage';
import { isCronMatch } from './lib/cronHelper';
import { executeWorkflowProject } from './lib/workflowRunner';
import type { WorkflowProject } from './lib/workflowTypes';

// 路由级按需懒加载：大幅缩减冷启动首屏 JS 包体，各重型工作台在首次切换时才解析加载
const Clone = lazy(() => import('./components/Clone'));
const Voices = lazy(() => import('./components/Voices'));
const Synthesize = lazy(() => import('./components/Synthesize'));
const Library = lazy(() => import('./components/Library'));
const Settings = lazy(() => import('./components/Settings'));
const Transcribe = lazy(() => import('./components/Transcribe'));
const AvatarStudio = lazy(() => import('./components/AvatarStudio'));
const MediaExtractor = lazy(() => import('./components/MediaExtractor'));
const VideoIllustrator = lazy(() => import('./components/VideoIllustrator'));
const TalkEditor = lazy(() => import('./components/TalkEditor'));
const ScriptStudio = lazy(() => import('./components/ScriptStudio').then((m) => ({ default: m.ScriptStudio })));
const WorkflowStudio = lazy(() => import('./components/WorkflowStudio').then((m) => ({ default: m.WorkflowStudio })));
const ModelHubModal = lazy(() => import('./components/ModelHubModal').then((m) => ({ default: m.ModelHubModal })));
const ChangelogModal = lazy(() => import('./components/ChangelogModal').then((m) => ({ default: m.ChangelogModal })));
const CommunityModal = lazy(() => import('./components/CommunityModal').then((m) => ({ default: m.CommunityModal })));
const FeedbackModal = lazy(() => import('./components/FeedbackModal').then((m) => ({ default: m.FeedbackModal })));

function ModuleLoadingFallback() {
  return (
    <div className="h-full w-full flex flex-col items-center justify-center gap-2.5 text-zinc-400 text-xs select-none">
      <span className="inline-block h-5 w-5 rounded-full border-2 border-blue-500/30 border-t-blue-500 animate-spin" />
      <span>正在按需加载模块…</span>
    </div>
  );
}

const Icon = {
  script: (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
    </svg>
  ),
  talkEditor: (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="6" cy="6" r="3" />
      <circle cx="6" cy="18" r="3" />
      <line x1="20" y1="4" x2="8.12" y2="15.88" />
      <line x1="14.47" y1="14.48" x2="20" y2="20" />
      <line x1="8.12" y1="8.12" x2="12" y2="12" />
    </svg>
  ),
  workflow: (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <path d="M10 6.5h4" />
      <path d="M17.5 10v4" />
      <path d="M14 17.5H10" />
    </svg>
  ),
  synth: (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="10" />
      <polygon points="10 8 16 12 10 16 10 8" fill="currentColor" />
    </svg>
  ),
  clone: (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
      <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
      <line x1="12" x2="12" y1="19" y2="22" />
    </svg>
  ),
  voices: (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  ),
  library: (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 18V5l12-2v13" />
      <circle cx="6" cy="18" r="3" />
      <circle cx="18" cy="16" r="3" />
    </svg>
  ),
  transcribe: (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <polyline points="14 2 14 8 20 8" />
      <line x1="16" y1="13" x2="8" y2="13" />
      <line x1="16" y1="17" x2="8" y2="17" />
      <line x1="10" y1="9" x2="8" y2="9" />
    </svg>
  ),
  extractor: (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z" />
    </svg>
  ),
  avatar: (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2" y="3" width="20" height="14" rx="2" />
      <line x1="8" y1="21" x2="16" y2="21" />
      <line x1="12" y1="17" x2="12" y2="21" />
      <polygon points="10 8 16 11.5 10 15 10 8" fill="currentColor" />
    </svg>
  ),
  illustrator: (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
      <circle cx="8.5" cy="8.5" r="1.5" />
      <polyline points="21 15 16 10 5 21" />
    </svg>
  ),
  settings: (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  ),
};

interface NavItem {
  key: Tab;
  label: string;
  icon: JSX.Element;
}

const NAV_GROUPS: { title: string; items: NavItem[] }[] = [
  {
    title: '声音制作',
    items: [
      { key: 'synth', label: '文字转语音', icon: Icon.synth },
      { key: 'clone', label: '声音克隆', icon: Icon.clone },
      { key: 'voices', label: '我的音色', icon: Icon.voices },
    ],
  },
  {
    title: '内容创作',
    items: [
      { key: 'script', label: 'AI 文案工坊', icon: Icon.script },
      { key: 'talkEditor', label: 'AI 口播剪辑', icon: Icon.talkEditor },
      { key: 'workflow', label: '自动化流水线', icon: Icon.workflow },
      { key: 'avatar', label: '数字人口播', icon: Icon.avatar },
      { key: 'illustrator', label: 'AI 视频配图', icon: Icon.illustrator },
      { key: 'extractor', label: '无水印下载', icon: Icon.extractor },
      { key: 'transcribe', label: '音视频转文字', icon: Icon.transcribe },
    ],
  },
  {
    title: '素材管理',
    items: [
      { key: 'library', label: '音频素材库', icon: Icon.library },
    ],
  },
];

const TAB_BREADCRUMBS: Record<Tab, { group: string; label: string }> = {
  synth: { group: '声音制作', label: '文字转语音' },
  clone: { group: '声音制作', label: '声音克隆' },
  voices: { group: '声音制作', label: '我的音色' },
  script: { group: '内容创作', label: 'AI 文案工坊' },
  talkEditor: { group: '内容创作', label: 'AI 口播剪辑' },
  workflow: { group: '内容创作', label: '自动化流水线' },
  avatar: { group: '内容创作', label: '数字人口播' },
  illustrator: { group: '内容创作', label: 'AI 视频配图' },
  extractor: { group: '内容创作', label: '无水印下载' },
  transcribe: { group: '内容创作', label: '音视频转文字' },
  library: { group: '素材管理', label: '音频素材库' },
  settings: { group: '系统管理', label: '设置' },
};

// 左下角三合一系统状态胶囊
function SystemStatusCapsule() {
  const {
    hasKey,
    modelHubSettings,
    settings,
    balance,
    refreshBalance,
    appVersion,
    update,
    checkUpdates,
    downloadUpdate,
    quitInstallUpdate,
    setChangelogOpen,
    setTab,
  } = useStore();
  const credStatus = evaluateCredentialStatus({
    hasVolcSpeechKey: hasKey,
    modelHubSettings,
    settings,
  });
  const dotClass =
    credStatus.capsuleTone === 'emerald'
      ? 'bg-emerald-500 shadow-xs shadow-emerald-500/50'
      : credStatus.capsuleTone === 'blue'
      ? 'bg-blue-500 shadow-xs shadow-blue-500/50'
      : 'bg-rose-400 animate-ping';
  const popoverBadgeClass =
    credStatus.capsuleTone === 'emerald'
      ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400'
      : credStatus.capsuleTone === 'blue'
      ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400'
      : 'bg-rose-50 dark:bg-rose-950/60 text-rose-500';
  const [openDetail, setOpenDetail] = useState(false);
  const capsuleRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    refreshBalance();
    const t = setInterval(() => refreshBalance(), 60000);
    return () => clearInterval(t);
  }, [refreshBalance]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (capsuleRef.current && !capsuleRef.current.contains(e.target as Node)) {
        setOpenDetail(false);
      }
    };
    window.addEventListener('click', handleOutside);
    return () => window.removeEventListener('click', handleOutside);
  }, []);

  const hasNewVer = Boolean(update.available && update.available.version !== appVersion);

  return (
    <div className="relative" ref={capsuleRef}>
      {/* 胶囊主条 */}
      <div
        onClick={() => setOpenDetail(!openDetail)}
        className={`flex items-center justify-between h-8 px-2.5 rounded-lg border text-[11.5px] cursor-pointer transition select-none ${
          openDetail
            ? 'border-blue-500 bg-blue-50/50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400'
            : 'border-zinc-200/80 dark:border-zinc-800/80 bg-white/80 dark:bg-[#151518]/90 text-zinc-600 dark:text-zinc-400 hover:border-zinc-300 dark:hover:border-zinc-700'
        }`}
        title="点击查看连接、凭据与账户余额明细"
      >
        {/* 左侧：连接状态灯 */}
        <div className="flex items-center gap-1.5 min-w-0">
          <span className={`inline-block h-2 w-2 rounded-full shrink-0 ${dotClass}`} />
          <span className="font-medium truncate text-zinc-800 dark:text-zinc-200">
            {balance ? `¥${balance.available.toFixed(2)}` : credStatus.capsuleLabel}
          </span>
        </div>

        {/* 右侧：版本或升级小红点 */}
        <div className="flex items-center gap-1 shrink-0 font-mono text-[11px] text-zinc-400">
          {hasNewVer ? (
            <span className="inline-flex items-center px-1.5 py-0.2 rounded-full text-[10px] font-semibold bg-blue-600 text-white animate-pulse">
              更新 v{update.available?.version}
            </span>
          ) : update.checking ? (
            <span className="text-[10px] text-blue-500 animate-pulse">检查中…</span>
          ) : (
            <span>v{appVersion || '0.7.63'}</span>
          )}
        </div>
      </div>

      {/* 悬浮明细气泡卡片 */}
      {openDetail && (
        <div className="absolute bottom-10 left-0 w-64 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#18181c] p-3.5 shadow-xl shadow-black/10 z-50 animate-fade-in text-xs space-y-3">
          <div className="flex items-center justify-between pb-2 border-b border-zinc-100 dark:border-zinc-800">
            <span className="font-semibold text-zinc-900 dark:text-zinc-100">系统状态监视</span>
            <span className={`px-1.5 py-0.5 rounded text-[10px] ${popoverBadgeClass}`}>
              {credStatus.popoverBadge}
            </span>
          </div>

          {/* 凭据明细：大模型中心 vs 火山语音 Key */}
          <div className="space-y-1.5 text-[11.5px] pb-2 border-b border-zinc-100 dark:border-zinc-800">
            <div className="flex items-center justify-between gap-2">
              <span className="text-zinc-500 dark:text-zinc-400">大模型中心:</span>
              {credStatus.modelHubReadyCount > 0 ? (
                <span className="font-medium text-emerald-600 dark:text-emerald-400 truncate">
                  已就绪 {credStatus.modelHubReadyCount} 个
                </span>
              ) : (
                <span className="text-zinc-400">未配置</span>
              )}
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-zinc-500 dark:text-zinc-400">火山语音 Key:</span>
              {hasKey ? (
                <span className="font-medium text-emerald-600 dark:text-emerald-400">已配置</span>
              ) : (
                <span className="text-amber-600 dark:text-amber-400">未配置 (语音/转录用)</span>
              )}
            </div>
            {(!hasKey || credStatus.modelHubReadyCount === 0) && (
              <div className="flex justify-end pt-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setOpenDetail(false);
                    setTab('settings');
                  }}
                  className="text-[11px] text-blue-600 dark:text-blue-400 hover:underline cursor-pointer font-medium"
                >
                  前往凭据设置 →
                </button>
              </div>
            )}
          </div>

          {/* 余额详情 */}
          <div className="space-y-1.5 font-mono text-[11.5px]">
            <div className="flex justify-between text-zinc-500 dark:text-zinc-400">
              <span>可用余额:</span>
              <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                {balance ? `¥${balance.available.toFixed(2)}` : '--'}
              </span>
            </div>
            <div className="flex justify-between text-zinc-400">
              <span>现金账户:</span>
              <span>{balance ? `¥${balance.cash.toFixed(2)}` : '--'}</span>
            </div>
            <div className="flex justify-between text-zinc-400">
              <span>欠费金额:</span>
              <span className={balance && balance.arrears > 0 ? 'text-rose-500' : ''}>
                {balance ? `¥${balance.arrears.toFixed(2)}` : '--'}
              </span>
            </div>
          </div>

          {/* 版本与升级 */}
          <div className="pt-2 border-t border-zinc-100 dark:border-zinc-800 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-zinc-500 dark:text-zinc-400 font-mono text-[11px]">
                当前版本：v{appVersion || '0.7.63'}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => checkUpdates()}
                  disabled={update.checking}
                  className="text-blue-600 dark:text-blue-400 hover:underline text-[11px] cursor-pointer"
                >
                  {update.checking ? '检查中…' : update.notAvailable ? '重新检查' : '检查更新'}
                </button>
                <span className="text-zinc-300 dark:text-zinc-700 text-[10px]">|</span>
                <button
                  type="button"
                  onClick={() => {
                    setOpenDetail(false);
                    setChangelogOpen(true);
                  }}
                  className="text-purple-600 dark:text-purple-400 hover:underline text-[11px] cursor-pointer font-medium"
                  title="查看完整版本更新时间线与历史日志"
                >
                  更新日志
                </button>
              </div>
            </div>

            {hasNewVer && (
              <div className="pt-2 border-t border-dashed border-zinc-200 dark:border-zinc-800 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-blue-600 dark:text-blue-400 flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-blue-500 animate-ping" />
                    发现新版本：v{update.available?.version}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setOpenDetail(false);
                      setChangelogOpen(true);
                    }}
                    className="text-[11px] text-purple-600 dark:text-purple-400 hover:underline cursor-pointer font-medium"
                  >
                    查看详情 →
                  </button>
                </div>

                {/* 简要更新要点预览卡片 */}
                <div className="text-[10.5px] text-zinc-600 dark:text-zinc-300 bg-blue-50/60 dark:bg-blue-950/40 p-2 rounded-lg border border-blue-100/80 dark:border-blue-900/60 leading-relaxed max-h-20 overflow-y-auto">
                  {typeof update.available?.releaseNotes === 'string' && update.available.releaseNotes.trim() ? (
                    <div className="whitespace-pre-line line-clamp-3">
                      {update.available.releaseNotes.trim()}
                    </div>
                  ) : (
                    <span>点击右上角“查看详情”可浏览本次完整版本更新说明。</span>
                  )}
                </div>

                <div className="flex items-center justify-between pt-0.5">
                  <span className="text-[10px] text-zinc-400">升级前可确认更新详情</span>
                  {update.downloaded ? (
                    <button
                      type="button"
                      onClick={quitInstallUpdate}
                      className="px-2.5 py-1 rounded bg-emerald-600 text-white text-[11px] font-medium hover:bg-emerald-700 transition cursor-pointer flex items-center gap-1 shadow-xs"
                    >
                      重启完成升级
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={downloadUpdate}
                      className="px-2.5 py-1 rounded bg-blue-600 text-white text-[11px] font-medium hover:bg-blue-700 transition cursor-pointer flex items-center gap-1 shadow-xs"
                    >
                      {update.progress > 0 ? `下载中 ${Math.round(update.progress)}%` : `立即下载 v${update.available?.version}`}
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
          {update.error && (
            <div className="text-[10.5px] text-rose-500 pt-1 leading-normal">
              {update.error}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function App() {
  const {
    settings,
    tab,
    toast,
    theme,
    init,
    setTab,
    toggleTheme,
    setSynth,
    showToast,
    sidebarCollapsed,
    toggleSidebarCollapsed,
    modelHubSettings,
    setModelHubSettings,
    setPendingSynthText,
    setPendingAvatarText,
    setPendingIllustrator,
    changelogOpen,
    setChangelogOpen,
  } = useStore();
  const [visitedTabs, setVisitedTabs] = useState<Set<Tab>>(() => new Set([tab]));
  const [tabResetKeys, setTabResetKeys] = useState<Partial<Record<Tab, number>>>({});
  const [modelHubOpen, setModelHubOpen] = useState(false);
  const [communityOpen, setCommunityOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);

  const renderTabPane = (tabKey: Tab, layout: 'scroll' | 'flex', content: ReactNode) => {
    if (!visitedTabs.has(tabKey)) return null;
    const isActive = tab === tabKey;
    const meta = TAB_BREADCRUMBS[tabKey];
    const cls = layout === 'scroll'
      ? `h-full overflow-y-auto ${isActive ? 'block' : 'hidden'}`
      : `h-full ${isActive ? 'flex flex-col' : 'hidden'}`;
    return (
      <div className={cls}>
        <ErrorBoundary
          key={tabResetKeys[tabKey] || 0}
          fallbackTitle={`「${meta?.label || tabKey}」模块遇到渲染异常`}
          onReset={() =>
            setTabResetKeys((prev) => ({
              ...prev,
              [tabKey]: (prev[tabKey] || 0) + 1,
            }))
          }
        >
          <Suspense fallback={<ModuleLoadingFallback />}>{content}</Suspense>
        </ErrorBoundary>
      </div>
    );
  };

  useEffect(() => {
    setVisitedTabs((prev) => {
      if (prev.has(tab)) return prev;
      const next = new Set(prev);
      next.add(tab);
      return next;
    });
  }, [tab]);

  useEffect(() => {
    init();
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        toggleSidebarCollapsed();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [toggleSidebarCollapsed]);

  useEffect(() => {
    const off = api.onSynthProgress((p) => {
      setSynth({ active: p.stage !== 'done', pct: p.pct, stage: p.stage });
      if (p.stage === 'done') {
        showToast('合成完成，可试听 / 下载', 'ok');
      }
    });
    return off;
  }, []);

  useEffect(() => {
    if (!api?.onNavigateTab) return;
    const off = api.onNavigateTab((targetTab: any) => {
      if (targetTab) {
        setTab(targetTab as Tab);
      }
    });
    return off;
  }, [setTab]);

  // 全局常驻自动化工作流定时守护引擎 (无需点开页面，应用开启后台每 20 秒准时自检调度)
  const lastRunMinuteRef = useRef<Record<string, string>>({});
  const isWorkflowRunningRef = useRef<boolean>(false);

  useEffect(() => {
    const checkGlobalWorkflowSchedule = async () => {
      if (isWorkflowRunningRef.current) return;
      const now = new Date();
      const minuteKey = `${now.getFullYear()}_${now.getMonth()}_${now.getDate()}_${now.getHours()}_${now.getMinutes()}`;

      let projects: WorkflowProject[] = [];
      try {
        projects = getWorkflowProjects();
      } catch (_) {
        return;
      }

      const enabledProjects = projects.filter((p) => p.enabled);
      for (const proj of enabledProjects) {
        const triggerNode = proj.nodes.find((n) => n.type === 'trigger' && n.enabled);
        if (!triggerNode) continue;

        const config = triggerNode.config as any;
        if (config?.mode !== 'cron' || !config?.cronExpression) continue;

        if (isCronMatch(config.cronExpression, now)) {
          const runKey = `${proj.id}_${minuteKey}`;
          if (lastRunMinuteRef.current[runKey]) continue;
          lastRunMinuteRef.current[runKey] = new Date().toISOString();

          isWorkflowRunningRef.current = true;
          showToast(`⏱️【定时调度触发】工作流「${proj.name}」已开始后台运行！`, 'ok');

          try {
            await api?.showNotification?.({
              title: `⏱️ 定时流水线触发`,
              body: `工作流【${proj.name}】已准时开始执行...`,
              tab: 'workflow',
            });
          } catch (_) {}

          window.dispatchEvent(
            new CustomEvent('jaygo-workflow-run-start', { detail: { projectId: proj.id } })
          );

          try {
            await api?.preventAppSuspension?.(true);
            const res = await executeWorkflowProject(
              proj,
              modelHubSettings,
              (log) => {
                window.dispatchEvent(
                  new CustomEvent('jaygo-workflow-run-log', {
                    detail: { projectId: proj.id, log },
                  })
                );
              },
              (pct, msg) => {
                window.dispatchEvent(
                  new CustomEvent('jaygo-workflow-run-progress', {
                    detail: { projectId: proj.id, pct, msg },
                  })
                );
              }
            );

            showToast(`定时工作流【${proj.name}】全流程执行圆满完成！`, 'ok');
            window.dispatchEvent(
              new CustomEvent('jaygo-workflow-run-end', {
                detail: { projectId: proj.id, status: 'success', result: res },
              })
            );
          } catch (err: any) {
            showToast(`定时工作流【${proj.name}】执行中断: ${err.message}`, 'err');
            window.dispatchEvent(
              new CustomEvent('jaygo-workflow-run-end', {
                detail: { projectId: proj.id, status: 'failed', error: err.message },
              })
            );
          } finally {
            try { await api?.preventAppSuspension?.(false); } catch (_) {}
            isWorkflowRunningRef.current = false;
          }
          break;
        }
      }
    };

    const timer = setInterval(checkGlobalWorkflowSchedule, 20000);
    return () => clearInterval(timer);
  }, [modelHubSettings, showToast]);

  if (!api) {
    return (
      <div className="relative h-full w-full overflow-hidden">
        <div className="app-bg" />
        <div className="relative z-10 flex h-full items-center justify-center p-8">
          <div className="glass max-w-md p-6 text-center">
            <div className="text-lg font-semibold text-rose-600">预加载脚本未生效</div>
            <p className="mt-2 text-sm leading-relaxed text-zinc-600">
              渲染进程未检测到 <code className="text-zinc-800">window.JaygoAPI</code>。
              请确认是通过桌面快捷方式启动，必要时重新安装。
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="relative h-full w-full overflow-hidden flex flex-col bg-[#fafafa] dark:bg-[#0b0c10] text-zinc-900 dark:text-zinc-100 transition-colors duration-200">
      <div className="app-bg" />

      {/* ---- 自绘顶栏：集成折叠开关、动态智能面包屑与窗口操作 ---- */}
      <div className="titlebar relative z-20">
        <div className="flex items-center gap-2.5 text-[12px] text-zinc-600 dark:text-zinc-400 font-medium select-none">
          {/* 折叠/展开侧边栏按钮 */}
          <button
            type="button"
            className="titlebar-btn !w-7 !h-7 !p-0 rounded-md text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-200/70 dark:hover:bg-zinc-800/70 transition"
            title={sidebarCollapsed ? '展开侧边栏 (Ctrl+B)' : '收起侧边栏 (Ctrl+B)'}
            onClick={toggleSidebarCollapsed}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
              <line x1="9" y1="3" x2="9" y2="21" />
              {sidebarCollapsed ? (
                <polyline points="13 9 16 12 13 15" />
              ) : (
                <polyline points="7 9 4 12 7 15" />
              )}
            </svg>
          </button>

          {/* 当侧边栏折叠时：顶栏平滑淡入 Mini Logo 与品牌标识，保持品牌感知 */}
          {sidebarCollapsed && (
            <div className="flex items-center gap-2">
              <BrandLogo size={18} />
              <span className="font-semibold text-zinc-900 dark:text-white text-[12px]">Jaygo AU</span>
              <span className="text-zinc-300 dark:text-zinc-700">/</span>
            </div>
          )}

          {/* 页面动态智能面包屑导航（消除顶栏重复 Logo，清晰标示当前模块） */}
          {TAB_BREADCRUMBS[tab] && (
            <div className="flex items-center gap-1.5 text-[11.5px]">
              <span className="text-zinc-400 dark:text-zinc-500">{TAB_BREADCRUMBS[tab].group}</span>
              <span className="text-zinc-300 dark:text-zinc-700 text-[10px]">›</span>
              <span className="text-zinc-800 dark:text-zinc-200 font-semibold">{TAB_BREADCRUMBS[tab].label}</span>
            </div>
          )}
        </div>

        {/* 顶部导航栏中央：当处于「AI 文案工坊」时，优雅呈现极简 3 步出片向导流程（完全消除工作区挤压） */}
        {tab === 'script' && (
          <div className="hidden md:flex items-center gap-2 px-3 py-0.5 rounded-full bg-blue-50/80 dark:bg-blue-950/40 border border-blue-200/70 dark:border-blue-900/60 text-[11px] text-zinc-600 dark:text-zinc-300 select-none shadow-2xs pointer-events-none">
            <span className="font-bold text-blue-600 dark:text-blue-400 flex items-center gap-1">
              <span>💡</span> 极简3步出片:
            </span>
            <span className="font-medium text-zinc-800 dark:text-zinc-200">1. 选风格</span>
            <span className="text-zinc-300 dark:text-zinc-600 text-[10px]">➔</span>
            <span className="font-medium text-zinc-800 dark:text-zinc-200">2. 聊灵感写稿</span>
            <span className="text-zinc-300 dark:text-zinc-600 text-[10px]">➔</span>
            <span className="font-medium text-zinc-800 dark:text-zinc-200">3. 确认推往出片</span>
          </div>
        )}

        <div className="flex">
          <button className="titlebar-btn" title="最小化" onClick={() => api.windowMinimize()}>
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
              <path d="M0 5h10" stroke="currentColor" strokeWidth="1.2" />
            </svg>
          </button>
          <button className="titlebar-btn" title="最大化" onClick={() => api.windowToggleMaximize()}>
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
              <rect x="0.5" y="0.5" width="9" height="9" stroke="currentColor" strokeWidth="1.2" />
            </svg>
          </button>
          <button className="titlebar-btn close" title="关闭" onClick={() => api.windowClose()}>
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
              <path d="M0 0l10 10M10 0L0 10" stroke="currentColor" strokeWidth="1.2" />
            </svg>
          </button>
        </div>
      </div>

      <div className="relative z-10 flex flex-1 min-h-0">
        {/* 现代侧边栏（支持平滑收起展开） */}
        <aside className={`rail ${sidebarCollapsed ? 'rail-collapsed' : ''} flex flex-col justify-between`}>
          {/* 上部：品牌展厅与核心创作导航 */}
          <div className="flex flex-col overflow-y-auto no-scrollbar">
            {/* 侧边栏专属品牌展厅卡片（消除顶栏重复，恢复饱满视觉锚点） */}
            <div className="px-1.5 pt-1 pb-3 mb-2 border-b border-zinc-200/70 dark:border-zinc-800/80">
              <BrandLogo size={28} showText={true} subtext="AI 自媒体创作工作台" />
            </div>

            {/* 核心创作导航 */}
            <div className="flex flex-col gap-1">
              {NAV_GROUPS.map((group) => (
                <div key={group.title} className="flex flex-col gap-0.5 mb-2">
                  <div className="rail-group-title">
                    <span>{group.title}</span>
                  </div>
                  {group.items.map((n) => (
                    <div
                      key={n.key}
                      className={`rail-item ${tab === n.key ? 'rail-item-active' : ''}`}
                      onClick={() => setTab(n.key)}
                    >
                      {n.icon}
                      <span className="rail-tip">{n.label}</span>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </div>

          {/* 下部固定底座：深浅主题切换 + 现代化设置 + 三合一状态胶囊 */}
          <div className="flex flex-col gap-2 pt-3 border-t border-zinc-200/70 dark:border-zinc-800/80">
            {/* 一体化现代控制胶囊：设置 + 深浅主题切换 */}
            <div className="p-1 rounded-xl bg-zinc-100/90 dark:bg-[#181920]/90 border border-zinc-200/80 dark:border-zinc-800/80 flex items-center justify-between gap-1 shadow-2xs backdrop-blur-md">
              {/* 现代设置入口按钮 */}
              <button
                type="button"
                onClick={() => setTab('settings')}
                className={`flex-1 flex items-center gap-2 h-8 px-2.5 rounded-lg text-xs font-medium transition-all cursor-pointer select-none ${
                  tab === 'settings'
                    ? 'bg-white dark:bg-zinc-800 text-blue-600 dark:text-blue-400 font-semibold shadow-xs'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-white/60 dark:hover:bg-zinc-800/50'
                }`}
                title="系统设置"
              >
                <span className={`transition-transform duration-300 ${tab === 'settings' ? 'rotate-45' : ''}`}>
                  {Icon.settings}
                </span>
                <span className="truncate">设置</span>
              </button>

              <div className="w-[1px] h-4 bg-zinc-300/70 dark:bg-zinc-700/70 my-auto shrink-0 opacity-60" />

              {/* 暗黑/浅色模式切换微动效按键 */}
              <button
                type="button"
                onClick={toggleTheme}
                className="h-8 w-8 rounded-lg flex items-center justify-center text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-white/70 dark:hover:bg-zinc-800/70 transition-all cursor-pointer shrink-0 active:scale-95"
                title={theme === 'dark' ? '切换到浅色模式' : '切换到深色模式'}
              >
                {theme === 'dark' ? (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="transition-transform hover:rotate-45">
                    <circle cx="12" cy="12" r="5" />
                    <line x1="12" y1="1" x2="12" y2="3" />
                    <line x1="12" y1="21" x2="12" y2="23" />
                    <line x1="4.22" y1="4.22" x2="5.64" y2="5.64" />
                    <line x1="18.36" y1="18.36" x2="19.78" y2="19.78" />
                    <line x1="1" y1="12" x2="3" y2="12" />
                    <line x1="21" y1="12" x2="23" y2="12" />
                    <line x1="4.22" y1="19.78" x2="5.64" y2="18.36" />
                    <line x1="18.36" y1="5.64" x2="19.78" y2="4.22" />
                  </svg>
                ) : (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="transition-transform hover:-rotate-12">
                    <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
                  </svg>
                )}
              </button>
            </div>

            {/* 交流群与反馈中心入口 */}
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => setCommunityOpen(true)}
                className="flex items-center justify-center gap-1.5 h-8 px-2 rounded-xl text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:text-emerald-600 dark:hover:text-emerald-400 bg-zinc-100/90 dark:bg-[#181920]/90 hover:bg-emerald-500/10 dark:hover:bg-emerald-500/10 border border-zinc-200/80 dark:border-zinc-800/80 hover:border-emerald-500/30 transition-all cursor-pointer shadow-2xs select-none active:scale-98"
                title="微信扫码交流 / 添加作者微信"
              >
                <Users className="w-3.5 h-3.5 text-emerald-500" />
                <span>交流群</span>
              </button>

              <button
                type="button"
                onClick={() => setFeedbackOpen(true)}
                className="flex items-center justify-center gap-1.5 h-8 px-2 rounded-xl text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:text-blue-600 dark:hover:text-blue-400 bg-zinc-100/90 dark:bg-[#181920]/90 hover:bg-blue-500/10 dark:hover:bg-blue-500/10 border border-zinc-200/80 dark:border-zinc-800/80 hover:border-blue-500/30 transition-all cursor-pointer shadow-2xs select-none active:scale-98"
                title="遇到问题或有产品建议？点击向作者反馈"
              >
                <MessageSquarePlus className="w-3.5 h-3.5 text-blue-500" />
                <span>反馈</span>
              </button>
            </div>

            {/* 三合一状态监控胶囊 */}
            <SystemStatusCapsule />
          </div>
        </aside>

        {/* 主内容工作区画布（按需懒挂载 + Keep-Alive 虚拟栈，保留各模块文本输入、状态与后台任务） */}
        <main className="flex-1 min-w-0 overflow-hidden bg-white dark:bg-[#0c0c0e] border-l border-zinc-200/70 dark:border-zinc-800/80 transition-colors relative">
          {!settings ? (
            <div className="h-full flex items-center justify-center text-zinc-400 text-sm">加载中…</div>
          ) : (
            <div className="h-full relative">
              {renderTabPane('synth', 'scroll', <Synthesize />)}
              {renderTabPane('clone', 'scroll', <Clone />)}
              {renderTabPane('voices', 'scroll', <Voices />)}
              {renderTabPane('library', 'scroll', <Library />)}
              {renderTabPane('transcribe', 'scroll', <Transcribe />)}
              {renderTabPane('extractor', 'scroll', <MediaExtractor />)}
              {renderTabPane('avatar', 'flex', <AvatarStudio />)}
              {renderTabPane(
                'talkEditor',
                'flex',
                <TalkEditor
                  modelSettings={modelHubSettings}
                  onOpenModelHub={() => setModelHubOpen(true)}
                  onPushToIllustrator={(data) => {
                    setPendingIllustrator(data);
                    setTab('illustrator');
                  }}
                />
              )}
              {renderTabPane(
                'illustrator',
                'flex',
                <VideoIllustrator
                  modelSettings={modelHubSettings}
                  onUpdateModelHubSettings={setModelHubSettings}
                  onOpenModelHub={() => setModelHubOpen(true)}
                />
              )}
              {renderTabPane(
                'script',
                'flex',
                <ScriptStudio
                  modelSettings={modelHubSettings}
                  onUpdateModelHubSettings={setModelHubSettings}
                  onOpenModelHub={() => setModelHubOpen(true)}
                  onPushToSynth={(text, voiceId) => {
                    setPendingSynthText({ text, voiceId });
                    setTab('synth');
                  }}
                  onPushToAvatar={(text) => {
                    setPendingAvatarText(text);
                    setTab('avatar');
                  }}
                />
              )}
              {renderTabPane(
                'workflow',
                'flex',
                <WorkflowStudio
                  modelSettings={modelHubSettings}
                  onOpenModelHub={() => setModelHubOpen(true)}
                  onPushToIllustrator={(data) => {
                    setPendingIllustrator(data);
                    setTab('illustrator');
                  }}
                  onPushToSynth={(text, voiceId) => {
                    setPendingSynthText({ text, voiceId });
                    setTab('synth');
                  }}
                  onPushToAvatar={(text) => {
                    setPendingAvatarText(text);
                    setTab('avatar');
                  }}
                />
              )}
              {renderTabPane('settings', 'scroll', <Settings />)}
            </div>
          )}
        </main>
      </div>

      {/* 统一模型设置中心 Modal */}
      {modelHubOpen && (
        <Suspense fallback={null}>
          <ModelHubModal
            open={modelHubOpen}
            onClose={() => setModelHubOpen(false)}
            settings={modelHubSettings}
            onSave={(s) => setModelHubSettings(s)}
          />
        </Suspense>
      )}

      {/* 版本更新日志与时间线 Modal */}
      {changelogOpen && (
        <Suspense fallback={null}>
          <ChangelogModal
            open={changelogOpen}
            onClose={() => setChangelogOpen(false)}
          />
        </Suspense>
      )}

      {/* 微信 AI 探索交流群 Modal */}
      {communityOpen && (
        <Suspense fallback={null}>
          <CommunityModal
            open={communityOpen}
            onClose={() => setCommunityOpen(false)}
          />
        </Suspense>
      )}

      {/* 用户反馈中心 Modal */}
      {feedbackOpen && (
        <Suspense fallback={null}>
          <FeedbackModal
            open={feedbackOpen}
            onClose={() => setFeedbackOpen(false)}
          />
        </Suspense>
      )}

      {/* 悬浮 Toast */}
      {toast && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50">
          <div
            className={`px-4 py-2.5 rounded-xl text-[13px] font-medium shadow-2xl backdrop-blur-md transition-all ${
              toast.type === 'ok'
                ? 'bg-zinc-900/90 text-white border border-zinc-700/50'
                : toast.type === 'err'
                ? 'bg-rose-600/95 text-white shadow-rose-500/20'
                : 'bg-zinc-800/90 text-zinc-100 border border-zinc-700/50'
            }`}
          >
            {toast.msg}
          </div>
        </div>
      )}
    </div>
  );
}
