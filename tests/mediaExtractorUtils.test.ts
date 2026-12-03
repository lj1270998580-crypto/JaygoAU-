import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanAndDetectUrl,
  normalizeXhsUrls,
  extractXhsNoteFromState,
  parseXhsInitialStateFromHtml,
  isXhsAuthWallUrlOrContent,
  parseXhsCookieInput,
} from '../electron/mediaExtractorUtils';

test('cleanAndDetectUrl extracts full Xiaohongshu PC web share URL from emoji text', () => {
  const raw =
    '4 【网友都劝别嫁了  - 汪蛋 | 小红书 - 你的生活兴趣社区】 😆 JbquzmiWnQicHeL 😆 https://www.xiaohongshu.com/discovery/item/6ae94704000000000e02f2b1?source=webshare&xhsshare=pc_web&xsec_token=ABKd_t1xYBaoamkw1UVweVWpB-ITR-wGDIb2FTvXVt1PE=&xsec_source=pc_share';
  const res = cleanAndDetectUrl(raw);
  assert.ok(res);
  assert.equal(res.platform, 'xiaohongshu');
  assert.equal(
    res.url,
    'https://www.xiaohongshu.com/discovery/item/6ae94704000000000e02f2b1?source=webshare&xhsshare=pc_web&xsec_token=ABKd_t1xYBaoamkw1UVweVWpB-ITR-wGDIb2FTvXVt1PE=&xsec_source=pc_share'
  );
});

test('cleanAndDetectUrl supports multi-platform share texts without trailing CJK punctuation', () => {
  assert.deepEqual(cleanAndDetectUrl('看视频 https://v.douyin.com/iY8abcd/，太棒了'), {
    platform: 'douyin',
    url: 'https://v.douyin.com/iY8abcd/',
  });
  assert.deepEqual(cleanAndDetectUrl('推荐 BV1xx411c7mD https://www.bilibili.com/video/BV1xx411c7mD/?p=2】'), {
    platform: 'bilibili',
    url: 'https://www.bilibili.com/video/BV1xx411c7mD/?p=2',
  });
  assert.deepEqual(cleanAndDetectUrl('微信视频号 https://weixin.qq.com/sph/Amt9Z7aAMR！'), {
    platform: 'weixin',
    url: 'https://weixin.qq.com/sph/Amt9Z7aAMR',
  });
  assert.deepEqual(cleanAndDetectUrl('快手 https://v.kuaishou.com/abcDEF，好看'), {
    platform: 'kuaishou',
    url: 'https://v.kuaishou.com/abcDEF',
  });
  assert.deepEqual(cleanAndDetectUrl('小红书短链 http://xhslink.com/a/123456，复制打开'), {
    platform: 'xiaohongshu',
    url: 'http://xhslink.com/a/123456',
  });
});

test('normalizeXhsUrls generates PC /explore and Mobile /discovery/item keeping query params', () => {
  const input =
    'https://www.xiaohongshu.com/discovery/item/6ae94704000000000e02f2b1?source=webshare&xsec_token=ABC%3D&xsec_source=pc_share';
  const norm = normalizeXhsUrls(input);
  assert.equal(norm.noteId, '6ae94704000000000e02f2b1');
  assert.equal(
    norm.pcUrl,
    'https://www.xiaohongshu.com/explore/6ae94704000000000e02f2b1?source=webshare&xsec_token=ABC%3D&xsec_source=pc_share'
  );
  assert.equal(norm.mobileUrl, input);
});

test('extractXhsNoteFromState skips "undefined" placeholder key in noteDetailMap', () => {
  const state = {
    note: {
      noteDetailMap: {
        undefined: { note: {} },
        '6ae94704000000000e02f2b1': {
          note: {
            noteId: '6ae94704000000000e02f2b1',
            title: '测试标题',
            desc: '正文内容',
            imageList: [{ urlDefault: 'http://sns-webpic.xhscdn.com/a.jpg' }],
          },
        },
      },
    },
  };
  const extracted = extractXhsNoteFromState(state, '6ae94704000000000e02f2b1');
  assert.equal(extracted?.noteId, '6ae94704000000000e02f2b1');
  assert.equal(extracted?.title, '测试标题');
});

test('parseXhsInitialStateFromHtml handles SSR undefined literals without breaking string values', () => {
  const html = `
    <html><script>
      window.__INITIAL_STATE__={"note":{"noteDetailMap":{"undefined":{"note":{}},"abc123":{"note":{"noteId":"abc123","title":"keep: undefined in text","extra":undefined,"arr":[undefined,1]}}}}}
    </script></html>
  `;
  const parsed = parseXhsInitialStateFromHtml(html, 'abc123');
  assert.equal(parsed?.noteId, 'abc123');
  assert.equal(parsed?.title, 'keep: undefined in text');
  assert.equal(parsed?.extra, null);
  assert.deepEqual(parsed?.arr, [null, 1]);
});

test('isXhsAuthWallUrlOrContent identifies login and sec 404 redirects accurately', () => {
  assert.equal(isXhsAuthWallUrlOrContent('https://www.xiaohongshu.com/login?redirectPath=foo'), true);
  assert.equal(isXhsAuthWallUrlOrContent('https://www.xiaohongshu.com/404/sec_abc?source=xhs_sec_server'), true);
  assert.equal(isXhsAuthWallUrlOrContent('https://www.xiaohongshu.com/explore', '当前内容仅支持在小红书 APP 内查看'), true);
  assert.equal(isXhsAuthWallUrlOrContent('https://www.xiaohongshu.com/explore/6ae94704000000000e02f2b1', '正常笔记内容'), false);
});

test('parseXhsCookieInput parses cookie header preserving "=" inside base64 values', () => {
  const pairs = parseXhsCookieInput('Cookie: a1=abc==; web_session=040069abc==; gid=y01');
  assert.equal(pairs.length, 3);
  assert.deepEqual(pairs[0], { name: 'a1', value: 'abc==', domain: '.xiaohongshu.com', path: '/' });
  assert.deepEqual(pairs[1], { name: 'web_session', value: '040069abc==', domain: '.xiaohongshu.com', path: '/' });
});
