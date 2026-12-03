export interface MediaResolutionOption {
  id: string;
  label: string;
  videoUrl?: string;
  audioUrl?: string;
  quality?: number;
  bitrate?: number;
  width?: number;
  height?: number;
  format?: string;
  sizeEstimated?: number | string;
  isDefault?: boolean;
  needsAudioMerge?: boolean;
}

export interface ParsedMediaInfo {
  platform: 'douyin' | 'bilibili' | 'kuaishou' | 'xiaohongshu' | 'weixin' | 'generic';
  platformName: string;
  mediaType?: 'video' | 'images';
  title: string;
  desc?: string;
  author: string;
  authorAvatar?: string;
  coverUrl?: string;
  videoUrl?: string;
  audioUrl?: string;
  durationSec?: number;
  originalUrl: string;
  headers?: Record<string, string>;
  images?: string[];
  rawImages?: string[];
  liveVideos?: string[];
  resolutions?: MediaResolutionOption[];
  selectedResolutionId?: string;
  needsAudioMerge?: boolean;
}

export const MOBILE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1';
export const CLEAN_MOBILE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';
export const PC_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

export const XHS_LOGIN_REQUIRED_PREFIX = 'XHS_LOGIN_REQUIRED:';

// 智能清洗输入文本，提取首个 URL 并判别平台（严格排除中文全角标点粘连）
export function cleanAndDetectUrl(input: string): { url: string; platform: ParsedMediaInfo['platform'] } | null {
  const text = input.trim();
  if (!text) return null;

  const stripTrail = (u: string) => u.replace(/[\.,;!，。！？；：、'"”’）\)】》]+$/, '');

  // 1. 抖音短链或长链
  const dyMatch =
    text.match(/https?:\/\/(?:v|www)\.douyin\.com\/[^\s\u4e00-\u9fa5\uff00-\uffef\u3000-\u303f<>'\"()（）【】《》，。！？；：、]+/i) ||
    text.match(/https?:\/\/www\.iesdouyin\.com\/share\/(?:video|note)\/[^\s\u4e00-\u9fa5\uff00-\uffef\u3000-\u303f<>'\"()（）【】《》，。！？；：、]+/i);
  if (dyMatch) return { url: stripTrail(dyMatch[0]), platform: 'douyin' };

  // 2. 哔哩哔哩
  const biliMatch = text.match(
    /https?:\/\/(?:b23\.tv|(?:(?:www|m)\.)?bilibili\.com\/(?:video\/[a-zA-Z0-9]+|bangumi\/play\/(?:ep|ss)\d+|opus\/\d+))[^\s\u4e00-\u9fa5\uff00-\uffef\u3000-\u303f<>'\"()（）【】《》，。！？；：、]*/i
  );
  if (biliMatch) return { url: stripTrail(biliMatch[0]), platform: 'bilibili' };

  // 3. 快手 (支持 v.kuaishou.com, www.kuaishou.com, v.m.chenzhongtech.com, kuaishou.com)
  const ksMatch =
    text.match(/https?:\/\/(?:v|www)\.kuaishou\.com\/[^\s\u4e00-\u9fa5\uff00-\uffef\u3000-\u303f<>'\"()（）【】《》，。！？；：、]+/i) ||
    text.match(/https?:\/\/v\.m\.chenzhongtech\.com\/fw\/photo\/[^\s\u4e00-\u9fa5\uff00-\uffef\u3000-\u303f<>'\"()（）【】《》，。！？；：、]+/i) ||
    text.match(/https?:\/\/kuaishou\.com\/[^\s\u4e00-\u9fa5\uff00-\uffef\u3000-\u303f<>'\"()（）【】《》，。！？；：、]+/i);
  if (ksMatch) return { url: stripTrail(ksMatch[0]), platform: 'kuaishou' };

  // 4. 小红书 (全面支持 xhslink.com/.cn, discovery/item, explore, user/profile/uid/noteId)
  const xhsMatch = text.match(
    /https?:\/\/(?:xhslink\.(?:com|cn)\/[^\s\u4e00-\u9fa5\uff00-\uffef\u3000-\u303f<>'\"()（）【】《》，。！？；：、]+|(?:www\.|m\.)?xiaohongshu\.com\/(?:discovery\/item\/|explore\/|user\/profile\/[a-zA-Z0-9]+\/)[a-zA-Z0-9]+[^\s\u4e00-\u9fa5\uff00-\uffef\u3000-\u303f<>'\"()（）【】《》，。！？；：、]*)/i
  );
  if (xhsMatch) return { url: stripTrail(xhsMatch[0]), platform: 'xiaohongshu' };

  // 5. 微信视频号 (全面支持 weixin.qq.com/sph/xxx 与 channels.weixin.qq.com/...)
  const weixinMatch = text.match(
    /https?:\/\/(?:weixin\.qq\.com\/sph\/|channels\.weixin\.qq\.com\/)[^\s\u4e00-\u9fa5\uff00-\uffef\u3000-\u303f<>'\"()（）【】《》，。！？；：、]+/i
  );
  if (weixinMatch) return { url: stripTrail(weixinMatch[0]), platform: 'weixin' };

  // 6. 通用网络音视频链接
  const genericMatch = text.match(/https?:\/\/[^\s\u4e00-\u9fa5\uff00-\uffef\u3000-\u303f]+\.(?:mp4|mov|mkv|webm|mp3|wav|m4a|aac|flv)(?:\?[^\s\u4e00-\u9fa5\uff00-\uffef\u3000-\u303f]*)?/i);
  if (genericMatch) return { url: stripTrail(genericMatch[0]), platform: 'generic' };

  // 7. 其他任意 http/https 链接
  const anyUrlMatch = text.match(/https?:\/\/[^\s\u4e00-\u9fa5\uff00-\uffef\u3000-\u303f<>'\"()（）【】《》，。！？；：、]+/i);
  if (anyUrlMatch) return { url: stripTrail(anyUrlMatch[0]), platform: 'generic' };

  return null;
}

function isValidXhsNoteObj(n: any): boolean {
  return Boolean(
    n &&
      typeof n === 'object' &&
      (n.noteId || n.id || n.title || n.desc || (Array.isArray(n.imageList) && n.imageList.length > 0) || n.video)
  );
}

/**
 * 从小红书双端状态树中提取有效笔记详情：
 * - 移动端 H5: data.noteData.data.noteData
 * - PC 网页端: data.note.noteDetailMap[noteId].note（跳过占位 key "undefined"）
 */
export function extractXhsNoteFromState(data: any, preferredNoteId?: string): any | null {
  if (!data || typeof data !== 'object') return null;

  const mobileNote = data.noteData?.data?.noteData;
  if (isValidXhsNoteObj(mobileNote)) {
    return mobileNote;
  }

  const noteMap = data.note?.noteDetailMap;
  if (noteMap && typeof noteMap === 'object') {
    if (preferredNoteId && noteMap[preferredNoteId]?.note && isValidXhsNoteObj(noteMap[preferredNoteId].note)) {
      return noteMap[preferredNoteId].note;
    }
    for (const k of Object.keys(noteMap)) {
      if (!k || k === 'undefined' || k === 'null') continue;
      const n = noteMap[k]?.note || noteMap[k];
      if (isValidXhsNoteObj(n)) {
        return n;
      }
    }
  }

  return null;
}

export function parseXhsInitialStateFromHtml(html: string, preferredNoteId?: string): any | null {
  const stateIdx = html.indexOf('window.__INITIAL_STATE__');
  if (stateIdx === -1) return null;

  const start = html.indexOf('{', stateIdx);
  if (start === -1) return null;

  let depth = 0;
  let end = -1;
  let inString = false;
  let escapeNext = false;
  for (let i = start; i < html.length; i++) {
    const ch = html[i];
    if (escapeNext) {
      escapeNext = false;
      continue;
    }
    if (inString) {
      if (ch === '\\') escapeNext = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        end = i + 1;
        break;
      }
    }
  }
  if (end === -1) return null;

  try {
    const rawStr = html.slice(start, end).trim();
    const sanitized = rawStr
      .replace(/:\s*undefined(?=\s*[,}\]])/g, ':null')
      .replace(/([\[,]\s*)undefined(?=\s*[,\]])/g, '$1null');
    const data = JSON.parse(sanitized);
    return extractXhsNoteFromState(data, preferredNoteId);
  } catch {
    return null;
  }
}

export function normalizeXhsUrls(fullUrl: string): { noteId: string; pcUrl: string; mobileUrl: string } {
  let noteId = '';
  let pcUrl = fullUrl;
  let mobileUrl = fullUrl;

  try {
    const uObj = new URL(fullUrl);
    const noteMatch = uObj.pathname.match(/(?:discovery\/item|explore|user\/profile\/[a-zA-Z0-9]+)\/([a-zA-Z0-9]+)/i);
    if (noteMatch) {
      noteId = noteMatch[1];
      const pcObj = new URL(fullUrl);
      pcObj.hostname = 'www.xiaohongshu.com';
      pcObj.pathname = `/explore/${noteId}`;
      pcUrl = pcObj.href;

      const mobObj = new URL(fullUrl);
      mobObj.hostname = 'www.xiaohongshu.com';
      mobObj.pathname = `/discovery/item/${noteId}`;
      mobileUrl = mobObj.href;
    }
  } catch {}

  return { noteId, pcUrl, mobileUrl };
}

export function isXhsAuthWallUrlOrContent(urlStr: string, contentText = ''): boolean {
  const u = (urlStr || '').toLowerCase();
  const c = contentText || '';
  return (
    u.includes('/login') ||
    u.includes('/404/sec_') ||
    u.includes('source=xhs_sec_server') ||
    c.includes('当前内容仅支持在小红书 APP 内查看') ||
    c.includes('登录后推荐更懂你的笔记') ||
    c.includes('可用小红书或微信扫码')
  );
}

export function parseXhsCookieInput(rawInput: string, defaultDomain = '.xiaohongshu.com'): Array<{ name: string; value: string; domain: string; path: string }> {
  const cleaned = (rawInput || '').trim().replace(/^cookie:\s*/i, '');
  if (!cleaned) return [];

  const result: Array<{ name: string; value: string; domain: string; path: string }> = [];
  for (const part of cleaned.split(';')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;
    const name = trimmed.slice(0, eqIdx).trim();
    const value = trimmed.slice(eqIdx + 1).trim();
    if (!name) continue;
    result.push({ name, value, domain: defaultDomain, path: '/' });
  }
  return result;
}
