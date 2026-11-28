#!/usr/bin/env node
/**
 * pack.mjs —— 打分发 zip（发布期脚本，不是插件运行时）
 *
 * @author 署名：406464 — 大肥鱼 @ DeepSeek Harness
 *
 * 顺序硬编码：selfcheck → attest --check → scrub → 打包。任一非 0 就停，不出件。
 * 说明：本脚本会 spawn 子进程与写 dist/（发布机上跑）；插件运行时的零写入承诺不适用于这里。
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const NODE = process.execPath
const stage = (label, args) => {
  const r = spawnSync(NODE, args, { cwd: ROOT, encoding: 'utf8' })
  const tailOut = (r.stdout ?? '').trim().split('\n').slice(-3).join(' / ')
  const tailErr = (r.stderr ?? '').trim().split('\n').slice(-2).join(' / ')
  console.log(`\n[${label}] exit=${r.status ?? '?'} ${tailErr ? 'stderr: ' + tailErr : ''}`)
  console.log(`  ${tailOut.slice(0, 400)}`)
  return r.status === 0
}

if (!stage('selfcheck', ['scripts/selfcheck.mjs'])) { console.log('\n判据自检没过，不出件'); process.exit(1) }
if (!stage('attest --check', ['scripts/attest.mjs', '--check'])) { console.log('\n署名不合规，不出件'); process.exit(1) }
if (!stage('scrub', ['scripts/scrub.mjs'])) { console.log('\n隐私扫描有阻断项，不出件'); process.exit(1) }

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
const outDir = path.join(ROOT, 'dist')
fs.mkdirSync(outDir, { recursive: true })
const zip = path.join(outDir, `${pkg.name}-${pkg.version}.zip`)
fs.rmSync(zip, { force: true })

// 根级元数据无条件带上：files 数组漏写一项就会出「装了但跑不起来」的件
const MUST = ['package.json', 'README.md', 'README.zh.md', 'LICENSE', 'NOTICE', '.mcp.json']
const include = [...new Set([...(pkg.files ?? []), ...MUST])].filter((f) => fs.existsSync(path.join(ROOT, f)))
const tmpStage = path.join(outDir, '_stage', pkg.name)
fs.rmSync(path.join(outDir, '_stage'), { recursive: true, force: true })
fs.mkdirSync(tmpStage, { recursive: true })
const copy = (src, dst) => {
  const st = fs.statSync(src)
  if (st.isDirectory()) { fs.mkdirSync(dst, { recursive: true }); for (const e of fs.readdirSync(src)) if (!['dist', 'node_modules', '.git', '_tmp'].includes(e)) copy(path.join(src, e), path.join(dst, e)) }
  else fs.copyFileSync(src, dst)
}
for (const f of include) copy(path.join(ROOT, f), path.join(tmpStage, f))
for (const d of ['.workbuddy-plugin', '.codebuddy-plugin']) if (fs.existsSync(path.join(ROOT, d))) copy(path.join(ROOT, d), path.join(tmpStage, d))
if (fs.existsSync(path.join(ROOT, '.mcp.json'))) fs.copyFileSync(path.join(ROOT, '.mcp.json'), path.join(tmpStage, '.mcp.json'))

const listed = []
;(function walk(d, pre = '') {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name)
    if (e.isDirectory()) walk(p, `${pre}${e.name}/`)
    else listed.push([`${pre}${e.name}`, fs.statSync(p).size])
  }
})(path.join(outDir, '_stage'))

// 清单完整性：漏了运行件就出一堆「装了但没生效」。上一版就漏过 mcp/server.mjs。
const REQUIRED = [
  'mcp/server.mjs', '.mcp.json',
  '.workbuddy-plugin/plugin.json', '.workbuddy-plugin/marketplace.json',
  'package.json', 'README.md', 'LICENSE', 'NOTICE',
  'docs/CAPABILITY.md', 'docs/INSTALL.md', 'words/README.md',
  'lib/locate.js', 'lib/inventory.js', 'lib/verify.js', 'lib/wordpack.js', 'lib/profiles.js', 'lib/current.js',
  'profiles/providers.json', 'scripts/selfcheck.mjs', 'scripts/preflight.mjs', 'scripts/scrub.mjs', 'scripts/attest.mjs',
]
const have = new Set(listed.map(([n]) => n.replace(/^[^/]+\//, '')))
const missing = REQUIRED.filter((r) => !have.has(r))
if (missing.length) {
  console.log(`\n✗ 缺运行件 ${missing.length} 处，不出件：${missing.join(', ')}`)
  console.log('  ↳ 检查 package.json 的 files 数组与 .workbuddy-plugin 是否被扫描跳过（以 . 开头的目录要显式带上）')
  process.exit(1)
}

const r = spawnSync('powershell', ['-NoProfile', '-Command', `Compress-Archive -Path '${tmpStage}' -DestinationPath '${zip}' -Force`], { encoding: 'utf8' })
if (r.status !== 0) { console.log('打包失败：', (r.stderr || r.stdout || '').slice(0, 500)); console.log('退路：用系统自带的 tar：tar -a -cf <zip> <目录>'); process.exit(1) }
fs.rmSync(path.join(outDir, '_stage'), { recursive: true, force: true })

const buf = fs.readFileSync(zip)
console.log(`\n✓ 出件 ${zip}`)
console.log(`  大小 ${buf.length} 字节 · sha256 ${crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16)}…`)
console.log(`  内含 ${listed.length} 个文件：`)
for (const [n, s] of listed.slice(0, 30)) console.log(`    ${n.padEnd(42)} ${s}`)
console.log('\n发给别人时附上：docs/CAPABILITY.md（能力边界与做不到清单）是必读页。')
