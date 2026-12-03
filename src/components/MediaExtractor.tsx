import React, { useState, useEffect, useRef } from 'react';
import { useStore } from '../store';
import { type ParsedMediaInfo } from '../types';

interface ExtractHistoryItem {
  id: string;
  media: ParsedMediaInfo;
  createdAt: number;
}

const STORAGE_KEY = 'jaygo_media_extract_history';

export default function MediaExtractor() {
  const { settings, patchSettings, refreshSettings, showToast, setTab, setPendingTranscribe } = useStore();
  const [inputText, setInputText] = useState('');
  const [loading, setLoading] = useState(false);
  const [currentMedia, setCurrentMedia] = useState<ParsedMediaInfo | null>(null);
  const [activeImageIndex, setActiveImageIndex] = useState<number>(0);
  const [downloadingType, setDownloadingType] = useState<'video' | 'audio' | 'image' | 'all-images' | 'transcribe' | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<number>(0);
  const [downloadProgressInfo, setDownloadProgressInfo] = useState<{ pct: number; detail?: string } | null>(null);
  const [biliCookieModalOpen, setBiliCookieModalOpen] = useState(false);
  const [biliCookieInput, setBiliCookieInput] = useState(settings?.bilibiliCookie || '');
  const [xhsModalOpen, setXhsModalOpen] = useState(false);
  const [xhsCookieInput, setXhsCookieInput] = useState(settings?.xhsCookie || '');
  const [xhsLoggingIn, setXhsLoggingIn] = useState(false);
  const [lastSavedPath, setLastSavedPath] = useState<string | null>(null);
  const [extractError, setExtractError] = useState<string | null>(null);
  const [isXhsAuthError, setIsXhsAuthError] = useState(false);
  const [history, setHistory] = useState<ExtractHistoryItem[]>([]);

  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);

  const [selectedResolutionId, setSelectedResolutionId] = useState<string | null>(null);
  const [useRawOriginal, setUseRawOriginal] = useState<boolean>(true);

  // 监听后端流式下载与 FFmpeg 混流实时进度
  useEffect(() => {
    if ((window as any).JaygoAPI?.onDownloadMediaProgress) {
      const unsub = (window as any).JaygoAPI.onDownloadMediaProgress(
        (data: { stage: string; pct: number; detail?: string }) => {
          setDownloadProgress(data.pct);
          setDownloadProgressInfo(data);
        }
      );
      return unsub;
    }
  }, []);

  // 从本地存储加载历史解析记录
  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        setHistory(JSON.parse(saved));
      }
    } catch {}
  }, []);

  const saveHistory = (item: ParsedMediaInfo) => {
    try {
      const newItem: ExtractHistoryItem = {
        id: Date.now().toString(),
        media: item,
        createdAt: Date.now(),
      };
      const filtered = history.filter((h) => h.media.originalUrl !== item.originalUrl);
      const updated = [newItem, ...filtered].slice(0, 20);
      setHistory(updated);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
    } catch {}
  };

  const removeHistoryItem = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const updated = history.filter((h) => h.id !== id);
    setHistory(updated);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
    } catch {}
    showToast('已从历史记录中移除', 'info');
  };

  const clearHistory = () => {
    setHistory([]);
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {}
    showToast('解析历史已清空', 'info');
  };

  // 粘贴剪贴板
  const handlePasteClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (!text) {
        showToast('剪贴板为空', 'info');
        return;
      }
      setInputText(text);
      showToast('已粘贴剪贴板内容', 'ok');
    } catch {
      showToast('读取剪贴板失败，请手动按 Ctrl+V 粘贴', 'err');
    }
  };

  // 执行解析
  const handleExtract = async (overrideText?: string) => {
    const raw = (overrideText ?? inputText).trim();
    if (!raw) {
      showToast('请先输入或粘贴短视频/媒体分享链接', 'err');
      return;
    }

    setLoading(true);
    setCurrentMedia(null);
    setActiveImageIndex(0);
    setLastSavedPath(null);
    setExtractError(null);
    setIsXhsAuthError(false);

    const timeoutPromise = new Promise<never>((_, reject) => {
      setTimeout(() => {
        reject(new Error('解析请求超时（超过 28 秒），目标服务器响应过慢或连接受阻，请检查网络或稍后重试'));
      }, 28000);
    });

    try {
      const res: ParsedMediaInfo = await Promise.race([
        (window as any).JaygoAPI.extractMedia(raw),
        timeoutPromise,
      ]);
      setCurrentMedia(res);
      const defaultRes = res.resolutions?.find((r) => r.isDefault)?.id || res.resolutions?.[0]?.id || null;
      setSelectedResolutionId(defaultRes);
      setActiveImageIndex(0);
      saveHistory(res);
      showToast(`成功解析来自「${res.platformName}」的作品！`, 'ok');
    } catch (err: any) {
      const rawMsg = err?.message || '解析失败，请检查链接或网络';
      const needsXhsLogin = rawMsg.includes('XHS_LOGIN_REQUIRED:');
      const cleanMsg = rawMsg.replace(/.*?XHS_LOGIN_REQUIRED:\s*/, '');
      setIsXhsAuthError(needsXhsLogin);
      setExtractError(cleanMsg);
      showToast(cleanMsg, 'err');
    } finally {
      setLoading(false);
    }
  };

  // 一键打开小红书内置扫码登录窗口，登录成功后自动回填状态并重试解析当前链接
  const handleXhsQrLogin = async () => {
    if (xhsLoggingIn) return;
    setXhsLoggingIn(true);
    try {
      const res = await (window as any).JaygoAPI.openXhsLogin();
      if (res?.ok && res?.loggedIn) {
        await refreshSettings();
        setXhsModalOpen(false);
        setIsXhsAuthError(false);
        showToast(`小红书账号（${res.nickname || '已登录'}）授权成功！`, 'ok');
        if (inputText.trim()) {
          handleExtract(inputText);
        }
      } else if (res?.canceled) {
        showToast('已取消小红书扫码登录', 'info');
      }
    } catch (err: any) {
      showToast(`小红书扫码登录失败: ${err?.message || '未知错误'}`, 'err');
    } finally {
      setXhsLoggingIn(false);
    }
  };

  // 下载当前单张图片
  const handleDownloadImage = async (index: number) => {
    if (!currentMedia || !currentMedia.images || !currentMedia.images[index]) return;
    setDownloadingType('image');

    try {
      const pad = String(index + 1).padStart(2, '0');
      const safeTitle = (currentMedia.title || 'image').slice(0, 30);
      const activeImages = (useRawOriginal && currentMedia.rawImages && currentMedia.rawImages.length > 0)
        ? currentMedia.rawImages
        : currentMedia.images;
      const targetUrl = activeImages[index] || currentMedia.images[index];

      const res = await (window as any).JaygoAPI.downloadExtractedImage({
        imageUrl: targetUrl,
        fallbackUrl: currentMedia.images[index],
        defaultName: `${safeTitle}_${pad}`,
      });

      if (!res) return;
      setLastSavedPath(res.path);
      showToast(`第 ${index + 1} 张${useRawOriginal ? '超清无损原图' : '高清图片'}已保存到本地！`, 'ok');
    } catch (err: any) {
      showToast(`保存图片失败: ${err?.message || '未知错误'}`, 'err');
    } finally {
      setDownloadingType(null);
    }
  };

  // 一键批量保存全部图片到独立目录
  const handleDownloadAllImages = async () => {
    if (!currentMedia || !currentMedia.images || currentMedia.images.length === 0) return;
    setDownloadingType('all-images');

    try {
      const activeImages = (useRawOriginal && currentMedia.rawImages && currentMedia.rawImages.length > 0)
        ? currentMedia.rawImages
        : currentMedia.images;

      const res = await (window as any).JaygoAPI.downloadAllExtractedImages({
        images: activeImages,
        fallbackImages: currentMedia.images,
        title: currentMedia.title || 'images',
      });

      if (!res) return;
      setLastSavedPath(res.folderPath);
      showToast(`全部 ${res.count} 张${useRawOriginal ? '超清无损母带原图' : '高清图片'}已保存到文件夹！`, 'ok');
    } catch (err: any) {
      showToast(`批量保存失败: ${err?.message || '未知错误'}`, 'err');
    } finally {
      setDownloadingType(null);
    }
  };

  // 下载视频或音频（支持指定清晰度）
  const handleDownload = async (type: 'video' | 'audio') => {
    if (!currentMedia) return;
    setDownloadingType(type);
    setDownloadProgress(0);

    try {
      const activeResolution = currentMedia.resolutions?.find(
        (r) => (selectedResolutionId ? r.id === selectedResolutionId : r.isDefault)
      ) || currentMedia.resolutions?.[0];

      const res = await (window as any).JaygoAPI.downloadExtractedMedia({
        mediaInfo: currentMedia,
        type,
        selectedResolutionId: activeResolution?.id,
        selectedVideoUrl: activeResolution?.videoUrl,
        selectedAudioUrl: activeResolution?.audioUrl,
      });

      if (!res) {
        // 用户取消了保存对话框
        return;
      }

      setLastSavedPath(res.path);
      const sizeMb = (res.size / (1024 * 1024)).toFixed(1);
      const qualityTag = activeResolution && type === 'video' ? ` [${activeResolution.label}]` : '';
      showToast(`下载完成${qualityTag}！文件大小: ${sizeMb} MB`, 'ok');
    } catch (err: any) {
      showToast(`下载失败: ${err?.message || '未知错误'}`, 'err');
    } finally {
      setDownloadingType(null);
    }
  };

  // 一键发送到视音频转录
  const handleSendToTranscribe = async () => {
    if (!currentMedia) return;
    setDownloadingType('transcribe');

    try {
      showToast('正在提取音频并准备送入转录…', 'info');
      const res = await (window as any).JaygoAPI.extractMediaForTranscribe({
        mediaInfo: currentMedia,
      });

      // 将文件路径设置到全局待转录暂存，并自动切换到转录 Tab
      setPendingTranscribe({
        filePath: res.filePath,
        fileName: res.fileName,
        autoStart: true,
      });
      setTab('transcribe');
      showToast('已跳转到视音频转录，正在自动开启语音大模型识别！', 'ok');
    } catch (err: any) {
      showToast(`提取音频转录失败: ${err?.message || '未知错误'}`, 'err');
    } finally {
      setDownloadingType(null);
    }
  };

  // 在系统文件管理器中查看已下载的文件
  const handleShowInFolder = () => {
    if (lastSavedPath) {
      (window as any).JaygoAPI.showItemInFolder(lastSavedPath);
    }
  };

  // 复制文本
  const copyText = async (txt: string, label: string) => {
    try {
      await navigator.clipboard.writeText(txt);
      showToast(`已复制${label}`, 'ok');
    } catch {
      showToast('复制失败', 'err');
    }
  };

  return (
    <div className="w-full max-w-6xl mx-auto px-4 sm:px-6 py-6 animate-fade-in text-zinc-900 dark:text-zinc-100">
      {/* 头部标题与支持平台 */}
      <div className="pb-4 mb-6 border-b border-zinc-100 dark:border-zinc-800/80 flex flex-col gap-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-[17px] font-semibold text-zinc-900 dark:text-white leading-tight flex items-center gap-2">
              <span>⚡</span>
              <span>多平台短视频 / 媒体无水印提取</span>
            </h2>
            <p className="text-xs text-zinc-400 dark:text-zinc-500 mt-1 leading-normal">
              支持一键解析微信视频号、抖音、哔哩哔哩、快手、小红书与网络音视频直链 · 提取无水印原片 · 抽取 MP3 原声 · 直达文案转写
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0 self-start sm:self-center">
            <button
              type="button"
              onClick={() => {
                setXhsCookieInput(settings?.xhsCookie || '');
                setXhsModalOpen(true);
              }}
              className={`px-2.5 py-1 rounded-lg border transition flex items-center gap-1.5 cursor-pointer text-xs font-medium shadow-2xs ${
                settings?.xhsLoggedIn || settings?.xhsCookie
                  ? 'bg-emerald-50 hover:bg-emerald-100/80 dark:bg-emerald-950/40 dark:hover:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 border-emerald-200/80 dark:border-emerald-800/60'
                  : 'bg-rose-50 hover:bg-rose-100/80 dark:bg-rose-950/40 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-300 border-rose-200/80 dark:border-rose-800/60'
              }`}
              title="配置小红书扫码登录或 Cookie，解锁网页版及任意分享链接解析"
            >
              <span>📕</span>
              <span>
                小红书授权{' '}
                {settings?.xhsLoggedIn || settings?.xhsCookie
                  ? `(已登录${settings?.xhsNickname ? '·' + settings.xhsNickname : ''})`
                  : '(网页版推荐)'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                setBiliCookieInput(settings?.bilibiliCookie || '');
                setBiliCookieModalOpen(true);
              }}
              className="px-2.5 py-1 rounded-lg bg-pink-50 hover:bg-pink-100/80 dark:bg-pink-950/40 dark:hover:bg-pink-900/60 text-pink-700 dark:text-pink-300 border border-pink-200/80 dark:border-pink-800/60 transition flex items-center gap-1.5 cursor-pointer text-xs font-medium shadow-2xs"
              title="点击配置 B 站 Cookie / SESSDATA 解锁 1080P60 / 4K / 8K"
            >
              <span>⚙️</span>
              <span>B站画质设置 {settings?.bilibiliCookie ? '(已激活会员)' : '(免登录1080P)'}</span>
            </button>
          </div>
        </div>

        {/* 平台徽标集合 */}
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-medium pt-0.5">
          <span className="text-[11px] text-zinc-400 dark:text-zinc-500 mr-1 select-none font-normal">支持平台:</span>
          <span className="px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-800/60 font-medium flex items-center gap-1">
            🟢 微信视频号 (无水印)
          </span>
          <span className="px-2 py-0.5 rounded-md bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 border border-zinc-200/80 dark:border-zinc-700/80 flex items-center gap-1">
            🎵 抖音 (去水印)
          </span>
          <span className="px-2 py-0.5 rounded-md bg-pink-50 dark:bg-pink-950/40 text-pink-600 dark:text-pink-300 border border-pink-200/80 dark:border-pink-800/60 flex items-center gap-1">
            📺 哔哩哔哩 (B站)
          </span>
          <span className="px-2 py-0.5 rounded-md bg-orange-50 dark:bg-orange-950/40 text-orange-600 dark:text-orange-300 border border-orange-200/80 dark:border-orange-800/60 flex items-center gap-1">
            ⚡ 快手
          </span>
          <span className="px-2 py-0.5 rounded-md bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-300 border border-rose-200/80 dark:border-rose-800/60 flex items-center gap-1">
            📕 小红书
          </span>
          <span className="px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-300 border border-blue-200/80 dark:border-blue-800/60 flex items-center gap-1">
            🌐 网络直链
          </span>
        </div>
      </div>

      {/* 核心输入与解析卡片 */}
      <div className="rounded-2xl border border-zinc-200/90 dark:border-zinc-800/90 bg-white dark:bg-[#141418] p-5 shadow-xs mb-7">
        <div className="relative">
          <textarea
            rows={3}
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            placeholder="请在此粘贴任意带有短视频链接的分享文本或网页链接（例如：微信视频号 weixin.qq.com/sph/xxx、抖音分享口令、B站视频链接、快手、小红书或直链）…"
            className="w-full rounded-xl bg-zinc-50/80 dark:bg-[#0c0c0e] border border-zinc-200 dark:border-zinc-800 p-3.5 text-xs text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 dark:placeholder-zinc-600 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 transition resize-none"
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                handleExtract();
              }
            }}
          />

          {inputText && (
            <button
              onClick={() => setInputText('')}
              className="absolute top-2.5 right-2.5 p-1 rounded-md text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200 bg-zinc-200/60 dark:bg-zinc-800/60 text-xs transition"
              title="清空内容"
            >
              ✕
            </button>
          )}
        </div>

        <div className="mt-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handlePasteClipboard}
              className="px-3 py-1.5 rounded-lg text-xs font-medium bg-zinc-100 dark:bg-zinc-800/90 hover:bg-zinc-200/80 dark:hover:bg-zinc-700/80 text-zinc-700 dark:text-zinc-300 border border-zinc-200/80 dark:border-zinc-700/80 transition flex items-center gap-1.5 shadow-2xs"
            >
              <span>📋</span>
              <span>粘贴剪贴板</span>
            </button>

            {inputText && (
              <button
                type="button"
                onClick={() => setInputText('')}
                className="px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-500 hover:text-rose-500 transition"
              >
                清空
              </button>
            )}
          </div>

          <div className="flex items-center gap-3">
            <span className="text-[11px] text-zinc-400 hidden sm:inline">快捷键：Ctrl + Enter 立即解析</span>
            <button
              type="button"
              disabled={loading || !inputText.trim()}
              onClick={() => handleExtract()}
              className="px-5 py-2 rounded-xl text-xs font-semibold text-white bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed shadow-md shadow-blue-500/20 transition flex items-center gap-2"
            >
              {loading ? (
                <>
                  <span className="inline-block h-3.5 w-3.5 rounded-full border-2 border-white/30 border-t-white animate-spin" />
                  <span>正在深度解析…</span>
                </>
              ) : (
                <>
                  <span>🚀</span>
                  <span>立即提取</span>
                </>
              )}
            </button>
          </div>
        </div>

        {extractError && (
          <div className="mt-3.5 p-3 rounded-xl bg-rose-50/90 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 flex flex-wrap items-center justify-between gap-3 text-xs text-rose-600 dark:text-rose-300 animate-fade-in">
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <span className="shrink-0 text-sm">⚠️</span>
              <span className="font-medium break-words">{extractError}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {isXhsAuthError && (
                <>
                  <button
                    type="button"
                    disabled={xhsLoggingIn}
                    onClick={handleXhsQrLogin}
                    className="px-3 py-1 rounded-lg bg-gradient-to-r from-rose-500 to-pink-600 hover:from-rose-600 hover:to-pink-700 text-white text-xs font-semibold transition shadow-xs flex items-center gap-1 cursor-pointer disabled:opacity-60"
                  >
                    <span>📱</span>
                    <span>{xhsLoggingIn ? '等待扫码中…' : '一键扫码登录小红书'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setXhsCookieInput(settings?.xhsCookie || '');
                      setXhsModalOpen(true);
                    }}
                    className="px-2.5 py-1 rounded-lg bg-white dark:bg-zinc-900 border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950 text-xs font-medium transition cursor-pointer"
                  >
                    粘贴 Cookie
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => handleExtract()}
                className="shrink-0 px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-medium transition shadow-xs flex items-center gap-1 cursor-pointer"
              >
                <span>🔄</span>
                <span>重新解析</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 解析结果展示视窗 */}
      {currentMedia && (() => {
        const isImageNote = Boolean(
          currentMedia.mediaType === 'images' ||
          (!currentMedia.videoUrl && currentMedia.images && currentMedia.images.length > 0)
        );

        const activeResolution = currentMedia.resolutions?.find(
          (r) => (selectedResolutionId ? r.id === selectedResolutionId : r.isDefault)
        ) || currentMedia.resolutions?.[0];

        const activeVideoSrc = activeResolution?.videoUrl || currentMedia.videoUrl;
        const rawImageList = (useRawOriginal && currentMedia.rawImages && currentMedia.rawImages.length > 0)
          ? currentMedia.rawImages
          : currentMedia.images;
        const activeImageSrc = rawImageList?.[activeImageIndex] || currentMedia.images?.[activeImageIndex] || currentMedia.coverUrl;

        return (
          <div className="rounded-2xl border border-blue-100 dark:border-blue-950/80 bg-blue-50/20 dark:bg-blue-950/10 p-5 mb-8 shadow-xs animate-fade-in">
            <div className="flex items-center justify-between pb-3 mb-4 border-b border-zinc-200/60 dark:border-zinc-800/80">
              <div className="flex items-center gap-2">
                <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold text-white ${currentMedia.platform === 'weixin' ? 'bg-emerald-600' : 'bg-blue-600'}`}>
                  {currentMedia.platform === 'weixin' && <span>🟢</span>}
                  <span>{currentMedia.platformName}</span>
                </span>
                <span className={`px-2 py-0.5 rounded-md text-[11px] font-medium ${
                  isImageNote
                    ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-600 dark:text-rose-300 border border-rose-200/60 dark:border-rose-900/60'
                    : 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-300 border border-emerald-200/60 dark:border-emerald-900/60'
                }`}>
                  {isImageNote ? '📸 高清图文作品' : '🎬 高清短视频'}
                </span>
                {activeResolution && !isImageNote && (
                  <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-blue-100 dark:bg-blue-950/60 text-blue-600 dark:text-blue-300 border border-blue-200/60 dark:border-blue-800/60">
                    {activeResolution.label}
                  </span>
                )}
                <span className="text-xs text-zinc-500 dark:text-zinc-400">解析成功</span>
              </div>

              {lastSavedPath && (
                <div className="flex items-center gap-2">
                  <span className="text-xs text-emerald-600 dark:text-emerald-400 font-medium">✓ 已保存到本地</span>
                  <button
                    type="button"
                    onClick={handleShowInFolder}
                    className="px-2.5 py-1 rounded-lg text-xs font-medium bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-200 transition"
                  >
                    打开所在目录
                  </button>
                </div>
              )}
            </div>

            <div className="flex flex-col lg:flex-row gap-6">
              {/* 左侧：封面/媒体播放器/图集画廊预览 */}
              <div className="w-full lg:w-[380px] shrink-0 flex flex-col gap-3">
                <div className="rounded-xl overflow-hidden border border-zinc-200/80 dark:border-zinc-800 bg-black aspect-video flex items-center justify-center relative group select-none">
                  {!isImageNote && activeVideoSrc ? (
                    <video
                      ref={videoRef}
                      key={activeVideoSrc}
                      controls
                      poster={currentMedia.coverUrl}
                      src={activeVideoSrc}
                      onPlay={() => {
                        if (audioRef.current && audioRef.current.paused) {
                          audioRef.current.play().catch(() => {});
                        }
                      }}
                      onPause={() => {
                        if (audioRef.current && !audioRef.current.paused) {
                          audioRef.current.pause();
                        }
                      }}
                      onSeeking={() => {
                        if (audioRef.current && videoRef.current) {
                          audioRef.current.currentTime = videoRef.current.currentTime;
                        }
                      }}
                      onVolumeChange={() => {
                        if (audioRef.current && videoRef.current) {
                          audioRef.current.volume = videoRef.current.volume;
                          audioRef.current.muted = videoRef.current.muted;
                        }
                      }}
                      className="w-full h-full object-contain"
                    />
                  ) : isImageNote && currentMedia.images && currentMedia.images.length > 0 ? (
                    <>
                      <img
                        src={activeImageSrc}
                        alt={currentMedia.title}
                        className="w-full h-full object-contain"
                      />
                      {/* 图集序号指示角标 */}
                      <div className="absolute top-2.5 right-2.5 px-2 py-0.5 rounded-md bg-black/70 backdrop-blur-xs text-[11px] font-medium text-white/90 border border-white/10 shadow-xs">
                        {activeImageIndex + 1} / {currentMedia.images.length}
                      </div>

                      {/* 左右翻页微按钮 */}
                      {currentMedia.images.length > 1 && (
                        <>
                          {activeImageIndex > 0 && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setActiveImageIndex((prev) => Math.max(0, prev - 1));
                              }}
                              className="absolute left-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full bg-black/60 hover:bg-black/80 text-white text-base font-bold flex items-center justify-center transition opacity-0 group-hover:opacity-100 shadow-md"
                              title="上一张"
                            >
                              ‹
                            </button>
                          )}
                          {activeImageIndex < currentMedia.images.length - 1 && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setActiveImageIndex((prev) => Math.min(currentMedia.images!.length - 1, prev + 1));
                              }}
                              className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full bg-black/60 hover:bg-black/80 text-white text-base font-bold flex items-center justify-center transition opacity-0 group-hover:opacity-100 shadow-md"
                              title="下一张"
                            >
                              ›
                            </button>
                          )}
                        </>
                      )}
                    </>
                  ) : currentMedia.coverUrl ? (
                    <img
                      src={currentMedia.coverUrl}
                      alt={currentMedia.title}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="text-zinc-500 text-xs">无媒体画面预览</div>
                  )}
                </div>

                {/* 图文作品缩略图轮播排条 */}
                {isImageNote && currentMedia.images && currentMedia.images.length > 1 && (
                  <div className="flex items-center gap-2 overflow-x-auto pb-1 max-w-full custom-scrollbar">
                    {currentMedia.images.map((imgUrl, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => setActiveImageIndex(idx)}
                        className={`shrink-0 w-12 h-12 rounded-lg overflow-hidden border-2 transition relative ${
                          idx === activeImageIndex
                            ? 'border-blue-500 ring-2 ring-blue-500/30'
                            : 'border-transparent opacity-60 hover:opacity-100'
                        }`}
                      >
                        <img src={imgUrl} alt="" className="w-full h-full object-cover" />
                        <span className="absolute bottom-0 right-0 bg-black/75 text-[9px] text-white px-1 leading-none rounded-tl">
                          {idx + 1}
                        </span>
                      </button>
                    ))}
                  </div>
                )}

                {/* 独立音频播放器（若有） */}
                {currentMedia.audioUrl && (
                  <div className="p-2.5 rounded-xl border border-zinc-200/80 dark:border-zinc-800 bg-white/80 dark:bg-[#18181c]">
                    <div className="text-[11px] font-medium text-zinc-500 mb-1 flex items-center gap-1">
                      <span>🎵</span>
                      <span>原声伴奏 / 背景音乐试听：</span>
                    </div>
                    <audio
                      ref={audioRef}
                      controls
                      src={currentMedia.audioUrl}
                      className="w-full h-8"
                    />
                  </div>
                )}
              </div>

              {/* 右侧：详细元数据与功能操作区 */}
              <div className="flex-1 min-w-0 flex flex-col justify-between">
                <div>
                  {/* 标题与复制 */}
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="text-sm sm:text-[15px] font-semibold text-zinc-900 dark:text-white leading-snug break-all line-clamp-3">
                      {currentMedia.title}
                    </h3>
                    <button
                      type="button"
                      onClick={() => copyText(currentMedia.title, '标题')}
                      className="shrink-0 text-xs text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1 mt-0.5 font-medium"
                    >
                      <span>📋</span>
                      <span>复制标题</span>
                    </button>
                  </div>

                  {/* 作者信息与时长/图片数 */}
                  <div className="mt-3 flex flex-wrap items-center gap-4 text-xs text-zinc-600 dark:text-zinc-400">
                    <div className="flex items-center gap-2">
                      {currentMedia.authorAvatar && (
                        <img
                          src={currentMedia.authorAvatar}
                          alt=""
                          className="w-5 h-5 rounded-full object-cover border border-zinc-200 dark:border-zinc-700"
                        />
                      )}
                      <span className="font-medium text-zinc-800 dark:text-zinc-200">{currentMedia.author}</span>
                    </div>

                    {currentMedia.durationSec !== undefined && currentMedia.durationSec > 0 && (
                      <div className="flex items-center gap-1 text-zinc-500">
                        <span>⏱️</span>
                        <span>
                          {Math.floor(currentMedia.durationSec / 60)}分
                          {(currentMedia.durationSec % 60).toString().padStart(2, '0')}秒
                        </span>
                      </div>
                    )}

                    {currentMedia.images && currentMedia.images.length > 0 && (
                      <div className="flex items-center gap-1 text-zinc-500">
                        <span>🖼️</span>
                        <span>共 {currentMedia.images.length} 张超清原图</span>
                      </div>
                    )}
                  </div>

                  {/* 正文完整描述文案展示卡片 */}
                  {currentMedia.desc && (
                    <div className="mt-4 p-3.5 rounded-xl bg-white dark:bg-[#18181c] border border-zinc-200/80 dark:border-zinc-800 shadow-2xs">
                      <div className="flex items-center justify-between text-[11px] font-medium text-zinc-500 mb-2">
                        <span className="flex items-center gap-1 text-zinc-700 dark:text-zinc-300 font-semibold">
                          <span>📝</span>
                          <span>作品正文文案</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => copyText(currentMedia.desc!, '正文内容')}
                          className="text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1 font-medium text-xs"
                        >
                          <span>📋</span>
                          <span>复制正文</span>
                        </button>
                      </div>
                      <div className="text-xs text-zinc-700 dark:text-zinc-300 whitespace-pre-wrap max-h-44 overflow-y-auto leading-relaxed select-text font-sans break-all custom-scrollbar">
                        {currentMedia.desc}
                      </div>
                    </div>
                  )}

                  {/* 视频清晰度与规格选择 */}
                  {!isImageNote && currentMedia.resolutions && currentMedia.resolutions.length > 0 && (
                    <div className="mt-4 p-3.5 rounded-xl bg-white dark:bg-[#18181c] border border-zinc-200/80 dark:border-zinc-800 shadow-2xs">
                      <div className="flex items-center justify-between text-[11px] font-medium text-zinc-500 mb-2.5">
                        <span className="flex items-center gap-1.5 text-zinc-700 dark:text-zinc-300 font-semibold">
                          <span>🎬</span>
                          <span>下载画质 / 规格选择</span>
                        </span>
                        <span className="text-[11px] text-zinc-400">
                          已选：<span className="text-blue-600 dark:text-blue-400 font-semibold">{activeResolution?.label || '最高超清'}</span>
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {currentMedia.resolutions.map((resOpt) => {
                          const isSelected = selectedResolutionId ? resOpt.id === selectedResolutionId : resOpt.isDefault;
                          return (
                            <button
                              key={resOpt.id}
                              type="button"
                              onClick={() => setSelectedResolutionId(resOpt.id)}
                              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition flex items-center gap-1.5 border ${
                                isSelected
                                  ? 'bg-blue-50 dark:bg-blue-950/60 border-blue-500 text-blue-600 dark:text-blue-300 ring-2 ring-blue-500/20 shadow-xs'
                                  : 'bg-zinc-50/80 dark:bg-zinc-800/60 border-zinc-200 dark:border-zinc-700/80 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-700/60'
                              }`}
                            >
                              <span className={isSelected ? 'text-blue-600 dark:text-blue-400 font-bold' : 'text-zinc-400'}>
                                {isSelected ? '✓' : '•'}
                              </span>
                              <span className="font-semibold">{resOpt.label}</span>
                              {resOpt.format && (
                                <span className="text-[10px] px-1 py-0.2 rounded bg-zinc-200/80 dark:bg-zinc-700 text-zinc-600 dark:text-zinc-300 uppercase">
                                  {resOpt.format}
                                </span>
                              )}
                              {resOpt.sizeEstimated && (
                                <span className="text-[10px] text-zinc-400">
                                  ({typeof resOpt.sizeEstimated === 'number' ? `${(resOpt.sizeEstimated / (1024 * 1024)).toFixed(1)} MB` : resOpt.sizeEstimated})
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* 图文作品超清无损原画直连开关 */}
                  {isImageNote && (
                    <div className="mt-4 p-3 rounded-xl bg-white dark:bg-[#18181c] border border-zinc-200/80 dark:border-zinc-800 shadow-2xs flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        <span className="text-base">✨</span>
                        <div>
                          <div className="text-xs font-semibold text-zinc-800 dark:text-zinc-200 flex items-center gap-1.5">
                            <span>超清无损原画直连</span>
                            <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-300 font-medium">
                              推荐开启
                            </span>
                          </div>
                          <p className="text-[11px] text-zinc-400 mt-0.5">
                            自动剥离平台 CDN 压缩与降质参数，直接获取单张 3000px+ 相机母带原画
                          </p>
                        </div>
                      </div>
                      <label className="relative inline-flex items-center cursor-pointer shrink-0">
                        <input
                          type="checkbox"
                          checked={useRawOriginal}
                          onChange={(e) => setUseRawOriginal(e.target.checked)}
                          className="sr-only peer"
                        />
                        <div className="w-9 h-5 bg-zinc-200 peer-focus:outline-none rounded-full peer dark:bg-zinc-700 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-zinc-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-blue-600"></div>
                      </label>
                    </div>
                  )}
                </div>

                {/* 核心动作按钮矩阵 */}
                <div className="mt-6 pt-4 border-t border-zinc-200/60 dark:border-zinc-800/80 flex flex-wrap items-center gap-3">
                  {/* 图文模式：下载单张图片与批量打包 */}
                  {isImageNote && currentMedia.images && currentMedia.images.length > 0 && (
                    <>
                      <button
                        type="button"
                        disabled={Boolean(downloadingType)}
                        onClick={() => handleDownloadImage(activeImageIndex)}
                        className="px-4 py-2.5 rounded-xl text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-50 transition flex items-center gap-2 shadow-xs"
                      >
                        {downloadingType === 'image' ? (
                          <>
                            <span className="inline-block h-3.5 w-3.5 rounded-full border-2 border-white/30 border-t-white animate-spin" />
                            <span>保存当前图中…</span>
                          </>
                        ) : (
                          <>
                            <span>🖼️</span>
                            <span>下载当前{useRawOriginal ? '无损原图' : '高清图片'} (第 {activeImageIndex + 1} 张)</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        disabled={Boolean(downloadingType)}
                        onClick={handleDownloadAllImages}
                        className="px-4 py-2.5 rounded-xl text-xs font-semibold text-white bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 disabled:opacity-50 transition flex items-center gap-2 shadow-xs"
                      >
                        {downloadingType === 'all-images' ? (
                          <>
                            <span className="inline-block h-3.5 w-3.5 rounded-full border-2 border-white/30 border-t-white animate-spin" />
                            <span>批量保存中…</span>
                          </>
                        ) : (
                          <>
                            <span>📦</span>
                            <span>批量保存全部{useRawOriginal ? '无损原图' : '图片'} ({currentMedia.images.length}张)</span>
                          </>
                        )}
                      </button>

                      {currentMedia.liveVideos?.[activeImageIndex] && (
                        <button
                          type="button"
                          disabled={Boolean(downloadingType)}
                          onClick={async () => {
                            const lvUrl = currentMedia.liveVideos?.[activeImageIndex];
                            if (!lvUrl) return;
                            setDownloadingType('video');
                            try {
                              const res = await (window as any).JaygoAPI.downloadExtractedMedia({
                                mediaInfo: {
                                  ...currentMedia,
                                  title: `${currentMedia.title || 'livephoto'}_${String(activeImageIndex + 1).padStart(2, '0')}_实况`,
                                  videoUrl: lvUrl,
                                },
                                type: 'video',
                                selectedVideoUrl: lvUrl,
                              });
                              if (res?.path) {
                                setLastSavedPath(res.path);
                                showToast(`第 ${activeImageIndex + 1} 张实况动图视频已保存！`, 'ok');
                              }
                            } catch (err: any) {
                              showToast(`保存实况视频失败: ${err?.message || '未知错误'}`, 'err');
                            } finally {
                              setDownloadingType(null);
                            }
                          }}
                          className="px-4 py-2.5 rounded-xl text-xs font-semibold text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 hover:bg-rose-100 disabled:opacity-50 transition flex items-center gap-2 shadow-2xs"
                        >
                          <span>🎞️</span>
                          <span>下载实况视频 (第 {activeImageIndex + 1} 张)</span>
                        </button>
                      )}
                    </>
                  )}

                  {/* 视频模式：下载无水印视频 */}
                  {!isImageNote && currentMedia.videoUrl && (
                    <button
                      type="button"
                      disabled={Boolean(downloadingType)}
                      onClick={() => handleDownload('video')}
                      className="px-4 py-2.5 rounded-xl text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-50 transition flex items-center gap-2 shadow-xs"
                    >
                      {downloadingType === 'video' ? (
                        <>
                          <span className="inline-block h-3.5 w-3.5 rounded-full border-2 border-white/30 border-t-white animate-spin" />
                          <span>下载中…</span>
                        </>
                      ) : (
                        <>
                          <span>🎬</span>
                          <span>下载无水印视频 {activeResolution ? `(${activeResolution.label})` : '(MP4)'}</span>
                        </>
                      )}
                    </button>
                  )}

                  {/* 音频提取/下载（若作品有视频流或独立音频流） */}
                  {(currentMedia.audioUrl || currentMedia.videoUrl) && (
                    <button
                      type="button"
                      disabled={Boolean(downloadingType)}
                      onClick={() => handleDownload('audio')}
                      className="px-4 py-2.5 rounded-xl text-xs font-semibold text-zinc-800 dark:text-zinc-200 bg-white dark:bg-[#1a1a20] border border-zinc-200 dark:border-zinc-700 hover:border-zinc-300 dark:hover:border-zinc-600 transition flex items-center gap-2 shadow-2xs"
                    >
                      {downloadingType === 'audio' ? (
                        <>
                          <span className="inline-block h-3.5 w-3.5 rounded-full border-2 border-zinc-400 border-t-transparent animate-spin" />
                          <span>正在转码 MP3…</span>
                        </>
                      ) : (
                        <>
                          <span>🎵</span>
                          <span>{isImageNote ? '提取背景音乐 (MP3)' : '提取纯音频 (MP3)'}</span>
                        </>
                      )}
                    </button>
                  )}

                  {/* 一键发送到视音频转录 */}
                  {(currentMedia.audioUrl || currentMedia.videoUrl) && (
                    <button
                      type="button"
                      disabled={Boolean(downloadingType)}
                      onClick={handleSendToTranscribe}
                      className="px-4 py-2.5 rounded-xl text-xs font-semibold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 hover:bg-indigo-100 transition flex items-center gap-2"
                    >
                      {downloadingType === 'transcribe' ? (
                        <>
                          <span className="inline-block h-3.5 w-3.5 rounded-full border-2 border-indigo-400 border-t-transparent animate-spin" />
                          <span>正在提取音频…</span>
                        </>
                      ) : (
                        <>
                          <span>📝</span>
                          <span>一键转录文案 (ASR 2.0)</span>
                        </>
                      )}
                    </button>
                  )}

                  {/* 复制直链 */}
                  {currentMedia.videoUrl && (
                    <button
                      type="button"
                      onClick={() => copyText(currentMedia.videoUrl!, '视频直链')}
                      className="px-3 py-2 rounded-xl text-xs text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 transition flex items-center gap-1"
                    >
                      <span>🔗</span>
                      <span>复制直链</span>
                    </button>
                  )}
                </div>

                {/* 实时流式下载与混流合成进度条 */}
                {downloadingType && (
                  <div className="mt-4 p-3.5 rounded-xl bg-blue-50/70 dark:bg-blue-950/50 border border-blue-200/80 dark:border-blue-900/70 animate-fade-in shadow-xs">
                    <div className="flex items-center justify-between text-xs text-blue-900 dark:text-blue-200 mb-2 font-medium">
                      <div className="flex items-center gap-2">
                        <span className="inline-block h-3.5 w-3.5 rounded-full border-2 border-blue-600 dark:border-blue-400 border-t-transparent animate-spin" />
                        <span>{downloadProgressInfo?.detail || (downloadingType === 'video' ? '正在高速下载并混流超清视频流...' : '正在提取高质量音频...')}</span>
                      </div>
                      <span className="font-bold text-sm text-blue-600 dark:text-blue-400">{downloadProgressInfo?.pct ?? downloadProgress}%</span>
                    </div>
                    <div className="w-full h-2 bg-blue-200/60 dark:bg-blue-900/50 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-blue-600 to-indigo-600 rounded-full transition-all duration-300"
                        style={{ width: `${Math.max(5, downloadProgressInfo?.pct ?? downloadProgress)}%` }}
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* 历史解析记录列表 */}
      <div>
        <div className="flex items-center justify-between pb-3 mb-3 border-b border-zinc-100 dark:border-zinc-800">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">最近解析历史</span>
            <span className="text-[11px] px-2 py-0.2 rounded-full bg-zinc-100 dark:bg-zinc-800 text-zinc-500">
              {history.length}
            </span>
          </div>

          {history.length > 0 && (
            <button
              type="button"
              onClick={clearHistory}
              className="text-xs text-zinc-400 hover:text-rose-500 transition"
            >
              清空历史
            </button>
          )}
        </div>

        {history.length === 0 ? (
          <div className="rounded-xl border border-dashed border-zinc-200 dark:border-zinc-800/80 p-8 text-center text-xs text-zinc-400 dark:text-zinc-600">
            暂无解析历史，复制抖音、B站、快手、小红书等短视频分享链接粘贴到上方即可开始！
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {history.map((item) => (
              <div
                key={item.id}
                onClick={() => {
                  setCurrentMedia(item.media);
                  const defaultRes = item.media.resolutions?.find((r) => r.isDefault)?.id || item.media.resolutions?.[0]?.id || null;
                  setSelectedResolutionId(defaultRes);
                  setActiveImageIndex(0);
                  setLastSavedPath(null);
                }}
                className="group relative rounded-xl border border-zinc-200/80 dark:border-zinc-800/80 bg-white dark:bg-[#141418] p-3 hover:border-blue-400 dark:hover:border-blue-600 transition cursor-pointer flex gap-3 items-center shadow-2xs"
              >
                {/* 封面缩略图 */}
                <div className="w-16 h-16 rounded-lg overflow-hidden bg-zinc-100 dark:bg-zinc-800 shrink-0 relative">
                  {item.media.coverUrl ? (
                    <img
                      src={item.media.coverUrl}
                      alt=""
                      className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
                    />
                  ) : (
                    <div className="w-full h-full grid place-items-center text-lg">
                      {item.media.mediaType === 'images' ? '📸' : '🎬'}
                    </div>
                  )}
                  <span className="absolute bottom-1 right-1 px-1 py-0.2 rounded text-[9px] font-semibold bg-black/70 text-white">
                    {item.media.mediaType === 'images' ? '图文' : item.media.platformName}
                  </span>
                </div>

                {/* 信息 */}
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium text-zinc-800 dark:text-zinc-200 truncate leading-snug">
                    {item.media.title}
                  </div>
                  <div className="text-[11px] text-zinc-400 truncate mt-1 flex items-center gap-1.5">
                    <span>{item.media.author}</span>
                  </div>
                  <div className="text-[10px] text-zinc-400 mt-1">
                    {new Date(item.createdAt).toLocaleString('zh-CN', {
                      month: 'numeric',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </div>
                </div>

                {/* 删除此条 */}
                <button
                  type="button"
                  onClick={(e) => removeHistoryItem(item.id, e)}
                  className="opacity-0 group-hover:opacity-100 p-1.5 rounded-lg text-zinc-400 hover:text-rose-500 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition absolute top-2 right-2"
                  title="删除此记录"
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 哔哩哔哩画质增强设置弹窗 */}
      {biliCookieModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-fade-in">
          <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-[#18181c] border border-zinc-200 dark:border-zinc-800 p-6 shadow-2xl animate-scale-in">
            <div className="flex items-center justify-between pb-3 border-b border-zinc-100 dark:border-zinc-800">
              <div className="flex items-center gap-2">
                <span className="text-xl">📺</span>
                <h3 className="text-sm font-semibold text-zinc-900 dark:text-white">
                  哔哩哔哩 (B站) 画质增强设置
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setBiliCookieModalOpen(false)}
                className="text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 text-sm p-1 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 transition"
              >
                ✕
              </button>
            </div>

            <div className="mt-4 space-y-3.5">
              <div className="p-3 rounded-xl bg-blue-50/60 dark:bg-blue-950/30 border border-blue-200/70 dark:border-blue-900/50 text-xs text-blue-800 dark:text-blue-300 leading-relaxed">
                <div className="font-semibold mb-1 flex items-center gap-1.5">
                  <span>✨</span>
                  <span>原生 1080P 超清已全局免登录开启</span>
                </div>
                <p>
                  Jaygo AU 当前已集成无损 DASH 智能流注入，<strong>无需登录即可直接提取 1080P 超清与 720P 高清原画</strong>（单视频达数十兆至数百兆）。
                </p>
                <p className="mt-1 text-[11px] text-blue-600 dark:text-blue-400">
                  若您拥有 B 站大会员或认证账号，可在下方填入您的 Cookie（或 SESSDATA），将进一步解锁 <strong>1080P 60帧、4K 超清乃至 8K 极清</strong> 流提取！
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300 mb-1.5">
                  B站 Cookie 或 SESSDATA（可选）
                </label>
                <textarea
                  rows={3}
                  value={biliCookieInput}
                  onChange={(e) => setBiliCookieInput(e.target.value)}
                  placeholder="例如：SESSDATA=xxxxxx; 或浏览器中复制的完整 Cookie 字符串..."
                  className="w-full rounded-xl bg-zinc-50 dark:bg-[#101014] border border-zinc-200 dark:border-zinc-800 p-3 text-xs font-mono text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 transition resize-none"
                />
                <p className="text-[11px] text-zinc-400 mt-1">
                  获取方法：在浏览器登录 bilibili.com，按 F12 打开开发者工具 →「应用/存储」→「Cookies」复制 SESSDATA 的值或整个 Cookie。
                </p>
              </div>
            </div>

            <div className="mt-6 pt-3 border-t border-zinc-100 dark:border-zinc-800 flex items-center justify-between">
              {settings?.bilibiliCookie ? (
                <button
                  type="button"
                  onClick={async () => {
                    await patchSettings({ bilibiliCookie: '' });
                    setBiliCookieInput('');
                    showToast('已清除 B 站 Cookie，恢复默认免登录 1080P', 'info');
                  }}
                  className="text-xs text-rose-500 hover:text-rose-600 px-2 py-1 rounded transition"
                >
                  清除已存 Cookie
                </button>
              ) : <div />}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setBiliCookieModalOpen(false)}
                  className="px-3.5 py-1.5 rounded-xl text-xs text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await patchSettings({ bilibiliCookie: biliCookieInput.trim() });
                    setBiliCookieModalOpen(false);
                    showToast('B 站画质凭证保存成功！后续提取将自动应用', 'ok');
                  }}
                  className="px-4 py-1.5 rounded-xl text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 transition shadow-xs"
                >
                  保存设置
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 小红书账号授权与扫码登录弹窗 */}
      {xhsModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-fade-in">
          <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-[#18181c] border border-zinc-200 dark:border-zinc-800 p-6 shadow-2xl animate-scale-in">
            <div className="flex items-center justify-between pb-3 border-b border-zinc-100 dark:border-zinc-800">
              <div className="flex items-center gap-2">
                <span className="text-xl">📕</span>
                <h3 className="text-sm font-semibold text-zinc-900 dark:text-white">
                  小红书账号授权与网页版解析配置
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setXhsModalOpen(false)}
                className="text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 text-sm p-1 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 transition"
              >
                ✕
              </button>
            </div>

            <div className="mt-4 space-y-4">
              <div className="p-3.5 rounded-xl bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200/70 dark:border-rose-900/50 text-xs text-rose-900 dark:text-rose-200 leading-relaxed space-y-2.5">
                <div className="font-semibold flex items-center justify-between">
                  <span>✨ 推荐方式：内置安全窗口一键扫码登录</span>
                  {(settings?.xhsLoggedIn || settings?.xhsCookie) && (
                    <span className="px-2 py-0.5 rounded-full text-[10px] bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border border-emerald-500/30 font-semibold">
                      当前已授权{settings?.xhsNickname ? `：${settings.xhsNickname}` : ''}
                    </span>
                  )}
                </div>
                <p className="text-[11.5px] text-rose-800/85 dark:text-rose-300/85">
                  小红书网页端（<code className="font-mono">discovery/item</code>、<code className="font-mono">explore</code>）目前强制要求登录态才可浏览完整内容。扫码登录后凭证仅加密保存于您本地，一键通吃网页版与 App 分享链接。
                </p>
                <button
                  type="button"
                  disabled={xhsLoggingIn}
                  onClick={handleXhsQrLogin}
                  className="w-full py-2 rounded-xl text-xs font-semibold text-white bg-gradient-to-r from-rose-500 to-pink-600 hover:from-rose-600 hover:to-pink-700 transition shadow-sm flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  {xhsLoggingIn ? (
                    <>
                      <span className="inline-block h-3.5 w-3.5 rounded-full border-2 border-white/30 border-t-white animate-spin" />
                      <span>登录窗口已打开，请扫码完成授权…</span>
                    </>
                  ) : (
                    <>
                      <span>📱</span>
                      <span>{settings?.xhsLoggedIn ? '切换账号 / 重新扫码登录' : '一键打开小红书扫码登录'}</span>
                    </>
                  )}
                </button>
              </div>

              <div>
                <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300 mb-1.5">
                  方式二：手动粘贴浏览器小红书 Cookie（可选）
                </label>
                <textarea
                  rows={3}
                  value={xhsCookieInput}
                  onChange={(e) => setXhsCookieInput(e.target.value)}
                  placeholder="例如：web_session=xxxxxx; a1=xxxxxx; webId=xxxxxx; ..."
                  className="w-full rounded-xl bg-zinc-50 dark:bg-[#101014] border border-zinc-200 dark:border-zinc-800 p-3 text-xs font-mono text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-rose-500/30 focus:border-rose-500 transition resize-none"
                />
                <p className="text-[11px] text-zinc-400 mt-1">
                  获取方法：在浏览器登录 xiaohongshu.com，按 F12 打开开发者工具 →「网络/Network」→ 任选请求复制 Request Headers 中的 Cookie 值。
                </p>
              </div>
            </div>

            <div className="mt-6 pt-3 border-t border-zinc-100 dark:border-zinc-800 flex items-center justify-between">
              {settings?.xhsLoggedIn || settings?.xhsCookie ? (
                <button
                  type="button"
                  onClick={async () => {
                    await (window as any).JaygoAPI.clearXhsLogin();
                    await refreshSettings();
                    setXhsCookieInput('');
                    showToast('已退出并清除小红书本地登录会话', 'info');
                  }}
                  className="text-xs text-rose-500 hover:text-rose-600 px-2 py-1 rounded transition cursor-pointer"
                >
                  退出并清除授权
                </button>
              ) : <div />}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setXhsModalOpen(false)}
                  className="px-3.5 py-1.5 rounded-xl text-xs text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition"
                >
                  关闭
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const trimmed = xhsCookieInput.trim();
                    await patchSettings({
                      xhsCookie: trimmed,
                      xhsLoggedIn: Boolean(trimmed),
                    });
                    setXhsModalOpen(false);
                    showToast('小红书 Cookie 凭证保存成功！', 'ok');
                  }}
                  className="px-4 py-1.5 rounded-xl text-xs font-semibold text-white bg-rose-600 hover:bg-rose-500 transition shadow-xs"
                >
                  保存 Cookie
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
