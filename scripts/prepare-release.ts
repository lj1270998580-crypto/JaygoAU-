import fs from 'fs';
import path from 'path';
import { CHANGELOGS } from '../src/data/changelogs';

const ROOT = path.resolve(__dirname, '..');
const buildDir = path.resolve(ROOT, process.argv[2] ?? 'release-pkg');

if (!fs.existsSync(buildDir)) {
  fs.mkdirSync(buildDir, { recursive: true });
}

// 1. 生成最新更新日志 JSON
const changelogJsonPath = path.join(buildDir, 'latest-changelog.json');
fs.writeFileSync(changelogJsonPath, JSON.stringify(CHANGELOGS.slice(0, 20), null, 2), 'utf-8');
console.log(`[Release] 已生成 ${changelogJsonPath}`);

// 2. 如果 latest.yml 存在，向其追加或注入 releaseNotes
const latestYmlPath = path.join(buildDir, 'latest.yml');
if (fs.existsSync(latestYmlPath)) {
  let content = fs.readFileSync(latestYmlPath, 'utf-8');
  const latestItem = CHANGELOGS[0];
  const notesLines = [
    `【Jaygo AU v${latestItem.version} 核心更新】`,
    `主题：${latestItem.title}`,
    '',
    ...(latestItem.features?.length
      ? ['✨ 新特性：', ...latestItem.features.slice(0, 6).map((f) => `• ${f}`), '']
      : []),
    '⚡ 体验优化与修复：',
    ...(latestItem.improvements || []).slice(0, 3).map((i) => `• ${i}`),
    ...(latestItem.fixes || []).slice(0, 3).map((x) => `• ${x}`),
  ];
  const indentedNotes = notesLines.map((l) => `  ${l}`).join('\n');

  if (content.includes('releaseNotes:')) {
    // 替换已有 releaseNotes
    content = content.replace(/releaseNotes:[\s\S]*$/, `releaseNotes: |\n${indentedNotes}\n`);
  } else {
    content = content.trimEnd() + `\nreleaseNotes: |\n${indentedNotes}\n`;
  }
  fs.writeFileSync(latestYmlPath, content, 'utf-8');
  console.log(`[Release] 已向 ${latestYmlPath} 注入最新版本 releaseNotes 说明`);
}

// 3. 自动清理本地 release-pkg 历史旧安装包，仅保留最新 2 个版本，避免占满磁盘
try {
  const pkgFiles = fs.readdirSync(buildDir);
  const setupRegex = /^Jaygo\.AU\.Setup\.(\d+\.\d+\.\d+)\.exe$/i;
  const versions = pkgFiles
    .map((f) => f.match(setupRegex)?.[1])
    .filter((v): v is string => Boolean(v))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  if (versions.length > 2) {
    const staleVersions = versions.slice(0, versions.length - 2);
    for (const ver of staleVersions) {
      for (const suffix of ['', '.blockmap']) {
        const target = path.join(buildDir, `Jaygo.AU.Setup.${ver}.exe${suffix}`);
        if (fs.existsSync(target)) {
          fs.unlinkSync(target);
        }
      }
      console.log(`[Release] 已清理本地历史旧包: v${ver}`);
    }
  }
} catch {}
