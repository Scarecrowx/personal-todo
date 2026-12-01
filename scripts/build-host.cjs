'use strict';
/**
 * 构建 Windows 单文件版（Node SEA + 系统 Edge 窗口）。
 *
 * 产物：release/v0.2/ToDo-v0.2-win-x64/ToDo.exe（约 84 MB，单文件）
 * 依赖：node.exe（本机已有）、postject（devDependency）、rcedit（electron-winstaller 自带）
 *
 * 流程：dist → esbuild 打宿主 → SEA 配置 → 生成 blob → 复制 node.exe
 *      → rcedit 写图标与版本 → postject 注入 → 完成
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const esbuild = require('esbuild');

const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const BUILD = path.join(ROOT, 'build');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const OUT_DIR = path.join(ROOT, 'release', `v${pkg.version}`, `ToDo-v${pkg.version}-win-x64`);
const TARGET = path.join(OUT_DIR, 'ToDo.exe');
const SENTINEL = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';

/**
 * 把 PE 头的 Subsystem 从 3（CONSOLE）改成 2（WINDOWS）。
 *
 * node.exe 自带的是「控制台子系统」标志，双击运行时 Windows 会为进程开一个 CMD 窗口，
 * 而且只要进程活着窗口就一直在——这正是之前双击后身后多出一个黑窗的原因。
 * 改用 GUI 子系统后不再创建控制台，代价是 stdout/stderr 句柄无效（宿主里已把 console 改写到日志）。
 * 用户态可执行文件不校验 PE 校验和，改这一个字段即可。
 */
function patchSubsystem(file) {
  const buf = fs.readFileSync(file);
  if (buf.readUInt16LE(0) !== 0x5a4d) throw new Error('不是 MZ 文件');
  const lfanew = buf.readUInt32LE(0x3c);
  if (buf.readUInt32LE(lfanew) !== 0x00004550) throw new Error('PE 头签名无效');
  const magic = buf.readUInt16LE(lfanew + 24);
  const offset = lfanew + 24 + (magic === 0x20b ? 0x44 : 0x40); // PE32+ 与 PE32 的 Subsystem 偏移不同
  const before = buf.readUInt16LE(offset);
  if (before === 2) return { before, after: 2 };
  buf.writeUInt16LE(2, offset);
  fs.writeFileSync(file, buf);
  return { before, after: 2 };
}

function walk(dir, base = dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, base, out);
    else out.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return out;
}

function size(file) {
  return (fs.statSync(file).size / 1024 / 1024).toFixed(1);
}

function run(cmd, args, opts = {}) {
  execFileSync(cmd, args, { stdio: 'inherit', cwd: ROOT, ...opts });
}

async function main() {
  if (!fs.existsSync(path.join(DIST, 'index.html'))) {
    throw new Error('dist/ 不存在，请先 npm run build');
  }
  fs.mkdirSync(BUILD, { recursive: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });

  // 1) 宿主代码打成单文件
  const bundle = path.join(BUILD, 'host.bundle.cjs');
  await esbuild.build({
    entryPoints: [path.join(ROOT, 'host', 'main.cjs')],
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    outfile: bundle,
    minify: true,
    logLevel: 'warning',
  });

  // 2) 前端资源全部嵌进 exe（单文件，不需要旁边的 dist 目录）
  const files = walk(DIST);
  const assets = {};
  for (const f of files) assets[f] = path.join(DIST, f);
  const seaConfig = {
    main: bundle,
    output: path.join(BUILD, 'sea-prep.blob'),
    disableExperimentalSEAWarning: true,
    useSnapshot: false,
    useCodeCache: false,
    assets,
  };
  const configPath = path.join(BUILD, 'sea-config.json');
  fs.writeFileSync(configPath, JSON.stringify(seaConfig, null, 2));

  console.log(`[1/4] 生成 SEA blob（${files.length} 个前端资源）…`);
  run(process.execPath, ['--experimental-sea-config', configPath]);

  // 3) 复制 Node 运行时，写图标与版本
  console.log('[2/4] 复制 Node 运行时…');
  fs.copyFileSync(process.execPath, TARGET);

  const rcedit = path.join(ROOT, 'node_modules', 'electron-winstaller', 'vendor', 'rcedit.exe');
  const icon = path.join(ROOT, 'build', 'icon.ico');
  if (fs.existsSync(rcedit)) {
    console.log('[3/4] 写入图标与版本信息…');
    run(rcedit, [
      TARGET,
      '--set-icon', icon,
      '--set-file-version', pkg.version,
      '--set-product-version', pkg.version,
      '--set-version-string', 'ProductName', 'ToDo',
      '--set-version-string', 'FileDescription', 'ToDo - 本地优先的个人待办',
      '--set-version-string', 'CompanyName', 'personal',
      '--set-version-string', 'OriginalFilename', 'ToDo.exe',
    ]);
  } else {
    console.log('[3/4] 跳过 rcedit（未找到），使用默认图标与版本');
  }

  // 4) 注入 blob
  console.log('[4/4] 注入 SEA blob…');
  const postject = path.join(ROOT, 'node_modules', 'postject', 'dist', 'cli.js');
  run(process.execPath, [postject, TARGET, 'NODE_SEA_BLOB', path.join(BUILD, 'sea-prep.blob'), '--sentinel-fuse', SENTINEL]);

  // 5) 改成 GUI 子系统，双击不再弹 CMD 窗口（必须在 postject 之后改，它会重写 PE 头）
  const sub = patchSubsystem(TARGET);
  console.log(`[+] PE 子系统 ${sub.before} → ${sub.after}（2 = 无控制台窗口）`);

  fs.copyFileSync(path.join(ROOT, 'docs', '使用说明-单文件版.txt'), path.join(OUT_DIR, '使用说明.txt'));

  console.log('');
  console.log(`完成：${TARGET}  ${size(TARGET)} MB`);
  const total = walk(OUT_DIR).reduce((n, f) => n + fs.statSync(path.join(OUT_DIR, f)).size, 0);
  console.log(`目录合计：${(total / 1024 / 1024).toFixed(1)} MB（${walk(OUT_DIR).length} 个文件）`);
}

main().catch((err) => {
  console.error('构建失败：', err.message);
  process.exit(1);
});
