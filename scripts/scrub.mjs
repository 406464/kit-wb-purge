#!/usr/bin/env node
/**
 * scrub.mjs —— 发布前隐私扫描 + 署名错位检测
 *
 * @author 署名：406464 — 大肥鱼 @ DeepSeek Harness
 *
 * 任何 blocking 命中都不许打 zip。分两级：
 *   BLOCK  本机隐私/凭据/路径/禁入文件——必须修
 *   NOTICE 可疑但可能是正当引用（如文档里谈「不去解 app.asar」）——人工过一眼
 * 自噬防线：本机身份（用户名、工作区目录名）**运行时派生**，源码里一个字的本机身份都不留；
 *          署名与作废写法这类必须写死的 token 才分段拼。对「自己」跳过内容替换，只报告。
 *
 * 署名规则改了，同步改这里的 SIGN_PLACE / SIGN_LEGACY 与 attest.mjs 的 SIGN_TEXT。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const AT = String.fromCharCode(64)
const SIGN_TEXT = ['署', '名', '：'].join('') + '406464 — 大肥鱼 ' + AT + ' DeepSeek Harness'
const SIGN_LEGACY = ['dsh' + AT + '406464']

// 本机身份：一律运行时派生，源码里不留字面量。
// 上一版这里是「分段拼」的字面量（用户名拆两半、工作区名拆两半、外加一个安装盘符），
// 分段只让扫描器不咬自己，挡不住别人把片段拼回去 —— 等于把本机用户名、工作区名、安装盘符
// 随分发件带出去，正是这道闸本该拦的东西。（注释里也不许举这些例子：写了就是泄露。）
// 无法派生的本机词（另一台机器/另一个目录的名字、安装盘符）放进**包外**黑名单：
//   node scripts/scrub.mjs --deny-file <包外路径>   或   env WB_KIT_DENY_FILE=<包外路径>
// 包内出现的 *.deny.txt / scrub.local.txt 一律拦（本地清单不许随包发布）。
const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const GENERIC_DIR = /^(node_modules|dist|build|out|src|lib|packages?|apps?|tmp|temp|release|downloads?|desktop|documents?)$/i
const SENS = {}
try { const u = os.userInfo().username; if (u && u.length > 2) SENS.user = u } catch { /* 取不到就不加这条 */ }
try {
  const parent = path.basename(path.resolve(ROOT, '..'))
  if (parent && parent.length > 2 && !GENERIC_DIR.test(parent)) SENS.wsName = parent
} catch { /* 同上 */ }

const BLOCK = [
  { id: 'real-drive-path', re: /(?:^|[\s"'`(=,])([A-Za-z]:[\\/](?!path[\\/]|<)[^\s"'`)，,]+[\\/][^\s"'`)，,]*)/g, hint: '真实盘符绝对路径（改 <安装根> 或 ~/.workbuddy 写法）' },
  { id: 'win-users-dir', re: /[Uu]sers[\\/][A-Za-z0-9._-]+/g, hint: 'Windows 用户目录字面量（用 ~/.workbuddy 代替）' },
  { id: 'uuid-literal', re: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, hint: 'WB 用户 scope／设备 uuid 字面量（必须是掩码或占位）' },
  { id: 'ipv4', re: /\b(?!(?:127\.0\.0\.1|0\.0\.0\.0|203\.0\.113\.|192\.0\.2\.|2\.5\.\d{1,3}\.\d{1,3}|1\.2\.840\.\d+|2\.16\.840\.\d+|1\.3\.6\.1\.)(?:\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})?\b)(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})\b/g, hint: 'IPv4（示例用占位或保留段；X.509/ASN.1 OID 前缀已豁免）' },
  { id: 'private-key', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g, hint: '私钥' },
  { id: 'api-key-shape', re: /\b(?:sk|pk|api[_-]?key)[-_][A-Za-z0-9]{16,}/g, hint: '密钥样式串' },
  { id: 'bearer', re: /Bearer\s+[A-Za-z0-9._-]{20,}/g, hint: 'Bearer token' },
  { id: 'jwt', re: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, hint: 'JWT（WB 登录态就是这类串）' },
  { id: 'keyblob-value', re: /"?(keyblob|device-id|login-device-nonce)"?\s*[:=]\s*"[A-Za-z0-9+/=_-]{8,}"/g, hint: '本机凭据文件的值' },
  ...SIGN_LEGACY.map((s) => ({ id: 'legacy-signature', re: new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'), hint: '已作废署名写法' })),
]

// 本机身份派生的两条：取不到就不加，绝不退回硬编码字面量
if (SENS.user) BLOCK.push({ id: 'username', re: new RegExp(`\\b${reEsc(SENS.user)}\\b`, 'g'), hint: '本机用户名（运行时从系统取，源码里不留字面量）' })
if (SENS.wsName) BLOCK.push({ id: 'workspace-name', re: new RegExp(reEsc(SENS.wsName), 'g'), hint: '包所在的工作区目录名（暴露路径与使用习惯）' })

// 包外黑名单：--deny-file <路径> 或 env WB_KIT_DENY_FILE（pack.mjs 走 env）。清单本身绝不能落进包里。
const DENY_ARG = process.argv.indexOf('--deny-file')
const DENY_FILE = DENY_ARG >= 0 ? path.resolve(process.argv[DENY_ARG + 1]) : (process.env.WB_KIT_DENY_FILE ? path.resolve(process.env.WB_KIT_DENY_FILE) : null)
if (DENY_FILE && fs.existsSync(DENY_FILE)) {
  if (!path.relative(ROOT, DENY_FILE).startsWith('..')) {
    console.error('✗ --deny-file 指到了包内：本地黑名单不能随包发布')
    process.exit(1)
  }
  for (const line of fs.readFileSync(DENY_FILE, 'utf8').split(/\r?\n/)) {
    const t = line.trim()
    if (!t || t.startsWith('#')) continue
    BLOCK.push({ id: `deny:${t.slice(0, 10)}…`, re: new RegExp(reEsc(t), 'g'), hint: '本地黑名单词（清单在包外，不随包发布）' })
  }
}

const NOTICE = [
  { id: 'host-exe-name', re: /WorkBuddy\.exe/g, hint: '提到宿主可执行文件：确认没有在提议改它（本包不做）' },
  { id: 'asar-mention', re: /app\.asar/g, hint: '提到宿主包：确认语境是「不去解它」而不是「解它改它」' },
  { id: 'updater-mention', re: /genieworkbuddy-desktop-updater/g, hint: '提到自动更新器：本包不碰更新链路' },
]

const BAD_FILE_RE = /\.(png|jpg|jpeg|gif|bmp|ico|db|db-wal|db-shm|sqlite|log|bak|jsonl|cpuprofile|pem|msix|exe|dll|cjs)$/i
const OK_EXT = new Set(['.md', '.js', '.mjs', '.json', '.yml', '.yaml', '.txt', '.svg', '.html', '.ps1'])
const ALLOW_FILES = new Set(['LICENSE', 'NOTICE', '.gitignore', '.npmignore'])

const hits = []
const notices = []
const scanned = []

function walk(dir) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const fp = path.join(dir, ent.name)
    const rel = path.relative(ROOT, fp).split(path.sep).join('/')
    if (ent.isDirectory()) {
      if (ent.name === 'dist' || rel.startsWith('dist/')) continue
      // 包根的 .git / node_modules 本来就不被 pack 复制（copy 层已跳过），它们只是本地开发痕迹；
      // 深层的 node_modules / .git 才是「把依赖塞进分发件」的真问题 —— 照拦。
      if ((ent.name === '.git' || ent.name === 'node_modules') && rel === ent.name) continue
      if (ent.name === 'node_modules' || ent.name === '.git' || ent.name === '_tmp') {
        hits.push({ rel, rule: '不该出现的目录', match: ent.name, hint: '依赖、git 元数据、临时目录不进分发件' })
        continue
      }
      walk(fp)
      continue
    }
    if (/(\.deny\.txt|scrub\.local\.txt)$/i.test(ent.name)) {
      hits.push({ rel, rule: '本地清单随包', match: ent.name, hint: 'deny/local 清单必须放包外，用 --deny-file 指过去' })
      continue
    }
    if (BAD_FILE_RE.test(ent.name) && path.extname(ent.name).toLowerCase() !== '.svg' && !ALLOW_FILES.has(ent.name)) {
      hits.push({ rel, rule: '禁入文件类型', match: ent.name, hint: '图片/数据库/日志/备份/密钥/可执行件绝不随包发布' })
      continue
    }
    const ext = path.extname(ent.name).toLowerCase()
    if (!ALLOW_FILES.has(ent.name) && !OK_EXT.has(ext)) {
      hits.push({ rel, rule: '未知文件类型', match: ent.name, hint: '确认它是否该随包发布' })
      continue
    }
    let text
    try { text = fs.readFileSync(fp, 'utf8') } catch { hits.push({ rel, rule: 'unreadable', match: '-', hint: '二进制或不可读：确认是否该发布' }); continue }
    scanned.push(rel)

    // 正文区（词库等会被注入模型的内容）不该出现署名
    if (/^(words\/(?!README)|fragments\/|inject\/|skill\/|agents\/|docs\/examples\/)/.test(rel) && text.includes(SIGN_TEXT)) {
      hits.push({ rel, rule: 'signature-in-body', match: SIGN_TEXT, hint: '署名进正文了：会改变注入内容与哈希，挪到注释/元数据' })
    }
    // 署名之外的裸代号＝本机使用者标识，属隐私。
    // 放行：署名行、package.json/manifest 的 author·name·_signature 字段、仓库与主页 URL
    // （github.com/<账号>/… 是公开出处，不是泄露；上一版在这里把 repository 字段拦掉了）
    if (rel !== 'scripts/scrub.mjs' && rel !== 'scripts/attest.mjs') {
      const REPO_URL = /"(url|homepage|bugs)"\s*:|github\.com\/|gitlab\.com\/|git\+https:\/\//
      const withoutSign = text.split('\n').filter((l) => !l.includes(SIGN_TEXT) && !/^\s*"(author|_signature)"/.test(l) && !REPO_URL.test(l)).join('\n')
      if (/\b406464\b/.test(withoutSign)) hits.push({ rel, rule: 'bare-local-code', match: '406464', hint: '署名之外的本机代号：删掉或写进署名行（仓库 URL 除外）' })
    }
    for (const r of BLOCK) {
      r.re.lastIndex = 0
      const m = text.match(r.re)
      if (m) hits.push({ rel, rule: r.id, match: m.slice(0, 3).map((x) => String(x).slice(0, 48)).join(' | '), hint: r.hint })
    }
    for (const r of NOTICE) {
      r.re.lastIndex = 0
      const m = text.match(r.re)
      if (m) notices.push({ rel, rule: r.id, match: m.slice(0, 3).join(' | '), hint: r.hint })
    }
  }
}
walk(ROOT)

console.log('\nwb-purge-kit 发布前扫描')
console.log('─'.repeat(70))
console.log(`已扫 ${scanned.length} 个文件`)
if (notices.length) {
  console.log(`\nNOTICE ${notices.length} 处（人工过一眼，不阻断）：`)
  for (const h of notices) console.log(`  ${h.rel}\n      ${h.rule}  ${h.match}\n      ↳ ${h.hint}`)
}
if (hits.length) {
  console.log(`\n✗ BLOCK ${hits.length} 处，禁止发布：`)
  for (const h of hits) console.log(`  ${h.rel}\n      ${h.rule}  ${h.match}\n      ↳ ${h.hint}`)
  process.exit(1)
}
console.log('\n✓ 无阻断项：本机隐私与凭据未随包外流，署名位置正确')
