import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import https from 'https';
import http from 'http';
import { URL } from 'url';
import { BrowserWindow, session } from 'electron';
import {
  MOBILE_UA,
  CLEAN_MOBILE_UA,
  PC_UA,
  XHS_LOGIN_REQUIRED_PREFIX,
  cleanAndDetectUrl,
  extractXhsNoteFromState,
  parseXhsInitialStateFromHtml,
  normalizeXhsUrls,
  isXhsAuthWallUrlOrContent,
  parseXhsCookieInput,
  type MediaResolutionOption,
  type ParsedMediaInfo,
} from './mediaExtractorUtils';

export {
  MOBILE_UA,
  CLEAN_MOBILE_UA,
  PC_UA,
  XHS_LOGIN_REQUIRED_PREFIX,
  cleanAndDetectUrl,
  extractXhsNoteFromState,
  parseXhsInitialStateFromHtml,
  normalizeXhsUrls,
  isXhsAuthWallUrlOrContent,
  parseXhsCookieInput,
  type MediaResolutionOption,
  type ParsedMediaInfo,
};

// 递归跟随 HTTP 302 重定向获取抖音 itemId 或最终长链
async function resolveDouyinRedirect(url: string): Promise<{ targetUrl: string; itemId: string | null; isNote: boolean }> {
  let cur = url;
  let itemId: string | null = null;
  let isNote = false;

  // 先从传入链接本身检查是否有 itemId
  const directMatch = cur.match(/(video|note)\/(\d+)/);
  if (directMatch) {
    return { targetUrl: cur, itemId: directMatch[2], isNote: directMatch[1] === 'note' };
  }

  for (let i = 0; i < 5; i++) {
    try {
      const res = await fetch(cur, {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'User-Agent': PC_UA,
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        },
      });
      const loc = res.headers.get('location');
      if (loc) {
        cur = loc.startsWith('http') ? loc : new URL(loc, cur).href;
        const m = cur.match(/(video|note)\/(\d+)/);
        if (m) {
          itemId = m[2];
          isNote = m[1] === 'note';
          break; // 只要提取到了 itemId，立刻停止重定向，节省网络延迟
        }
      } else {
        break;
      }
    } catch {
      break;
    }
  }
  return { targetUrl: cur, itemId, isNote };
}

// 抖音流质量打分函数：综合分辨率、真实文件体积（字节）、码率与编码格式，严惩降质自适应流
function computeDouyinQualityScore(c: {
  width: number;
  height: number;
  dataSize: number;
  bitrate: number;
  gearName: string;
  fps: number;
  isMaster: boolean;
}): number {
  const pixels = c.width * c.height;
  const gear = (c.gearName || '').toLowerCase();
  let score = pixels; // 基础分辨率分：1080×1920 = 2,073,600

  // 1. 真实文件体积（字节）权重最高，是母带真画质的核心衡量标准
  if (c.dataSize > 0) {
    score += c.dataSize; // 35MB = +35,000,000
  } else if (c.bitrate > 0) {
    score += c.bitrate * 4; // 4000kbps = +16,000,000
  }

  // 2. 60 帧高刷原画加分
  if (c.fps >= 50) {
    score += 5000000;
  }

  // 3. 原生上传母带 / 正常 1080P 加分
  if (c.isMaster || gear.includes('normal_1080') || gear.includes('origin')) {
    score += 10000000;
  }

  // 4. 严厉惩罚自适应降质流（杜绝用户拿到 2~4MB 虚假 1080P/720P 预览流）
  if (gear.includes('adapt_lowest')) {
    score -= 50000000;
  } else if (gear.includes('adapt_low')) {
    score -= 25000000;
  } else if (gear.includes('adapt')) {
    score -= 10000000;
  }

  return score;
}

// ---- 1. 抖音解析器（内置短链重定向、持久化会话、CDP时序修复、SSR数据穿透与原画母带评分提取） ----
async function parseDouyin(rawUrl: string, retryCount = 1): Promise<ParsedMediaInfo> {
  const { targetUrl, itemId, isNote } = await resolveDouyinRedirect(rawUrl);
  // 针对抖音风控，强行切换至桌面端页面（视频为 /video/{itemId}，图文为 /note/{itemId}）
  const desktopUrl = itemId
    ? isNote
      ? `https://www.douyin.com/note/${itemId}`
      : `https://www.douyin.com/video/${itemId}`
    : targetUrl;

  return new Promise((resolve, reject) => {
    let settled = false;
    // 使用持久化分区保留 ByteDance 风控 ttwid 与状态 Cookie，避免被当成受限新访客而降质
    const sessionPartition = 'persist:douyin_web_session';
    const win = new BrowserWindow({
      show: false,
      width: 1280,
      height: 800,
      webPreferences: {
        offscreen: true,
        backgroundThrottling: false,
        autoplayPolicy: 'no-user-gesture-required',
        partition: sessionPartition,
      },
    });

    win.webContents.setAudioMuted(true);
    win.webContents.setBackgroundThrottling(false);
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

    const cleanup = () => {
      clearTimeout(timer);
      try {
        if (win.webContents.debugger.isAttached()) {
          win.webContents.debugger.detach();
        }
      } catch {}
      try {
        win.destroy();
      } catch {}
    };

    const timer = setTimeout(async () => {
      if (!settled) {
        settled = true;
        cleanup();
        if (retryCount > 0) {
          try {
            const retryRes = await parseDouyin(rawUrl, retryCount - 1);
            return resolve(retryRes);
          } catch (retryErr) {
            return reject(retryErr);
          }
        }
        reject(new Error('解析抖音视频超时，请检查网络或作品是否为私密/已删除'));
      }
    }, 18000);

    // 拦截移动端跳转抖音 App 的原生协议
    win.webContents.on('will-navigate', (e, navUrl) => {
      if (navUrl.startsWith('snssdk') || navUrl.startsWith('douyin://')) {
        e.preventDefault();
      }
    });

    let capturedVideo = '';
    let capturedAudio = '';
    const capturedVideos: string[] = [];
    const capturedVideoSizes = new Map<string, number>(); // url -> bytes
    let awemeDetailData: any = null;

    // 挂载 Chrome DevTools Protocol 监听抖音核心接口回包（正确等待 Network.loadingFinished）
    const pendingDetailRequests = new Map<string, string>(); // requestId -> url
    try {
      const cdp = win.webContents.debugger;
      cdp.attach('1.3');
      cdp.sendCommand('Network.enable');
      cdp.on('message', async (_event, method, params) => {
        if (method === 'Network.responseReceived') {
          const u = params.response?.url || '';
          if (
            u.includes('/aweme/v1/web/aweme/detail/') ||
            u.includes('/aweme/v1/web/item/detail/') ||
            u.includes('/aweme/v1/web/aweme/post/') ||
            u.includes('/aweme/v1/web/feed/')
          ) {
            pendingDetailRequests.set(params.requestId, u);
          }
        } else if (method === 'Network.loadingFinished') {
          if (pendingDetailRequests.has(params.requestId)) {
            try {
              const bodyObj = await cdp.sendCommand('Network.getResponseBody', { requestId: params.requestId });
              if (bodyObj && bodyObj.body) {
                const bodyStr = bodyObj.base64Encoded
                  ? Buffer.from(bodyObj.body, 'base64').toString('utf-8')
                  : bodyObj.body;
                const parsed = JSON.parse(bodyStr);
                if (parsed.aweme_detail) {
                  awemeDetailData = parsed.aweme_detail;
                } else if (parsed.item_list && parsed.item_list[0]) {
                  awemeDetailData = parsed.item_list[0];
                } else if (parsed.aweme_list && parsed.aweme_list[0]) {
                  awemeDetailData = parsed.aweme_list[0];
                }
              }
            } catch (err) {
              console.warn('[Douyin CDP] loadingFinished getResponseBody failed:', err);
            }
          }
        }
      });
    } catch {}

    // 网络请求全流量嗅探与真实 Content-Length 尺寸记录
    win.webContents.session.webRequest.onHeadersReceived((details, callback) => {
      const u = details.url;
      const cl = details.responseHeaders?.['content-length']?.[0] || details.responseHeaders?.['Content-Length']?.[0];
      if (cl) {
        const bytes = parseInt(cl, 10);
        if (bytes > 0) {
          capturedVideoSizes.set(u, bytes);
        }
      }
      callback({});
    });

    win.webContents.session.webRequest.onBeforeRequest((details, callback) => {
      const u = details.url;
      if (u.startsWith('snssdk') || u.startsWith('douyin://')) {
        return callback({ cancel: true });
      }

      // 过滤 H265 解码能力探测视频及静态非媒体流
      if (u.includes('uuu_265.mp4') || u.includes('douyin-pc-web/uuu') || u.includes('static')) {
        return callback({});
      }

      // 捕获真实 CDN 视频流并收集多清晰度候选
      if (
        (u.includes('media-video') ||
         (u.includes('douyinvod.com') && !u.includes('media-audio')) ||
         u.includes('/video/tos/')) &&
        !u.includes('.js') &&
        !u.includes('.css') &&
        !u.includes('.json')
      ) {
        if (!capturedVideo) {
          capturedVideo = u;
        }
        if (!capturedVideos.includes(u)) {
          capturedVideos.push(u);
        }
      }

      // 捕获原声或独立音频流
      if (
        (u.includes('media-audio') ||
         u.includes('soundTrack') ||
         (u.includes('music') && u.includes('douyinvod.com'))) &&
        !u.includes('.js') &&
        !u.includes('.css')
      ) {
        if (!capturedAudio) {
          capturedAudio = u;
        }
      }

      callback({});
    });

    win.loadURL(desktopUrl, { userAgent: PC_UA }).catch((err) => {
      if (!settled && retryCount > 0) {
        settled = true;
        cleanup();
        parseDouyin(rawUrl, retryCount - 1).then(resolve).catch(reject);
      }
    });

    // 毫秒级轮询页面渲染树与 CDP 详情回包
    let pollCount = 0;
    const interval = setInterval(async () => {
      if (settled || win.isDestroyed()) {
        clearInterval(interval);
        return;
      }
      pollCount++;

      // 尝试在页面内注入执行：读取 RENDER_DATA / SSR 并通知播放器提升画质
      let domExtracted: any = null;
      try {
        domExtracted = await win.webContents.executeJavaScript(`
          (() => {
            let domAwemeDetail = null;
            try {
              const renderEl = document.getElementById('RENDER_DATA');
              if (renderEl && renderEl.innerText) {
                const text = decodeURIComponent(renderEl.innerText.trim());
                const data = JSON.parse(text);
                const findDetail = (obj) => {
                  if (!obj || typeof obj !== 'object') return null;
                  if (obj.aweme_detail) return obj.aweme_detail;
                  if (obj.video && (obj.video.play_addr || obj.video.bit_rate)) return obj;
                  for (const k of Object.keys(obj)) {
                    const res = findDetail(obj[k]);
                    if (res) return res;
                  }
                  return null;
                };
                domAwemeDetail = findDetail(data);
              }
            } catch (e) {}

            if (!domAwemeDetail && window._ROUTER_DATA) {
              try {
                const findDetail = (obj) => {
                  if (!obj || typeof obj !== 'object') return null;
                  if (obj.aweme_detail) return obj.aweme_detail;
                  if (obj.video && (obj.video.play_addr || obj.video.bit_rate)) return obj;
                  for (const k of Object.keys(obj)) {
                    const res = findDetail(obj[k]);
                    if (res) return res;
                  }
                  return null;
                };
                domAwemeDetail = findDetail(window._ROUTER_DATA);
              } catch (e) {}
            }

            // 触发播放器最高清晰度切换（促使拉取 1080P 真高清流）
            try {
              const playerEl = document.querySelector('xg-video-container');
              const player = (playerEl && playerEl.__player) || window.player;
              if (player && player.plugins && player.plugins.definition) {
                const defConfig = player.plugins.definition.config;
                if (defConfig && defConfig.list && defConfig.list.length > 0) {
                  const bestDef = defConfig.list.find(d => d.definition === '1080p') || defConfig.list[0];
                  if (bestDef && player.changeDefinition) {
                    player.changeDefinition(bestDef);
                  }
                }
              }
            } catch (e) {}

            const title = (document.title || '').replace(/ - 抖音$/, '').replace(/\\| 抖音$/, '').trim() || '抖音作品';
            const descEl = document.querySelector('meta[name="description"]');
            const desc = descEl ? descEl.getAttribute('content') || '' : '';

            let author = '';
            const authorMatch = desc.match(/ - (.*?)于\\d{8}发布/);
            if (authorMatch) author = authorMatch[1].trim();
            if (!author) {
              const el = document.querySelector('[class*="account-name"]') || document.querySelector('[class*="author-name"]');
              if (el) author = (el.textContent || '').trim();
            }

            const imgs = Array.from(document.querySelectorAll('img')).map(i => i.src);
            const rawImages = imgs
              .filter(s => s.includes('douyinpic.com') && !s.includes('avatar') && !s.includes('icon') && !s.includes('user-avatar'))
              .map(s => s.replace(/~.*$/, ''));

            const uniqueRaw = Array.from(new Set(rawImages));
            const cover = uniqueRaw[0] || (imgs.find(s => s.includes('douyinpic.com') && !s.includes('avatar')) || '');
            const avatar = imgs.find(s => s.includes('avatar')) || '';
            const isNotePage = window.location.href.includes('/note/');

            return {
              domAwemeDetail,
              title,
              desc,
              author: author || '抖音创作者',
              authorAvatar: avatar,
              coverUrl: cover,
              images: uniqueRaw.length > 0 ? uniqueRaw : undefined,
              rawImages: uniqueRaw.length > 0 ? uniqueRaw : undefined,
              isNotePage,
            };
          })()
        `);
        if (domExtracted && domExtracted.domAwemeDetail && !awemeDetailData) {
          awemeDetailData = domExtracted.domAwemeDetail;
        }
      } catch {}

      // 优先通道：成功拦截到 aweme_detail 原生高清数据字典（来自 CDP 或 SSR 提取）
      if (awemeDetailData) {
        settled = true;
        clearInterval(interval);
        cleanup();

        const item = awemeDetailData;
        const title = (item.desc || domExtracted?.title || '抖音作品').trim();
        const author = item.author?.nickname || domExtracted?.author || '抖音创作者';
        const authorAvatar = item.author?.avatar_thumb?.url_list?.[0] || domExtracted?.authorAvatar || '';
        const coverUrl = item.video?.cover?.url_list?.[0] || item.video?.origin_cover?.url_list?.[0] || domExtracted?.coverUrl || '';
        const durationSec = item.video?.duration ? Math.round(item.video.duration / 1000) : undefined;

        // 图文作品图片集合
        let images: string[] | undefined = undefined;
        let rawImages: string[] | undefined = undefined;
        if (item.images && item.images.length > 0) {
          images = item.images.map((img: any) => img.url_list?.[0]).filter(Boolean);
          rawImages = images?.map((u: string) => u.replace(/~.*$/, ''));
        } else if (domExtracted?.images && domExtracted.images.length > 0) {
          images = domExtracted.images;
          rawImages = domExtracted.rawImages;
        }

        // 音频流提取（供独立音频导出/试听）
        const audioUrl =
          capturedAudio ||
          item.video?.bit_rate_audio?.[0]?.audio_meta?.url_list?.[0] ||
          item.music?.play_url?.url_list?.[0] ||
          undefined;

        // 构建包含创作者原始上传无损母带 (ratio=default)、Web 母带 (play_addr) 与全规格码率 (bit_rate) 的候选池
        interface StreamCandidate {
          url: string;
          width: number;
          height: number;
          bitrate: number;
          dataSize: number;
          gearName: string;
          fps: number;
          isH265: boolean;
          isMaster: boolean;
          isRawUploadMaster?: boolean;
          score: number;
        }

        const candidates: StreamCandidate[] = [];
        const baseWidth = item.video?.play_addr?.width || item.video?.width || 1080;
        const baseHeight = item.video?.play_addr?.height || item.video?.height || 1920;
        const webPlaySize = item.video?.play_addr?.data_size || 0;
        const videoUri = item.video?.play_addr?.uri || item.video?.play_addr_h264?.uri || '';

        // 0. 终极通道：通过 video_id 请求 ratio=default 探测字节跳动 CDN 创作者原始上传母带 (如 /tos-cn-v-0015c002/ 300MB+ 未压缩原片)
        if (videoUri) {
          const probeRawMaster = async (endpoint: string): Promise<{ url: string; size: number } | null> => {
            try {
              const ctrl = new AbortController();
              const t = setTimeout(() => ctrl.abort(), 3500);
              const r = await fetch(endpoint, {
                method: 'GET',
                redirect: 'manual',
                headers: { 'User-Agent': MOBILE_UA },
                signal: ctrl.signal,
              });
              clearTimeout(t);
              const loc = r.headers.get('location');
              if (!loc) return null;
              const cdnUrl = loc.startsWith('http') ? loc : new URL(loc, endpoint).href;
              const ctrl2 = new AbortController();
              const t2 = setTimeout(() => ctrl2.abort(), 3500);
              const headRes = await fetch(cdnUrl, {
                method: 'HEAD',
                headers: { 'User-Agent': MOBILE_UA },
                signal: ctrl2.signal,
              });
              clearTimeout(t2);
              const size = parseInt(headRes.headers.get('content-length') || '0', 10);
              if (size > 100000) {
                return { url: cdnUrl, size };
              }
            } catch {}
            return null;
          };

          const rawMaster =
            (await probeRawMaster(`https://aweme.snssdk.com/aweme/v1/play/?video_id=${videoUri}&ratio=default&line=0`)) ||
            (await probeRawMaster(`https://api.amemv.com/aweme/v1/play/?video_id=${videoUri}&ratio=default&line=0`));

          if (rawMaster && rawMaster.size > 0) {
            const estBitrate = durationSec ? Math.round((rawMaster.size * 8) / durationSec) : 15000000;
            const isTrueRawMaster = webPlaySize === 0 || rawMaster.size >= webPlaySize * 0.98;
            const c: StreamCandidate = {
              url: rawMaster.url,
              width: baseWidth,
              height: baseHeight,
              bitrate: estBitrate,
              dataSize: rawMaster.size,
              gearName: isTrueRawMaster ? 'origin_raw_upload_master' : 'default_stream',
              fps: 60,
              isH265: false,
              isMaster: isTrueRawMaster,
              isRawUploadMaster: rawMaster.size > webPlaySize * 1.15,
              score: 0,
            };
            c.score = computeDouyinQualityScore(c) + (isTrueRawMaster ? 15000000 : 0);
            candidates.push(c);
          }
        }

        // 1. 抖音 Web 端最高码率原画流 (play_addr)
        if (item.video?.play_addr?.url_list?.[0]) {
          const pa = item.video.play_addr;
          const rawU = pa.url_list[0] || '';
          const cleanU = rawU.replace('/playwm/', '/play/');
          const w = pa.width || baseWidth;
          const h = pa.height || baseHeight;
          const dataSize = pa.data_size || 0;
          const estBitrate = dataSize > 0 && durationSec ? Math.round((dataSize * 8) / durationSec) : 8000000;
          const c: StreamCandidate = {
            url: cleanU,
            width: w,
            height: h,
            bitrate: estBitrate,
            dataSize,
            gearName: 'origin_master',
            fps: 30,
            isH265: false,
            isMaster: true,
            score: 0,
          };
          c.score = computeDouyinQualityScore(c);
          candidates.push(c);
        }

        // 2. 抖音 H.264 最佳兼容母带 (play_addr_h264)
        // 注意：故意排除 item.video.download_addr，因为 PC 端 download_addr 为 720p 且带 watermark=1 与片尾抖音号水印
        if (item.video?.play_addr_h264?.url_list?.[0]) {
          const pah = item.video.play_addr_h264;
          const rawU = pah.url_list[0] || '';
          const cleanU = rawU.replace('/playwm/', '/play/');
          const w = pah.width || baseWidth;
          const h = pah.height || baseHeight;
          const dataSize = pah.data_size || 0;
          const estBitrate = dataSize > 0 && durationSec ? Math.round((dataSize * 8) / durationSec) : 8500000;
          const c: StreamCandidate = {
            url: cleanU,
            width: w,
            height: h,
            bitrate: estBitrate,
            dataSize,
            gearName: 'play_addr_h264',
            fps: 30,
            isH265: false,
            isMaster: true,
            score: 0,
          };
          c.score = computeDouyinQualityScore(c) + 1500000;
          candidates.push(c);
        }

        // 3. 遍历 bit_rate 各规格流（优先选取 format !== 'dash' 的完整有声 MP4 流，避免无声分片）
        const bitrates: any[] = item.video?.bit_rate || [];
        const hasMp4Bitrate = bitrates.some((b) => b.format !== 'dash' && !b.play_addr?.url_list?.[0]?.includes('media-video'));
        for (const b of bitrates) {
          const pa = b.play_addr;
          if (!pa?.url_list?.[0]) continue;
          const rawU = pa.url_list[0] || '';
          const isDashStream = b.format === 'dash' || rawU.includes('media-video');
          if (hasMp4Bitrate && isDashStream) continue;

          const cleanU = rawU.replace('/playwm/', '/play/');
          const w = pa.width || 0;
          const h = pa.height || 0;
          const dataSize = pa.data_size || 0;
          const bitrate = b.bit_rate || 0;
          const gearName = b.gear_name || '';
          const fps = b.FPS || 30;
          const isH265 = Boolean(b.is_h265 || gearName.includes('bytevc1') || gearName.includes('h265'));
          const c: StreamCandidate = {
            url: cleanU,
            width: w,
            height: h,
            bitrate,
            dataSize,
            gearName,
            fps,
            isH265,
            isMaster: false,
            score: 0,
          };
          c.score = computeDouyinQualityScore(c);
          candidates.push(c);
        }

        // 4. 去重与精简：相同直链去重；原始上传母带 (isRawUploadMaster) 与常规各分辨率档位分别保留最佳流
        const uniqueByUrl = new Map<string, StreamCandidate>();
        for (const c of candidates) {
          if (!uniqueByUrl.has(c.url) || c.score > uniqueByUrl.get(c.url)!.score) {
            uniqueByUrl.set(c.url, c);
          }
        }

        const resMap = new Map<string, StreamCandidate>();
        for (const c of uniqueByUrl.values()) {
          const key = c.isRawUploadMaster
            ? 'raw_upload_master'
            : `${Math.min(c.width, c.height)}x${Math.max(c.width, c.height)}_${c.isH265 ? 'h265' : 'h264'}`;
          const existing = resMap.get(key);
          if (!existing || c.score > existing.score) {
            resMap.set(key, c);
          }
        }

        const sortedCandidates = Array.from(resMap.values()).sort((a, b) => b.score - a.score);

        // 5. 生成清晰度选项
        const resolutions: MediaResolutionOption[] = sortedCandidates.map((c, idx) => {
          const w = c.width;
          const h = c.height;
          const minDim = Math.min(w, h);
          const maxDim = Math.max(w, h);
          const sizeEstimated = c.dataSize > 0
            ? `${(c.dataSize / (1024 * 1024)).toFixed(1)} MB`
            : c.bitrate > 0 && durationSec
            ? `${((c.bitrate * durationSec) / (8 * 1024 * 1024)).toFixed(1)} MB`
            : undefined;

          let pTag = `${minDim}P`;
          if (c.isRawUploadMaster) pTag = '原画母带';
          else if (minDim >= 2160 || maxDim >= 3840) pTag = '4K (2160P)';
          else if (minDim >= 1440 || maxDim >= 2560) pTag = '2K (1440P)';
          else if (minDim >= 1080 || maxDim >= 1920) pTag = '1080P';
          else if (minDim >= 720 || maxDim >= 1280) pTag = '720P';
          else if (minDim >= 540 || maxDim >= 960) pTag = '540P';

          let label = `${pTag} (${w}×${h})`;
          if (idx === 0) {
            label += c.isRawUploadMaster ? ' · 无损最高画质原片' : ' · 最佳超清原画';
          } else if (c.gearName.includes('adapt_lowest')) {
            label += ' · 极速压缩流';
          }

          return {
            id: `dy_${c.isRawUploadMaster ? 'master' : minDim}_${c.isH265 ? 'h265' : 'h264'}_${idx}`,
            label,
            videoUrl: c.url,
            audioUrl,
            width: w,
            height: h,
            bitrate: c.bitrate,
            format: c.isH265 ? 'h265' : 'mp4',
            sizeEstimated,
            isDefault: idx === 0,
            needsAudioMerge: c.url.includes('media-video'),
          };
        });

        if (resolutions.length > 0 && !resolutions.some(o => o.isDefault)) {
          resolutions[0].isDefault = true;
        }

        // 若未提取到任何清晰度则降级使用 play_addr
        if (resolutions.length === 0 && item.video?.play_addr?.url_list?.[0]) {
          const fallbackUrl = item.video.play_addr.url_list[0];
          const sizeBytes = item.video.play_addr.data_size || 0;
          resolutions.push({
            id: 'dy_default',
            label: '超清无水印原片 · 最佳画质',
            videoUrl: fallbackUrl,
            audioUrl,
            format: 'mp4',
            sizeEstimated: sizeBytes > 0 ? `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB` : undefined,
            isDefault: true,
            needsAudioMerge: false,
          });
        }

        const primaryVideo = resolutions[0]?.videoUrl || capturedVideo || undefined;

        return resolve({
          platform: 'douyin',
          platformName: '抖音',
          mediaType: (images && images.length > 0 && !primaryVideo) ? 'images' : 'video',
          title,
          desc: item.desc || title,
          author,
          authorAvatar,
          coverUrl,
          durationSec,
          videoUrl: primaryVideo,
          audioUrl,
          images,
          rawImages,
          resolutions: resolutions.length > 0 ? resolutions : undefined,
          selectedResolutionId: resolutions[0]?.id,
          needsAudioMerge: resolutions[0]?.needsAudioMerge ?? false,
          originalUrl: targetUrl,
          headers: {
            'User-Agent': PC_UA,
            'Referer': 'https://www.douyin.com/',
          },
        });
      }

      // 降级备用通道：当 CDP 轮询超过 6 秒且未能截取到原生字典时，使用捕获流按真实文件体积排序保底
      const info = domExtracted;
      const isPhotoNoteReady = info && (info.isNotePage || (info.images && info.images.length > 1)) && pollCount >= 15;

      if ((capturedVideo || capturedAudio || isPhotoNoteReady) && pollCount >= 30) {
        settled = true;
        clearInterval(interval);
        cleanup();

        // 按真实捕获的 Content-Length 降序排列，确保最大文件（如 25MB 原画）排在首位，杜绝 2MB 预览流
        const sortedVideos = [...capturedVideos].sort((a, b) => {
          const sizeA = capturedVideoSizes.get(a) || 0;
          const sizeB = capturedVideoSizes.get(b) || 0;
          if (sizeA !== sizeB) return sizeB - sizeA;
          return b.length - a.length;
        });

        const resolutions: MediaResolutionOption[] = [];
        if (sortedVideos.length > 0) {
          sortedVideos.forEach((vUrl, idx) => {
            const sizeBytes = capturedVideoSizes.get(vUrl);
            const sizeEstimated = sizeBytes && sizeBytes > 0 ? `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB` : undefined;
            const isTop = idx === 0;

            let label = isTop ? '超清原画直连流' : `备用规格 ${idx + 1}`;
            if (sizeEstimated) {
              label += ` (${sizeEstimated})`;
            }

            resolutions.push({
              id: `dy_sniff_${idx}`,
              label,
              videoUrl: vUrl,
              audioUrl: capturedAudio || undefined,
              sizeEstimated,
              isDefault: isTop,
              needsAudioMerge: vUrl.includes('media-video'),
            });
          });
        }

        const primaryVideo = resolutions[0]?.videoUrl || capturedVideo || undefined;

        resolve({
          platform: 'douyin',
          platformName: '抖音',
          mediaType: primaryVideo ? 'video' : 'images',
          title: info?.title || '抖音作品',
          desc: info?.desc || '',
          author: info?.author || '抖音创作者',
          authorAvatar: info?.authorAvatar || '',
          coverUrl: info?.coverUrl || '',
          videoUrl: primaryVideo,
          audioUrl: capturedAudio || undefined,
          images: info?.images && info.images.length > 0 ? info.images : undefined,
          rawImages: info?.rawImages && info.rawImages.length > 0 ? info.rawImages : undefined,
          resolutions: resolutions.length > 0 ? resolutions : undefined,
          selectedResolutionId: resolutions[0]?.id,
          needsAudioMerge: resolutions[0]?.needsAudioMerge ?? false,
          originalUrl: targetUrl,
          headers: {
            'User-Agent': PC_UA,
            'Referer': 'https://www.douyin.com/',
          },
        });
      }
    }, 200);
  });
}

// ---- 2. 哔哩哔哩解析器（支持常规视频、番剧影视、解除 720P 限制全面接入 DASH 模式与独立高品质音频） ----
async function parseBilibiliPgc(
  targetUrl: string,
  realUrl: string,
  options?: { bilibiliCookie?: string }
): Promise<ParsedMediaInfo> {
  const epMatch = realUrl.match(/bangumi\/play\/ep(\d+)/i);
  const ssMatch = realUrl.match(/bangumi\/play\/ss(\d+)/i);
  const cookieHeader = (options?.bilibiliCookie || '').trim();

  const pgcApiUrl = epMatch
    ? `https://api.bilibili.com/pgc/view/web/season?ep_id=${epMatch[1]}`
    : `https://api.bilibili.com/pgc/view/web/season?season_id=${ssMatch![1]}`;

  const seasonResp = await fetch(pgcApiUrl, {
    headers: {
      'User-Agent': PC_UA,
      'Referer': 'https://www.bilibili.com',
      ...(cookieHeader ? { Cookie: cookieHeader } : {}),
    },
  });
  if (!seasonResp.ok) {
    throw new Error(`获取 B 站番剧/影视接口响应异常: HTTP ${seasonResp.status}`);
  }
  const seasonRes = await seasonResp.json();

  if (seasonRes.code === -10403 || seasonRes.message?.includes('大会员') || seasonRes.message?.includes('受限')) {
    throw new Error('检测到该作品为 B 站大会员专享番剧/电影，请点击右上角「⚙️ B站画质设置」填入带有大会员权限的 Cookie 后解析');
  }

  if (seasonRes.code !== 0 || !seasonRes.result) {
    throw new Error(seasonRes.message || '获取 B 站番剧/影视信息失败');
  }

  const sResult = seasonRes.result;
  const episodes = sResult.episodes || [];
  let ep = epMatch ? episodes.find((e: any) => String(e.id || e.ep_id) === epMatch[1]) : episodes[0];
  if (!ep && episodes.length > 0) ep = episodes[0];
  if (!ep) {
    throw new Error('未能从番剧/影视信息中获取到有效剧集');
  }

  const bvid = ep.bvid;
  const cid = ep.cid;
  const epId = ep.id || ep.ep_id;
  const partTitle = ep.share_copy || `${sResult.title || 'B站番剧'} ${ep.title ? ep.title : ''} ${ep.long_title || ''}`.trim();
  const coverUrl = ep.cover || sResult.cover || '';
  const durationSec = ep.duration ? Math.round(ep.duration / 1000) : 0;
  const author = sResult.up_info?.uname || '哔哩哔哩影视';
  const authorAvatar = sResult.up_info?.avatar || '';

  // 请求 PGC 播放流
  const playUrl = `https://api.bilibili.com/pgc/player/web/playurl?bvid=${bvid}&cid=${cid}${epId ? `&ep_id=${epId}` : ''}&qn=127&fnval=4048&fourk=1&try_look=1`;
  const playResp = await fetch(playUrl, {
    headers: {
      'User-Agent': PC_UA,
      'Referer': 'https://www.bilibili.com',
      ...(cookieHeader ? { Cookie: cookieHeader } : {}),
    },
  });
  if (!playResp.ok) {
    throw new Error(`获取 B 站影视播放流接口异常: HTTP ${playResp.status}`);
  }
  const playRes = await playResp.json();

  const playData = playRes.result || playRes.data;
  if (playRes.code === -10403 || playRes.message?.includes('大会员')) {
    throw new Error('检测到该作品为 B 站大会员专享内容，请点击右上角「⚙️ B站画质设置」填入带有大会员权限的 Cookie 后重新解析');
  }
  if (!playData) {
    throw new Error(playRes.message || '获取 B 站影视播放流失败');
  }

  const isPreview = playData.is_preview === 1 && !playData.has_paid;
  const resolutions: MediaResolutionOption[] = [];
  let primaryAudioUrl: string | undefined = undefined;

  const qnDescMap: Record<number, string> = {
    127: '8K 超高清',
    125: 'HDR 真彩',
    120: '4K 超清',
    116: '1080P 60帧',
    80: '1080P 超清',
    64: '720P 高清',
    32: '480P 清晰',
    16: '360P 流畅',
  };

  // 1. DASH
  if (playData.dash) {
    const dash = playData.dash;
    const audios = (dash.audio || []).sort((a: any, b: any) => (b.bandwidth || 0) - (a.bandwidth || 0));
    if (audios.length > 0) primaryAudioUrl = audios[0].baseUrl || audios[0].backupUrl?.[0];

    const videos = (dash.video || []).sort((a: any, b: any) => (b.bandwidth || 0) - (a.bandwidth || 0));
    const seenQn = new Set<number>();
    videos.forEach((v: any, idx: number) => {
      const qn = v.id;
      if (seenQn.has(qn)) return;
      seenQn.add(qn);
      const desc = qnDescMap[qn] || `${qn}P`;
      const w = v.width;
      const h = v.height;
      const vUrl = v.baseUrl || v.backupUrl?.[0];
      if (!vUrl) return;

      resolutions.push({
        id: `bili_pgc_${qn}_${idx}`,
        label: `${desc}${w && h ? ` (${w}×${h})` : ''}${idx === 0 ? ' · 最佳原画' : ''}${isPreview ? ' (试看片段)' : ''}`,
        quality: qn,
        videoUrl: vUrl,
        audioUrl: primaryAudioUrl,
        width: w,
        height: h,
        bitrate: v.bandwidth,
        isDefault: idx === 0,
        needsAudioMerge: Boolean(primaryAudioUrl),
      });
    });
  }

  // 2. DURL 兜底兼容
  if (resolutions.length === 0 && playData.durl?.[0]?.url) {
    const curQn = playData.quality || 80;
    const curSize = playData.durl[0].size;
    resolutions.push({
      id: `pgc_${curQn}`,
      label: `${qnDescMap[curQn] || curQn + 'P'}${isPreview ? ' (试看片段 · 需大会员配置Cookie看全片)' : ' · 兼容直连'}`,
      quality: curQn,
      videoUrl: playData.durl[0].url,
      sizeEstimated: curSize ? `${(curSize / (1024 * 1024)).toFixed(1)} MB` : undefined,
      isDefault: true,
      needsAudioMerge: false,
    });
  }

  return {
    platform: 'bilibili',
    platformName: '哔哩哔哩',
    title: partTitle,
    desc: isPreview
      ? '⚠️ 本视频为 B 站大会员专享影视/番剧（当前免登录仅提供预览试看片段）。如需提取完整原画，请点击右上角「⚙️ B站画质设置」配置大会员 Cookie。'
      : sResult.evaluate || sResult.title || '',
    author,
    authorAvatar,
    coverUrl,
    durationSec,
    videoUrl: resolutions[0]?.videoUrl,
    audioUrl: primaryAudioUrl,
    resolutions: resolutions.length > 0 ? resolutions : undefined,
    selectedResolutionId: resolutions[0]?.id,
    needsAudioMerge: resolutions[0]?.needsAudioMerge ?? false,
    originalUrl: targetUrl,
    headers: {
      'User-Agent': PC_UA,
      'Referer': 'https://www.bilibili.com/',
    },
  };
}

async function parseBilibili(targetUrl: string, options?: { bilibiliCookie?: string }): Promise<ParsedMediaInfo> {
  let realUrl = targetUrl;
  if (realUrl.includes('b23.tv')) {
    const headRes = await fetch(realUrl, {
      redirect: 'manual',
      headers: { 'User-Agent': PC_UA },
    });
    const loc = headRes.headers.get('location');
    if (loc) realUrl = loc;
  }

  // 优先匹配番剧/影视链接 (bangumi/play/ep... 或 ss...)
  if (/bangumi\/play\/(?:ep|ss)\d+/i.test(realUrl)) {
    return await parseBilibiliPgc(targetUrl, realUrl, options);
  }

  // 支持 B 站动态/图文链接（/opus/{id}）尝试提取其中内嵌的视频 BV 号或给出清晰提示
  const opusMatch = realUrl.match(/\/opus\/(\d+)/i);
  if (opusMatch && !/(BV[a-zA-Z0-9]{10}|av\d+)/i.test(realUrl)) {
    try {
      const opusResp = await fetch(`https://www.bilibili.com/opus/${opusMatch[1]}`, {
        headers: {
          'User-Agent': PC_UA,
          'Referer': 'https://www.bilibili.com/',
          ...(options?.bilibiliCookie ? { Cookie: options.bilibiliCookie } : {}),
        },
        signal: AbortSignal.timeout(5000),
      });
      if (opusResp.ok) {
        const opusHtml = await opusResp.text();
        const embeddedBv = opusHtml.match(/(BV[a-zA-Z0-9]{10})/i);
        if (embeddedBv) {
          realUrl = `https://www.bilibili.com/video/${embeddedBv[1]}`;
        }
      }
    } catch {}
    if (!/(BV[a-zA-Z0-9]{10}|av\d+)/i.test(realUrl)) {
      throw new Error('该链接为 B 站图文/动态页面（/opus/），未检测到关联视频流，请粘贴含 BV/AV 号的视频链接');
    }
  }

  const bvMatch = realUrl.match(/(BV[a-zA-Z0-9]{10})/i);
  let bvid = bvMatch ? bvMatch[1] : '';
  if (!bvid) {
    const avMatch = realUrl.match(/av(\d+)/i);
    if (avMatch) {
      bvid = `av${avMatch[1]}`;
    }
  }
  if (!bvid) {
    throw new Error('未能从链接中解析出有效的 Bilibili BV 或 AV 号');
  }

  // 检查是否指定了分 P (如 ?p=2 或 &p=2)
  const pMatch = realUrl.match(/[?&]p=(\d+)/);
  const targetPage = pMatch ? parseInt(pMatch[1], 10) : 1;

  // 1. 获取视频基本信息与分 P cid
  const viewResp = await fetch(
    `https://api.bilibili.com/x/web-interface/view?bvid=${bvid.startsWith('BV') ? bvid : ''}&aid=${bvid.startsWith('av') ? bvid.slice(2) : ''}`,
    {
      headers: { 'User-Agent': PC_UA, 'Referer': 'https://www.bilibili.com' },
    }
  );
  if (!viewResp.ok) {
    throw new Error(`获取 B 站视频接口响应异常状态码: HTTP ${viewResp.status}`);
  }
  const viewRes = await viewResp.json();

  if (viewRes.code === -10403 || viewRes.message?.includes('大会员') || viewRes.message?.includes('充电')) {
    throw new Error('该视频为 B 站大会员或充电专享内容，请点击右上角「⚙️ B站画质设置」配置有效账号 Cookie 后再试');
  }

  if (viewRes.code !== 0 || !viewRes.data) {
    throw new Error(viewRes.message || '获取 B 站视频信息失败');
  }

  const d = viewRes.data;
  let cid = d.cid;
  let partTitle = d.title || 'B站作品';
  let durationSec = d.duration || 0;

  if (d.pages && d.pages.length > 0) {
    const matchedPage = d.pages.find((p: any) => p.page === targetPage) || d.pages[0];
    cid = matchedPage.cid;
    if (matchedPage.part && d.pages.length > 1) {
      partTitle = `${d.title} (P${matchedPage.page} - ${matchedPage.part})`;
    }
    if (matchedPage.duration) {
      durationSec = matchedPage.duration;
    }
  }

  // 2. 请求 DASH 模式 (fnval=4048&fourk=1&try_look=1) 支持免登录 1080P/720P 及会员 4K/1080P60
  const cookieHeader = (options?.bilibiliCookie || '').trim();
  const playUrl = `https://api.bilibili.com/x/player/playurl?bvid=${d.bvid || bvid}&cid=${cid}&qn=127&fnval=4048&fourk=1&try_look=1`;
  const playResp = await fetch(playUrl, {
    headers: {
      'User-Agent': PC_UA,
      'Referer': 'https://www.bilibili.com',
      ...(cookieHeader ? { Cookie: cookieHeader } : {}),
    },
  });
  if (!playResp.ok) {
    throw new Error(`获取 B 站视频播放流接口响应异常: HTTP ${playResp.status}`);
  }
  const playRes = await playResp.json();

  if (playRes.code === -10403 || playRes.message?.includes('大会员')) {
    throw new Error('检测到该视频为 B 站大会员专享内容，请点击右上角「⚙️ B站画质设置」填入带有大会员权限的 Cookie 后重新解析');
  }

  const resolutions: MediaResolutionOption[] = [];
  let primaryAudioUrl: string | undefined = undefined;
  let audioBandwidth = 128000;

  const qnDescMap: Record<number, string> = {
    127: '8K 超高清',
    125: 'HDR 真彩',
    120: '4K 超清',
    116: '1080P 60帧',
    80: '1080P 超清',
    64: '720P 高清',
    32: '480P 清晰',
    16: '360P 流畅',
  };

  // 优先解析 DASH 格式视频轨与音频轨
  if (playRes.data?.dash) {
    const dash = playRes.data.dash;
    const audios: any[] = (dash.audio || []).sort((a: any, b: any) => (b.bandwidth || 0) - (a.bandwidth || 0));

    // 智能探针：过滤未登录用户可能收到的 18 字节空占位音频桩，锁定真实最高音质音频流
    if (audios.length > 0) {
      const audioChecks = await Promise.all(
        audios.map(async (a: any) => {
          const u = a.baseUrl || a.backupUrl?.[0];
          if (!u) return { audio: a, valid: false, length: 0, url: '' };
          try {
            const h = await fetch(u, {
              method: 'HEAD',
              headers: {
                'User-Agent': PC_UA,
                'Referer': 'https://www.bilibili.com',
                ...(cookieHeader ? { Cookie: cookieHeader } : {}),
              },
            });
            const len = parseInt(h.headers.get('content-length') || '0', 10);
            return { audio: a, valid: len > 1000, length: len, url: u };
          } catch {
            return { audio: a, valid: true, length: 0, url: u };
          }
        })
      );

      const validAudio = audioChecks.find((c) => c.valid);
      if (validAudio) {
        primaryAudioUrl = validAudio.url;
        audioBandwidth = validAudio.audio.bandwidth || 128000;
      } else {
        primaryAudioUrl = audios[0].baseUrl || audios[0].backupUrl?.[0];
      }
    }

    // 按清晰度分组：优先保留 H.264/AVC (codecid: 7) 兼容性最佳流或更高码率流
    const videos: any[] = dash.video || [];
    const qnMap = new Map<number, any>();
    for (const v of videos) {
      const qn = v.id;
      const existing = qnMap.get(qn);
      if (!existing) {
        qnMap.set(qn, v);
      } else {
        // 如果当前是 AVC (7) 且已存不是，或同编码但码率更高，则更新
        if (v.codecid === 7 && existing.codecid !== 7) {
          qnMap.set(qn, v);
        } else if (v.codecid === existing.codecid && (v.bandwidth || 0) > (existing.bandwidth || 0)) {
          qnMap.set(qn, v);
        }
      }
    }

    const sortedQns = Array.from(qnMap.keys()).sort((a, b) => b - a);
    sortedQns.forEach((qn, idx) => {
      const v = qnMap.get(qn)!;
      const desc = qnDescMap[qn] || `${qn}P`;
      const w = v.width;
      const h = v.height;
      const vUrl = v.baseUrl || v.backupUrl?.[0];
      if (!vUrl) return;

      const totalBandwidth = (v.bandwidth || 0) + (primaryAudioUrl ? audioBandwidth : 0);
      const estBytes = durationSec > 0 && totalBandwidth > 0 ? (totalBandwidth * durationSec) / 8 : undefined;
      const sizeEstimated = estBytes ? `${(estBytes / (1024 * 1024)).toFixed(1)} MB` : undefined;

      let format = 'mp4';
      if (v.codecs?.includes('hev') || v.codecid === 12) format = 'h265';
      else if (v.codecs?.includes('avc') || v.codecid === 7) format = 'h264';
      else if (v.codecs?.includes('av01') || v.codecid === 13) format = 'av1';

      resolutions.push({
        id: `bili_${qn}_${v.codecid || idx}`,
        label: `${desc}${w && h ? ` (${w}×${h})` : ''}${idx === 0 ? ' · 最佳超清原画' : ''}`,
        quality: qn,
        videoUrl: vUrl,
        audioUrl: primaryAudioUrl,
        width: w,
        height: h,
        bitrate: v.bandwidth,
        format,
        sizeEstimated,
        isDefault: idx === 0,
        needsAudioMerge: Boolean(primaryAudioUrl),
      });
    });
  }

  // 若 DASH 为空或受限，平滑降级使用 durl 直连
  if (resolutions.length === 0 && playRes.data?.durl?.[0]?.url) {
    const curQn = playRes.data.quality || 80;
    const curSize = playRes.data.durl[0].size;
    resolutions.push({
      id: `${curQn}p`,
      label: `${qnDescMap[curQn] || curQn + 'P'} · 兼容直连`,
      quality: curQn,
      videoUrl: playRes.data.durl[0].url,
      sizeEstimated: curSize ? `${(curSize / (1024 * 1024)).toFixed(1)} MB` : undefined,
      isDefault: true,
      needsAudioMerge: false,
    });
  }

  const primaryVideoUrl = resolutions[0]?.videoUrl || playRes.data?.durl?.[0]?.url || undefined;

  return {
    platform: 'bilibili',
    platformName: '哔哩哔哩',
    title: partTitle,
    desc: d.desc || '',
    author: d.owner?.name || '未知UP主',
    authorAvatar: d.owner?.face || '',
    coverUrl: d.pic || '',
    durationSec: durationSec,
    videoUrl: primaryVideoUrl,
    audioUrl: primaryAudioUrl,
    resolutions: resolutions.length > 0 ? resolutions : undefined,
    selectedResolutionId: resolutions[0]?.id,
    needsAudioMerge: resolutions[0]?.needsAudioMerge ?? false,
    originalUrl: targetUrl,
    headers: {
      'User-Agent': PC_UA,
      'Referer': 'https://www.bilibili.com/',
    },
  };
}

// ---- 3. 快手解析器（支持短链多级跳转与 Apollo GraphQL 状态解析） ----
async function parseKuaishou(targetUrl: string): Promise<ParsedMediaInfo> {
  let target = targetUrl;
  for (let i = 0; i < 5; i++) {
    try {
      const res = await fetch(target, {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'User-Agent': PC_UA,
          'Referer': 'https://v.kuaishou.com/',
        },
      });
      const loc = res.headers.get('location');
      if (loc) {
        target = loc.startsWith('http') ? loc : new URL(loc, target).href;
      } else {
        break;
      }
    } catch {
      break;
    }
  }

  const pageRes = await fetch(target, {
    headers: {
      'User-Agent': PC_UA,
      'Referer': 'https://www.kuaishou.com/',
      'Cookie': 'did=web_' + Math.random().toString(36).slice(2),
    },
  });
  const html = await pageRes.text();

  const apolloIdx = html.indexOf('window.__APOLLO_STATE__');
  if (apolloIdx === -1) {
    throw new Error('未能在快手页面提取到有效数据结构，可能作品已下架');
  }

  const start = html.indexOf('{', apolloIdx);
  let depth = 0;
  let end = -1;
  for (let i = start; i < html.length; i++) {
    if (html[i] === '{') depth++;
    else if (html[i] === '}') {
      depth--;
      if (depth === 0) {
        end = i + 1;
        break;
      }
    }
  }

  if (end === -1) {
    throw new Error('解析快手数据结构失败');
  }

  const rawStr = html.slice(start, end).trim();
  const data = JSON.parse(rawStr);
  const client = data['defaultClient'] || data;

  let photo: any = null;
  let authorObj: any = null;

  for (const k of Object.keys(client)) {
    const item = client[k];
    if (k.startsWith('VisionVideoDetailPhoto:')) {
      photo = item;
    } else if (k.startsWith('VisionVideoDetailAuthor:')) {
      authorObj = item;
    }
  }

  if (!photo) {
    throw new Error('未能在快手作品中找到视频或图文资源');
  }

  const title = photo.caption || '快手作品';
  const desc = photo.caption || '';
  const author = authorObj?.name || '快手创作者';
  const authorAvatar = authorObj?.headerUrl || '';
  const coverUrl = photo.coverUrl || '';
  const durationSec = photo.duration ? Math.round(photo.duration / 1000) : undefined;

  const resolutions: MediaResolutionOption[] = [];

  // 1. 尝试从 photo.manifest 或 photo.manifestStr 中解析出多分辨率 representation 集合
  let manifestObj: any = photo.manifest || null;
  if (typeof manifestObj === 'string') {
    try {
      manifestObj = JSON.parse(manifestObj);
    } catch {}
  }
  if (!manifestObj && photo.manifestStr) {
    try {
      manifestObj = JSON.parse(photo.manifestStr);
    } catch {}
  }

  const representations: any[] = [];
  if (manifestObj && Array.isArray(manifestObj.adaptationSet)) {
    for (const ad of manifestObj.adaptationSet) {
      if (Array.isArray(ad.representation)) {
        representations.push(...ad.representation);
      }
    }
  }

  if (representations.length > 0) {
    // 按码率与分辨率降序排列
    representations.sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0) || (b.height || 0) - (a.height || 0));
    representations.forEach((rep, idx) => {
      const u = rep.url;
      if (!u) return;
      const w = rep.width;
      const h = rep.height;
      const qLabel = rep.qualityLabel || (h ? `${h}P` : `规格 ${idx + 1}`);
      const estBytes = rep.bitrate && durationSec ? (rep.bitrate * durationSec) / 8 : undefined;
      const sizeEstimated = estBytes ? `${(estBytes / (1024 * 1024)).toFixed(1)} MB` : undefined;
      const isH265 = rep.mediaType?.includes('hevc') || rep.id?.includes('h265') || rep.url?.includes('h265');

      resolutions.push({
        id: `ks_${rep.id || idx}`,
        label: `${qLabel}${w && h ? ` (${w}×${h})` : ''}${idx === 0 ? ' · 最佳超清' : ''}`,
        videoUrl: u,
        width: w,
        height: h,
        bitrate: rep.bitrate,
        format: isH265 ? 'h265' : 'mp4',
        sizeEstimated,
        isDefault: idx === 0,
        needsAudioMerge: false,
      });
    });
  }

  // 2. 若未从 manifest 解析出多清晰度，保底使用 photoH265Url 与 photoUrl
  if (resolutions.length === 0) {
    if (photo.photoH265Url) {
      resolutions.push({
        id: 'h265',
        label: '超清原画 (H.265 编码)',
        videoUrl: photo.photoH265Url,
        format: 'h265',
        isDefault: true,
        needsAudioMerge: false,
      });
    }
    if (photo.photoUrl && photo.photoUrl !== photo.photoH265Url) {
      resolutions.push({
        id: 'h264',
        label: '标准高清 (H.264 编码)',
        videoUrl: photo.photoUrl,
        format: 'h264',
        isDefault: resolutions.length === 0,
        needsAudioMerge: false,
      });
    }
  }

  const primaryVideoUrl = resolutions[0]?.videoUrl || photo.photoUrl || photo.photoH265Url || undefined;

  return {
    platform: 'kuaishou',
    platformName: '快手',
    mediaType: 'video',
    title,
    desc,
    author,
    authorAvatar,
    coverUrl,
    videoUrl: primaryVideoUrl,
    durationSec,
    resolutions: resolutions.length > 0 ? resolutions : undefined,
    selectedResolutionId: resolutions[0]?.id,
    originalUrl: targetUrl,
    headers: {
      'User-Agent': PC_UA,
      'Referer': 'https://www.kuaishou.com/',
    },
  };
}

// ---- 4. 小红书解析器（PC/移动双端协同 + 内置扫码/Cookie 持久化会话 + Vue3 响应式安全解包 + 4K 原片直取） ----
const XHS_PC_PARTITION = 'persist:xhs_pc_session';
const XHS_MOBILE_PARTITION = 'persist:xhs_mobile_session';

export async function syncXhsCookieToSession(cookieStr: string): Promise<void> {
  const pairs = parseXhsCookieInput(cookieStr);
  const ses = session.fromPartition(XHS_PC_PARTITION);
  if (pairs.length === 0) return;

  for (const item of pairs) {
    try {
      await ses.cookies.set({
        url: 'https://www.xiaohongshu.com',
        name: item.name,
        value: item.value,
        domain: item.domain,
        path: item.path,
      });
    } catch {}
  }
}

export async function getXhsSessionCookieHeader(customCookie?: string): Promise<string> {
  const map = new Map<string, string>();
  try {
    const ses = session.fromPartition(XHS_PC_PARTITION);
    const cookies = await ses.cookies.get({ domain: 'xiaohongshu.com' });
    for (const c of cookies) {
      if (c.name && c.value != null) {
        map.set(c.name, c.value);
      }
    }
  } catch {}

  if (customCookie && customCookie.trim()) {
    for (const p of parseXhsCookieInput(customCookie)) {
      map.set(p.name, p.value);
    }
  }

  return Array.from(map.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

export async function clearXhsSession(): Promise<void> {
  for (const part of [XHS_PC_PARTITION, XHS_MOBILE_PARTITION]) {
    try {
      const ses = session.fromPartition(part);
      await ses.clearStorageData({ storages: ['cookies', 'localstorage'] });
    } catch {}
  }
}

/**
 * 打开内置小红书扫码登录窗口：
 * 用户扫码后自动捕获已登录账号信息（非 guest）及完整 Cookie，持久化到 persist:xhs_pc_session 后自动关闭窗口。
 */
export async function openXhsLoginWindow(parentWindow?: BrowserWindow | null): Promise<{
  ok: boolean;
  loggedIn: boolean;
  canceled?: boolean;
  nickname?: string;
  userId?: string;
  cookie?: string;
}> {
  const ses = session.fromPartition(XHS_PC_PARTITION);

  return new Promise((resolve) => {
    let settled = false;
    const win = new BrowserWindow({
      width: 980,
      height: 740,
      minWidth: 720,
      minHeight: 560,
      title: '小红书扫码登录 — Jaygo AU (登录后将自动关闭)',
      parent: parentWindow && !parentWindow.isDestroyed() ? parentWindow : undefined,
      autoHideMenuBar: true,
      webPreferences: {
        partition: XHS_PC_PARTITION,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });

    const cleanup = () => {
      clearInterval(pollTimer);
      clearTimeout(timeoutTimer);
      try {
        if (!win.isDestroyed()) win.destroy();
      } catch {}
    };

    const finish = (res: {
      ok: boolean;
      loggedIn: boolean;
      canceled?: boolean;
      nickname?: string;
      userId?: string;
      cookie?: string;
    }) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(res);
    };

    win.on('closed', () => {
      if (!settled) {
        finish({ ok: false, loggedIn: false, canceled: true });
      }
    });

    // 超过 5 分钟自动关闭防止长时间挂起
    const timeoutTimer = setTimeout(() => {
      finish({ ok: false, loggedIn: false, canceled: true });
    }, 300000);

    win.loadURL('https://www.xiaohongshu.com/login', { userAgent: PC_UA }).catch(() => {});

    const pollTimer = setInterval(async () => {
      if (settled || win.isDestroyed()) {
        clearInterval(pollTimer);
        return;
      }
      try {
        const userJson = await win.webContents.executeJavaScript(`(() => {
          const toPlain = (obj, depth = 0, seen = new WeakSet()) => {
            if (obj === null || typeof obj !== 'object') return obj;
            if (depth > 6 || seen.has(obj)) return undefined;
            seen.add(obj);
            if (obj.__v_isRef || ('_value' in obj && ('dep' in obj || 'deps' in obj))) {
              return toPlain(obj._rawValue !== undefined ? obj._rawValue : obj.value, depth + 1, seen);
            }
            if (obj.__v_raw) return toPlain(obj.__v_raw, depth + 1, seen);
            if (Array.isArray(obj)) return obj.map(x => toPlain(x, depth + 1, seen));
            const out = {};
            for (const k of Object.keys(obj)) {
              if (k === 'dep' || k === 'deps' || k === 'sub' || k.startsWith('__v_')) continue;
              const v = toPlain(obj[k], depth + 1, seen);
              if (v !== undefined) out[k] = v;
            }
            return out;
          };
          const u = toPlain(window.__INITIAL_STATE__?.user);
          if (!u) return '';
          return JSON.stringify({
            loggedIn: Boolean(u.loggedIn),
            guest: u.userInfo?.guest,
            userId: u.userInfo?.userId || u.userInfo?.user_id || '',
            nickname: u.userInfo?.nickname || u.userInfo?.nickName || '',
          });
        })()`);

        if (userJson) {
          const info = JSON.parse(userJson);
          if (info.loggedIn && info.guest === false) {
            const cookies = await ses.cookies.get({ domain: 'xiaohongshu.com' });
            const cookieStr = cookies.map((c) => `${c.name}=${c.value}`).join('; ');
            finish({
              ok: true,
              loggedIn: true,
              nickname: info.nickname || '小红书用户',
              userId: info.userId || '',
              cookie: cookieStr,
            });
          }
        }
      } catch {}
    }, 700);
  });
}

function normalizeXhsNoteObj(raw: any): any | null {
  if (!raw || typeof raw !== 'object') return null;
  // 兼容 /api/sns/web/v1/feed 返回的 note_card snake_case 结构
  if (raw.note_card) raw = raw.note_card;
  const imageList = raw.imageList || raw.image_list;
  const title = raw.title || raw.display_title;
  const user = raw.user;
  const video = raw.video;
  const noteId = raw.noteId || raw.note_id || raw.id;
  if (!noteId && !title && !raw.desc && !(Array.isArray(imageList) && imageList.length > 0) && !video) {
    return null;
  }
  return {
    ...raw,
    noteId,
    title,
    user,
    video,
    imageList,
  };
}

async function fetchXhsNoteWithBrowser(
  targetLoadUrl: string,
  preferredNoteId: string,
  usePcSession: boolean
): Promise<{ note: any | null; hitAuthWall: boolean }> {
  return await new Promise((resolve) => {
    let settled = false;
    let hitAuthWall = false;
    let cdpNote: any = null;

    const ua = usePcSession ? PC_UA : MOBILE_UA;
    const partition = usePcSession ? XHS_PC_PARTITION : XHS_MOBILE_PARTITION;

    const win = new BrowserWindow({
      show: false,
      width: usePcSession ? 1280 : 390,
      height: usePcSession ? 800 : 844,
      webPreferences: {
        offscreen: true,
        partition,
      },
    });

    const cleanup = () => {
      clearTimeout(timer);
      try {
        if (win.webContents.debugger.isAttached()) {
          win.webContents.debugger.detach();
        }
      } catch {}
      try {
        if (!win.isDestroyed()) win.destroy();
      } catch {}
    };

    const finish = (note: any | null, authBlocked: boolean) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({ note, hitAuthWall: authBlocked });
    };

    const timer = setTimeout(() => {
      finish(cdpNote, hitAuthWall);
    }, 10000);

    win.webContents.on('will-navigate', (e, navUrl) => {
      if (!navUrl.startsWith('http')) {
        e.preventDefault();
        return;
      }
      if (isXhsAuthWallUrlOrContent(navUrl)) {
        hitAuthWall = true;
      }
    });

    win.webContents.on('did-redirect-navigation', (_e, navUrl) => {
      if (isXhsAuthWallUrlOrContent(navUrl)) {
        hitAuthWall = true;
      }
    });

    // 通过 CDP 捕获 XHS Web 详情/Feed 接口返回，绕开仅靠 DOM Hydration 时序不稳定的问题
    const pendingReqs = new Map<string, string>();
    try {
      const cdp = win.webContents.debugger;
      cdp.attach('1.3');
      cdp.sendCommand('Network.enable');
      cdp.on('message', async (_event, method, params) => {
        if (method === 'Network.responseReceived') {
          const u = params.response?.url || '';
          if (u.includes('/api/sns/web/v1/feed') || u.includes('/api/sns/web/v1/note/detail')) {
            pendingReqs.set(params.requestId, u);
          }
        } else if (method === 'Network.loadingFinished' && pendingReqs.has(params.requestId)) {
          try {
            const bodyObj = await cdp.sendCommand('Network.getResponseBody', { requestId: params.requestId });
            if (bodyObj?.body) {
              const rawText = bodyObj.base64Encoded
                ? Buffer.from(bodyObj.body, 'base64').toString('utf-8')
                : bodyObj.body;
              const json = JSON.parse(rawText);
              const candidate = json?.data?.items?.[0] || json?.data;
              const normalized = normalizeXhsNoteObj(candidate);
              if (normalized) {
                cdpNote = normalized;
              }
            }
          } catch {}
        }
      });
    } catch {}

    win.loadURL(targetLoadUrl, { userAgent: ua }).catch(() => {});

    let pollCount = 0;
    const interval = setInterval(async () => {
      if (settled || win.isDestroyed()) {
        clearInterval(interval);
        return;
      }
      pollCount++;
      if (cdpNote) {
        clearInterval(interval);
        finish(cdpNote, false);
        return;
      }
      try {
        const resJson = await win.webContents.executeJavaScript(`(() => {
          const toPlain = (obj, depth = 0, seen = new WeakSet()) => {
            if (obj === null || typeof obj !== 'object') return obj;
            if (depth > 8 || seen.has(obj)) return undefined;
            seen.add(obj);
            if (obj.__v_isRef || ('_value' in obj && ('dep' in obj || 'deps' in obj))) {
              return toPlain(obj._rawValue !== undefined ? obj._rawValue : obj.value, depth + 1, seen);
            }
            if (obj.__v_raw) return toPlain(obj.__v_raw, depth + 1, seen);
            if (Array.isArray(obj)) return obj.map(x => toPlain(x, depth + 1, seen));
            const out = {};
            for (const k of Object.keys(obj)) {
              if (k === 'dep' || k === 'deps' || k === 'sub' || k.startsWith('__v_')) continue;
              const v = toPlain(obj[k], depth + 1, seen);
              if (v !== undefined) out[k] = v;
            }
            return out;
          };

          const st = window.__INITIAL_STATE__;
          const prefId = ${JSON.stringify(preferredNoteId || '')};
          let found = toPlain(st?.noteData?.data?.noteData) || null;
          if (!found && st?.note?.noteDetailMap) {
            const nm = toPlain(st.note.noteDetailMap);
            if (prefId && nm?.[prefId]?.note) {
              const cand = nm[prefId].note;
              if (cand.noteId || cand.title || cand.desc || cand.imageList?.length || cand.video) found = cand;
            }
            if (!found && nm) {
              for (const k of Object.keys(nm)) {
                if (!k || k === 'undefined' || k === 'null') continue;
                const cand = nm[k]?.note || nm[k];
                if (cand && (cand.noteId || cand.title || cand.desc || cand.imageList?.length || cand.video)) {
                  found = cand;
                  break;
                }
              }
            }
          }
          const userInfo = toPlain(st?.user?.userInfo);
          const loggedIn = Boolean(toPlain(st?.user?.loggedIn)) && userInfo?.guest === false;
          const bodyText = (document.body?.innerText || '').slice(0, 300);
          return JSON.stringify({
            url: location.href,
            loggedIn,
            bodyText,
            note: found,
          });
        })()`);

        if (resJson) {
          const data = JSON.parse(resJson);
          const normalized = normalizeXhsNoteObj(data.note);
          if (normalized) {
            clearInterval(interval);
            finish(normalized, false);
            return;
          }
          if (isXhsAuthWallUrlOrContent(data.url, data.bodyText) && (!data.loggedIn || pollCount >= 4)) {
            hitAuthWall = true;
            clearInterval(interval);
            finish(null, true);
            return;
          }
        }
      } catch {}
    }, 300);
  });
}

async function parseXiaohongshu(
  targetUrl: string,
  options?: { xhsCookie?: string; xhsLoggedIn?: boolean }
): Promise<ParsedMediaInfo> {
  let fullUrl = targetUrl;

  // 1. 若输入为 xhslink 短链，使用 MOBILE_UA 追踪重定向直至拿到包含笔记 ID 的长链（保留 xsec_token 等参数）
  const xhsNotePathRe = /(?:discovery\/item|explore|user\/profile\/[a-zA-Z0-9]+)\/([a-zA-Z0-9]{24})/i;
  for (let i = 0; i < 6; i++) {
    if (xhsNotePathRe.test(fullUrl)) {
      break;
    }
    try {
      const res = await fetch(fullUrl, {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'User-Agent': MOBILE_UA,
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'zh-CN,zh-Hans;q=0.9',
        },
        signal: AbortSignal.timeout(4000),
      });
      const loc = res.headers.get('location');
      if (loc) {
        if (!loc.startsWith('http')) {
          if (loc.startsWith('/')) {
            fullUrl = new URL(loc, fullUrl).href;
          } else {
            break;
          }
        } else {
          fullUrl = loc;
        }
      } else {
        break;
      }
    } catch {
      break;
    }
  }

  // 2. 同步用户手动粘贴的小红书 Cookie 并整理双端 URL
  if (options?.xhsCookie?.trim()) {
    await syncXhsCookieToSession(options.xhsCookie);
  }
  const cookieHeader = await getXhsSessionCookieHeader(options?.xhsCookie);
  const hasAuthCredentials = Boolean(
    options?.xhsCookie?.trim() ||
    options?.xhsLoggedIn ||
    cookieHeader.includes('customerClientId=') ||
    cookieHeader.includes('id_token=')
  );

  const { noteId, pcUrl, mobileUrl } = normalizeXhsUrls(fullUrl);
  let note: any = null;
  let detectedAuthWall = false;

  // 3A. 若已持有登录态 Cookie，优先使用 PC 端 /explore/ 路由 SSR 提取
  if (hasAuthCredentials) {
    for (const candidateUrl of [pcUrl, mobileUrl]) {
      try {
        const pageRes = await fetch(candidateUrl, {
          headers: {
            'User-Agent': PC_UA,
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'zh-CN,zh-Hans;q=0.9',
            'Referer': 'https://www.xiaohongshu.com/',
            ...(cookieHeader ? { Cookie: cookieHeader } : {}),
          },
          signal: AbortSignal.timeout(5000),
        });
        const html = await pageRes.text();
        note = normalizeXhsNoteObj(parseXhsInitialStateFromHtml(html, noteId));
        if (note) break;
        if (isXhsAuthWallUrlOrContent(pageRes.url, html)) {
          detectedAuthWall = true;
        }
      } catch {}
    }

    // 若 SSR HTML 未直接内嵌笔记数据，启用带持久化登录分区的 PC BrowserWindow（含 CDP /feed 接口拦截）
    if (!note) {
      const browserRes = await fetchXhsNoteWithBrowser(pcUrl, noteId, true);
      note = browserRes.note;
      if (browserRes.hitAuthWall) detectedAuthWall = true;
    }
  }

  // 3B. 未登录或 PC 登录态失效时，快速试探移动端免登录 SSR（若触发登录墙则立即中断，绝不傻等超时）
  if (!note && !detectedAuthWall) {
    try {
      const pageRes = await fetch(mobileUrl, {
        headers: {
          'User-Agent': MOBILE_UA,
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'zh-CN,zh-Hans;q=0.9',
          'Referer': 'https://www.xiaohongshu.com/',
        },
        signal: AbortSignal.timeout(4500),
      });
      const html = await pageRes.text();
      note = normalizeXhsNoteObj(parseXhsInitialStateFromHtml(html, noteId));
      if (!note && isXhsAuthWallUrlOrContent(pageRes.url, html)) {
        detectedAuthWall = true;
      }
    } catch {}

    // 仅当 HTTP 阶段尚未确认拦截且未被登录墙阻断时，启动隐藏窗口渲染兜底
    if (!note && !detectedAuthWall) {
      const mobBrowserRes = await fetchXhsNoteWithBrowser(mobileUrl, noteId, false);
      note = mobBrowserRes.note;
      if (mobBrowserRes.hitAuthWall) detectedAuthWall = true;
    }
  }

  if (!note) {
    if (detectedAuthWall || !hasAuthCredentials) {
      throw new Error(
        `${XHS_LOGIN_REQUIRED_PREFIX} ${
          hasAuthCredentials
            ? '小红书登录凭证已过期或当前链接需要重新验证，请点击「📕 小红书登录设置」重新扫码登录后再提取'
            : '小红书网页版链接目前强制要求登录验证（未登录会被拦截到登录页），请点击「📕 一键扫码登录小红书」后即可直接提取下载'
        }`
      );
    }
    throw new Error('未能在小红书页面获取到有效笔记数据，请确认分享链接有效或作品未被删除');
  }

  const isVideo = note.type === 'video' || Boolean(note.video);
  const title = (note.title || (note.desc ? note.desc.slice(0, 40) : '小红书笔记')).trim();
  const desc = note.desc || '';
  const author = note.user?.nickName || note.user?.nickname || '小红书薯友';
  const authorAvatar = (note.user?.avatar || note.user?.image || '').replace(/^http:\/\//i, 'https://');
  const durationSec = note.video?.capa?.duration || note.video?.media?.video?.duration || undefined;

  let videoUrl: string | undefined = undefined;
  const resolutions: MediaResolutionOption[] = [];

  if (isVideo && note.video) {
    // 1. 终极通道：探测小红书创作者上传的未压缩原片母带 (consumer.originVideoKey，支持 4K/2K 200MB+ 源流)
    const originKey: string | undefined = note.video.consumer?.originVideoKey || note.video.originVideoKey;
    let origW = 0;
    let origH = 0;
    if (note.video.mediaV2) {
      try {
        const mv2 = typeof note.video.mediaV2 === 'string' ? JSON.parse(note.video.mediaV2) : note.video.mediaV2;
        origW = mv2?.video?.width || 0;
        origH = mv2?.video?.height || 0;
      } catch {}
    }

    if (originKey) {
      const cdnHosts = ['sns-video-bd.xhscdn.com', 'sns-video-hw.xhscdn.com', 'sns-video-al.xhscdn.com'];
      const probeResults = await Promise.all(
        cdnHosts.map(async (host) => {
          const candidateUrl = `https://${host}/${originKey}`;
          try {
            const ctrl = new AbortController();
            const t = setTimeout(() => ctrl.abort(), 3000);
            const hRes = await fetch(candidateUrl, {
              method: 'HEAD',
              headers: { 'User-Agent': MOBILE_UA },
              signal: ctrl.signal,
            });
            clearTimeout(t);
            const len = parseInt(hRes.headers.get('content-length') || '0', 10);
            if (hRes.ok && len > 50000) {
              return { url: candidateUrl, size: len };
            }
          } catch {}
          return null;
        })
      );

      const validOrigin = probeResults.find((r) => r !== null);
      if (validOrigin) {
        const minDim = origW && origH ? Math.min(origW, origH) : 1080;
        const maxDim = origW && origH ? Math.max(origW, origH) : 1920;
        let pTag = '原画母带';
        if (minDim >= 2160 || maxDim >= 3840) pTag = '4K 原画母带';
        else if (minDim >= 1440 || maxDim >= 2560) pTag = '2K 原画母带';
        else if (minDim >= 1080 || maxDim >= 1920) pTag = '1080P 原画母带';

        const estBitrate = durationSec ? Math.round((validOrigin.size * 8) / durationSec) : 15000000;
        resolutions.push({
          id: 'xhs_origin_master',
          label: `${pTag}${origW && origH ? ` (${origW}×${origH})` : ''} · 无损最高画质原片`,
          videoUrl: validOrigin.url,
          width: origW || undefined,
          height: origH || undefined,
          bitrate: estBitrate,
          format: 'mp4',
          sizeEstimated: `${(validOrigin.size / (1024 * 1024)).toFixed(1)} MB`,
          isDefault: true,
          needsAudioMerge: false,
        });
      }
    }

    // 2. 遍历常规转码流 (stream.h264 / stream.h265 / stream.av1)
    const stream = note.video.media?.stream || {};
    const h264List: any[] = stream.h264 || [];
    const h265List: any[] = stream.h265 || [];
    const av1List: any[] = stream.av1 || [];

    const allStreams = [
      ...h264List.map((s) => ({ ...s, codec: 'h264' })),
      ...h265List.map((s) => ({ ...s, codec: 'h265' })),
      ...av1List.map((s) => ({ ...s, codec: 'av1' })),
    ];

    const transcodeOptions: MediaResolutionOption[] = [];
    allStreams.forEach((st, idx) => {
      const rawU = st.masterUrl || st.master_url || st.mainUrl || st.url || st.backupUrls?.[0] || st.backup_urls?.[0];
      if (!rawU) return;
      const u = rawU.replace(/^http:\/\//i, 'https://');
      const w = st.width || 0;
      const h = st.height || 0;
      const minDim = Math.min(w, h);
      const maxDim = Math.max(w, h);
      let label = '';
      if (maxDim) {
        label = (minDim >= 1080 || maxDim >= 1920 ? '1080P 超清' : minDim >= 720 || maxDim >= 1280 ? '720P 高清' : `${minDim || h}P 标清`) + (w && h ? ` (${w}×${h})` : '');
      } else {
        label = st.qualityType || st.quality_type || `清晰度规格 ${idx + 1}`;
      }
      if (st.codec === 'h265') label += ' (H.265)';

      const sizeBytes = st.size || st.videoSize || 0;
      const sizeEstimated = sizeBytes > 0 ? `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB` : undefined;

      transcodeOptions.push({
        id: `xhs_${st.codec}_${idx}`,
        label,
        videoUrl: u,
        bitrate: st.avgBitrate || st.bitrate || st.videoBitrate,
        width: w,
        height: h,
        format: st.codec === 'h265' ? 'h265' : 'mp4',
        sizeEstimated,
        needsAudioMerge: false,
      });
    });

    transcodeOptions.sort((a, b) => (b.height || 0) - (a.height || 0) || (b.bitrate || 0) - (a.bitrate || 0));
    resolutions.push(...transcodeOptions);

    if (resolutions.length > 0) {
      if (!resolutions.some((r) => r.isDefault)) {
        resolutions[0].isDefault = true;
      }
      videoUrl = resolutions[0].videoUrl;
    }
  }

  // 1. 网页端/移动端自适应预览图片列表（兼容 camelCase 与 snake_case）
  const imgList: any[] = note.imageList || note.image_list || [];
  const images: string[] = imgList
    .map((img: any) => {
      const infoList = img.infoList || img.info_list || [];
      const dft = infoList.find((it: any) => it.imageScene === 'WB_DFT' || it.image_scene === 'WB_DFT' || it.imageScene === 'H5_DTL')?.url;
      const prv = infoList.find((it: any) => it.imageScene === 'WB_PRV' || it.image_scene === 'WB_PRV')?.url;
      const raw = dft || img.urlDefault || img.url_default || prv || img.url || '';
      return raw.replace(/^http:\/\//i, 'https://');
    })
    .filter(Boolean);

  // 2. 超清无损母带原图直连（通过 ci.xiaohongshu.com/${fileId} 获取未经有损压缩的 3000px+ 相机母带原画）
  const rawImages: string[] = imgList
    .map((img: any) => {
      const infoList = img.infoList || img.info_list || [];
      let fileId = img.fileId || img.file_id || '';
      const anyUrl = infoList[0]?.url || img.urlDefault || img.url_default || img.url || '';
      if (!fileId && anyUrl) {
        const m = anyUrl.match(/\/(notes_pre_post\/[^!/?]+|spectrum\/[^!/?]+|[a-zA-Z0-9_-]{20,})(!|\?|$)/);
        if (m) fileId = m[1];
      }
      if (fileId) {
        return `https://ci.xiaohongshu.com/${fileId}`;
      }
      return (img.urlDefault || img.url_default || anyUrl).replace(/^http:\/\//i, 'https://');
    })
    .filter(Boolean);

  // 3. 捕获小红书实况图（LivePhoto）内附带的动态短视频流
  const liveVideos: string[] = imgList
    .map((img: any) => {
      const lv = img.stream?.h264?.[0]?.masterUrl || img.stream?.h264?.[0]?.master_url || '';
      return lv ? lv.replace(/^http:\/\//i, 'https://') : '';
    })
    .filter(Boolean);

  const coverUrl = (images[0] || note.cover?.url || '').replace(/^http:\/\//i, 'https://');

  return {
    platform: 'xiaohongshu',
    platformName: '小红书',
    mediaType: isVideo && videoUrl ? 'video' : 'images',
    title,
    desc,
    author,
    authorAvatar,
    coverUrl,
    durationSec,
    videoUrl,
    images: images.length > 0 ? images : undefined,
    rawImages: rawImages.length > 0 ? rawImages : undefined,
    liveVideos: liveVideos.length > 0 ? liveVideos : undefined,
    resolutions: resolutions.length > 0 ? resolutions : undefined,
    selectedResolutionId: resolutions[0]?.id,
    originalUrl: targetUrl,
    headers: {
      'User-Agent': hasAuthCredentials ? PC_UA : MOBILE_UA,
      'Referer': 'https://www.xiaohongshu.com/',
      ...(cookieHeader ? { Cookie: cookieHeader } : {}),
    },
  };
}


// ---- 5. 微信视频号解析器 (多通道熔断容灾 + 本地轻量 BrowserWindow 极速嗅探) ----
async function parseWeixin(targetUrl: string): Promise<ParsedMediaInfo> {
  let normalizedUrl = targetUrl.trim();
  if (normalizedUrl.startsWith('http://')) {
    normalizedUrl = 'https://' + normalizedUrl.slice(7);
  }

  // 1. 若为短链，尝试解析 301/302 重定向获取长链 (带 3 秒超时熔断)
  let redirectedUrl = normalizedUrl;
  try {
    const headRes = await fetch(normalizedUrl, {
      method: 'GET',
      headers: {
        'User-Agent': PC_UA,
      },
      redirect: 'manual',
      signal: AbortSignal.timeout(3000),
    });
    if (headRes.status === 301 || headRes.status === 302) {
      const loc = headRes.headers.get('location');
      if (loc) {
        redirectedUrl = loc.startsWith('http') ? loc : new URL(loc, normalizedUrl).href;
      }
    }
  } catch (e) {
    // 忽略预探测错误
  }

  // 2. 核心通道：调用 AnyFetcher 视频号专用逆向引擎 (严格 3.5 秒超时)
  const parseWithUrl = async (u: string) => {
    const res = await fetch('https://anyfetcher.com/api/video/parse', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': PC_UA,
        'Origin': 'https://anyfetcher.com',
        'Referer': 'https://anyfetcher.com/zh-cn/tools/weixin',
      },
      body: JSON.stringify({ url: u }),
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) {
      throw new Error(`AnyFetcher 解析服务响应异常状态码: ${res.status}`);
    }
    return await res.json();
  };

  // 3. 备用通道：云端官方代理接口 (严格 3.5 秒超时)
  const parseWithBackupServer = async (u: string) => {
    const res = await fetch('https://ailabing.cn/api/jaygo-au/extract/weixin', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': PC_UA,
      },
      body: JSON.stringify({ url: u }),
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) {
      throw new Error(`云端备用解析服务响应异常: ${res.status}`);
    }
    return await res.json();
  };

  let data: any = null;

  // 尝试主力通道 (先规范化链接，再尝试重定向长链)
  try {
    data = await parseWithUrl(normalizedUrl);
  } catch (err1: any) {
    if (redirectedUrl && redirectedUrl !== normalizedUrl) {
      try {
        data = await parseWithUrl(redirectedUrl);
      } catch (err2: any) {}
    }
  }

  // 若主力通道遇到网络波动，尝试备用服务器通道
  if (!data || !data.medias) {
    try {
      data = await parseWithBackupServer(normalizedUrl);
    } catch (err3: any) {}
  }

  // 若外部解析接口成功解析出视频或图片
  if (data && (data.medias || data.preview_url)) {
    const rawTitle = (data.title || '微信视频号作品').trim();
    const titleLines = rawTitle.split('\n').map((l: string) => l.trim()).filter(Boolean);
    const mainTitle = titleLines[0] || '微信视频号作品';
    const desc = rawTitle;

    const medias = Array.isArray(data.medias) ? data.medias : [];
    const videoMedia = medias.find((m: any) => m.media_type === 'video' && m.resource_url);
    const imageMedias = medias.filter(
      (m: any) => (m.media_type === 'image' || m.media_type === 'photo') && m.resource_url
    );

    const isImages = !videoMedia && imageMedias.length > 0;
    const coverUrl = data.preview_url || videoMedia?.preview_url || imageMedias[0]?.resource_url;
    const videoUrl = videoMedia?.resource_url;

    if (videoUrl || (imageMedias && imageMedias.length > 0)) {
      return {
        platform: 'weixin',
        platformName: '微信视频号',
        mediaType: isImages ? 'images' : 'video',
        title: mainTitle,
        desc,
        author: data.author || '微信视频号创作者',
        coverUrl,
        videoUrl,
        originalUrl: targetUrl,
        headers: {
          'User-Agent': PC_UA,
        },
        images: isImages ? imageMedias.map((m: any) => m.resource_url) : undefined,
        rawImages: isImages ? imageMedias.map((m: any) => m.resource_url) : undefined,
        resolutions: videoUrl
          ? [
              {
                id: 'original',
                label: '原画超清 (无水印母带)',
                videoUrl,
                isDefault: true,
              },
            ]
          : undefined,
        selectedResolutionId: videoUrl ? 'original' : undefined,
      };
    }
  }

  // 4. 本地 Electron 极速轻量嗅探兜底 (直接穿透微信官方页面提取标题、作者与原画封面)
  const sniffTargetUrl = redirectedUrl.includes('channels.weixin.qq.com') ? redirectedUrl : normalizedUrl;
  const sniffResult = await new Promise<{ title?: string; author?: string; avatar?: string; coverUrl?: string; videoUrl?: string } | null>((resolve) => {
    let settled = false;
    const win = new BrowserWindow({
      width: 390,
      height: 844,
      show: false,
      webPreferences: {
        offscreen: true,
        partition: 'persist:weixin_sph_session',
      },
    });

    const cleanup = () => {
      clearTimeout(timer);
      try {
        win.destroy();
      } catch {}
    };

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        cleanup();
        resolve(null);
      }
    }, 4500);

    let capturedVideoUrl = '';
    let capturedCoverUrl = '';

    win.webContents.session.webRequest.onBeforeRequest((details, callback) => {
      const u = details.url;
      if (u.includes('finder.video.qq.com') || u.includes('stodownload')) {
        if (u.includes('picformat=200') || u.includes('wxampicformat=')) {
          if (!capturedCoverUrl) capturedCoverUrl = u;
        } else if (!capturedVideoUrl && (u.includes('.mp4') || u.includes('video'))) {
          capturedVideoUrl = u;
        }
      }
      callback({});
    });

    win.loadURL(sniffTargetUrl, {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1',
    }).catch(() => {});

    const interval = setInterval(async () => {
      if (settled || win.isDestroyed()) {
        clearInterval(interval);
        return;
      }
      try {
        const domInfo = await win.webContents.executeJavaScript(`
          (() => {
            const descEl = document.querySelector('.desc, .feed-desc, .caption, [class*="desc"], [class*="content"]');
            const authorEl = document.querySelector('.nickname, .author, [class*="nick"], [class*="author"]');
            const avatarEl = document.querySelector('img[class*="avatar"], .avatar img');
            const videoEl = document.querySelector('video');
            return {
              desc: descEl ? descEl.innerText.trim() : '',
              author: authorEl ? authorEl.innerText.split('\\n')[0].trim() : '',
              avatar: avatarEl ? avatarEl.src : '',
              videoSrc: videoEl ? videoEl.src : '',
            };
          })()
        `);

        if (domInfo && (domInfo.desc || domInfo.author || capturedCoverUrl)) {
          settled = true;
          clearInterval(interval);
          cleanup();
          resolve({
            title: domInfo.desc || '微信视频号作品',
            author: domInfo.author || '微信视频号创作者',
            avatar: domInfo.avatar,
            coverUrl: capturedCoverUrl,
            videoUrl: domInfo.videoSrc || capturedVideoUrl,
          });
        }
      } catch {}
    }, 400);
  });

  if (sniffResult && (sniffResult.videoUrl || sniffResult.coverUrl || sniffResult.title)) {
    const mainTitle = (sniffResult.title || '微信视频号作品').split('\n')[0].trim();
    if (sniffResult.videoUrl) {
      return {
        platform: 'weixin',
        platformName: '微信视频号',
        mediaType: 'video',
        title: mainTitle,
        desc: sniffResult.title,
        author: sniffResult.author || '微信视频号创作者',
        authorAvatar: sniffResult.avatar,
        coverUrl: sniffResult.coverUrl,
        videoUrl: sniffResult.videoUrl,
        originalUrl: targetUrl,
        headers: { 'User-Agent': PC_UA },
        resolutions: [
          {
            id: 'original',
            label: '原画超清 (无水印母带)',
            videoUrl: sniffResult.videoUrl,
            isDefault: true,
          },
        ],
        selectedResolutionId: 'original',
      };
    }

    // 若腾讯风控限制网页直接播放视频流，返回高质量图文卡片与原图封面
    return {
      platform: 'weixin',
      platformName: '微信视频号',
      mediaType: 'images',
      title: mainTitle,
      desc: sniffResult.title + '\n\n【提示】微信官方对视频号设置了客户端播放鉴权，已为您提取作品文案、作者与高清封面。',
      author: sniffResult.author || '微信视频号创作者',
      authorAvatar: sniffResult.avatar,
      coverUrl: sniffResult.coverUrl,
      images: sniffResult.coverUrl ? [sniffResult.coverUrl] : undefined,
      rawImages: sniffResult.coverUrl ? [sniffResult.coverUrl] : undefined,
      originalUrl: targetUrl,
      headers: { 'User-Agent': PC_UA },
    };
  }

  throw new Error(
    '微信视频号解析超时或已被官方风控限制。请确认链接有效，或尝试在微信手机端直接转发/打开'
  );
}

// ---- 6. 通用直链解析器 ----
async function parseGeneric(targetUrl: string): Promise<ParsedMediaInfo> {
  const parsed = new URL(targetUrl);
  const pathname = parsed.pathname;
  const fileName = path.basename(pathname) || 'media';
  const isVideo = /\.(mp4|mov|mkv|webm|avi|m4v)$/i.test(fileName);
  const isAudio = /\.(mp3|wav|ogg|m4a|aac|flac)$/i.test(fileName);

  return {
    platform: 'generic',
    platformName: '网络直链',
    title: decodeURIComponent(fileName),
    author: parsed.hostname,
    videoUrl: isVideo ? targetUrl : undefined,
    audioUrl: isAudio ? targetUrl : undefined,
    originalUrl: targetUrl,
    headers: {
      'User-Agent': PC_UA,
    },
  };
}

// ---- 统一入口：解析媒体链接 ----
export async function extractMedia(
  input: string,
  options?: { bilibiliCookie?: string; xhsCookie?: string; xhsLoggedIn?: boolean }
): Promise<ParsedMediaInfo> {
  const match = cleanAndDetectUrl(input);
  if (!match) {
    throw new Error('未检测到有效的短视频或媒体链接，请粘贴包含链接的分享文本');
  }

  const { url, platform } = match;

  switch (platform) {
    case 'douyin':
      return await parseDouyin(url);
    case 'bilibili':
      return await parseBilibili(url, options);
    case 'kuaishou':
      return await parseKuaishou(url);
    case 'xiaohongshu':
      return await parseXiaohongshu(url, options);
    case 'weixin':
      return await parseWeixin(url);
    case 'generic':
    default:
      return await parseGeneric(url);
  }
}

// ---- 流式下载远程媒体文件到本地（含超时熔断、重定向深度保护与损坏清理） ----
export function downloadMediaFile(
  fileUrl: string,
  outputPath: string,
  headers?: Record<string, string>,
  onProgress?: (pct: number) => void,
  redirectDepth = 0
): Promise<string> {
  return new Promise((resolve, reject) => {
    if (redirectDepth > 6) {
      return reject(new Error('下载重定向次数过多，已中止请求'));
    }
    try {
      const u = new URL(fileUrl);
      const isHttps = u.protocol === 'https:';
      const client = isHttps ? https : http;

      const reqHeaders: Record<string, string> = {
        'User-Agent': PC_UA,
        ...(headers || {}),
      };

      let settled = false;
      const fail = (err: Error) => {
        if (settled) return;
        settled = true;
        fs.unlink(outputPath, () => {});
        reject(err);
      };

      const req = client.get(fileUrl, { headers: reqHeaders }, (res) => {
        // 遇到 301/302 重定向跟随 (正确处理相对/绝对路径重定向，同时排空当前响应释放连接)
        if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          const nextUrl = res.headers.location.startsWith('http')
            ? res.headers.location
            : new URL(res.headers.location, fileUrl).href;
          settled = true;
          return downloadMediaFile(nextUrl, outputPath, headers, onProgress, redirectDepth + 1)
            .then(resolve)
            .catch(reject);
        }

        if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
          res.resume();
          return fail(new Error(`下载失败，服务器返回 HTTP 状态码: ${res.statusCode}`));
        }

        const totalBytes = parseInt(res.headers['content-length'] || '0', 10);
        let downloadedBytes = 0;

        const fileStream = fs.createWriteStream(outputPath);
        res.on('data', (chunk) => {
          downloadedBytes += chunk.length;
          if (totalBytes > 0 && onProgress) {
            const pct = Math.min(100, Math.round((downloadedBytes / totalBytes) * 100));
            onProgress(pct);
          }
        });

        res.on('error', (err) => fail(err));
        res.pipe(fileStream);

        fileStream.on('finish', () => {
          fileStream.close();
          if (!settled) {
            settled = true;
            resolve(outputPath);
          }
        });

        fileStream.on('error', (err) => fail(err));
      });

      req.setTimeout(30000, () => {
        req.destroy(new Error('媒体下载请求超时（30秒无响应），请检查网络后重试'));
      });

      req.on('error', (err) => fail(err));
    } catch (err) {
      reject(err);
    }
  });
}

// ---- 使用 ffmpeg 从视频中提取音频 (支持 mp3 或 16k wav) ----
export function extractAudioWithFfmpeg(
  ffmpegPath: string,
  inputPath: string,
  outputPath: string,
  format: 'mp3' | 'wav'
): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!ffmpegPath || !fs.existsSync(ffmpegPath)) {
      return reject(new Error('未找到 FFmpeg 引擎，无法进行本地转码'));
    }

    let args: string[] = [];
    if (format === 'wav') {
      // 用于语音识别的单声道 16000Hz 16-bit PCM WAV
      args = ['-y', '-i', inputPath, '-vn', '-acodec', 'pcm_s16le', '-ar', '16000', '-ac', '1', outputPath];
    } else {
      // 用于高质量纯音频导出的 MP3
      args = ['-y', '-i', inputPath, '-vn', '-acodec', 'libmp3lame', '-q:a', '2', outputPath];
    }

    let stderr = '';
    const proc = spawn(ffmpegPath, args);
    proc.stderr.on('data', (d) => (stderr += d.toString()));
    proc.on('error', (e) => reject(e));
    proc.on('close', (code) => {
      if (code === 0 && fs.existsSync(outputPath) && fs.statSync(outputPath).size > 44) {
        resolve(outputPath);
      } else {
        reject(new Error(`FFmpeg 音频提取失败 (code ${code}): ${stderr.slice(-300)}`));
      }
    });
  });
}

// ---- 使用 ffmpeg 快速无损合并视频流与音频流 (针对 DASH 格式) ----
export function mergeVideoAndAudioWithFfmpeg(
  ffmpegPath: string,
  videoPath: string,
  audioPath: string,
  outputPath: string
): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!ffmpegPath || !fs.existsSync(ffmpegPath)) {
      return reject(new Error('未找到 FFmpeg 引擎，无法合并音视频'));
    }

    const args = [
      '-y',
      '-i', videoPath,
      '-i', audioPath,
      '-c:v', 'copy',
      '-c:a', 'copy',
      '-map', '0:v:0',
      '-map', '1:a:0',
      '-movflags', '+faststart',
      outputPath,
    ];

    let stderr = '';
    const proc = spawn(ffmpegPath, args);
    proc.stderr.on('data', (d) => (stderr += d.toString()));
    proc.on('error', (e) => reject(e));
    proc.on('close', (code) => {
      if (code === 0 && fs.existsSync(outputPath) && fs.statSync(outputPath).size > 100) {
        resolve(outputPath);
      } else {
        reject(new Error(`FFmpeg 音视频合并失败 (code ${code}): ${stderr.slice(-300)}`));
      }
    });
  });
}

