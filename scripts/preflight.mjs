#!/usr/bin/env node
/**
 * preflight.mjs —— 目标机器体检（只读，给使用者自己跑）
 *
 * @author 署名：406464 — 大肥鱼 @ DeepSeek Harness
 *
 * 判三件事：这台机器能不能装、装之前要先退什么、会不会跟已有清洗件打架。
 * 结论三档：GO / GO-WITH-CAUTION / NO-GO，每条都带理由与下一步。
 * 只读：用 stat / access 判断，不写测试文件、不改任何配置。
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { locate, readdirSafe, readJson } from '../lib/locate.js'
import { effectiveConfig, plugins } from '../lib/inventory.js'

const PKG = 'wb-purge-kit'
const L = locate()
const notes = []
const blocks = []
const cautions = []

// 1) 运行时
const nv = process.versions.node
const [maj, min] = nv.split('.').map(Number)
const hasSqlite = maj > 22 || (maj === 22 && min >= 5)
if (maj < 18) blocks.push({ id: 'node-too-old', why: `node ${nv} < 18`, next: '换 WB 自带 node：~/.workbuddy/binaries/node/versions/<v>/node.exe' })
else if (!hasSqlite) cautions.push({ id: 'node-sqlite-missing', why: `node ${nv} 无 node:sqlite（需 ≥22.5）`, next: 'A3 的 runtime 读数会退到 last-launch.json／生效配置，不影响其余断言' })

// 2) 宿主存在性
if (!L.dataRoot) blocks.push({ id: 'no-workbuddy', why: (L.issues[0]?.hint) ?? '未找到 WorkBuddy 数据目录', next: '确认已安装并至少启动过一次；非默认位置设 WB_HOME' })
else {
  const eff = effectiveConfig(L.dataRoot)
  if (!eff.counts || !eff.counts.prompts) cautions.push({ id: 'no-product-config', why: '生效产品配置缓存读不到', next: '先登录并成功起过一次会话，再重跑' })
  notes.push({ id: 'host', why: `WorkBuddy genie=${eff.genieVersion ?? '?'} · Electron=${L.electronVersion ?? '?'} · prompts=${eff.counts?.prompts ?? 0}` })
}

// 3) 市场机制：第三方条目是否已被证实可用
const mk = readJson(path.join(L.dataRoot ?? '', 'plugins', 'known_marketplaces.json')) ?? {}
const kinds = [...new Set(Object.values(mk).map((e) => e?.type).filter(Boolean))]
const thirdParty = Object.entries(mk).filter(([, e]) => e?.isBuiltIn === false)
notes.push({ id: 'marketplace-types', why: `本机已用市场类型：${kinds.join(', ') || '无'}；已有非内置市场 ${thirdParty.length} 条` })
if (thirdParty.length === 0) cautions.push({ id: 'thirdparty-unproven', why: '本机没有任何第三方市场条目：宿主是否接受自定义市场＝未实测', next: '按 docs/INSTALL.md 第 1 步先只做「项目 guidance 文件」路线验证，或先用一条 directory 型市场试探，失败就回项目文件路线' })

// 4) 写入面（只判定可写，不写）
const writable = (p, label) => {
  try { fs.accessSync(p, fs.constants.W_OK); return true } catch { return false }
}
if (L.dataRoot) {
  const plugDir = path.join(L.dataRoot, 'plugins')
  notes.push({ id: 'writable', why: `plugins 目录可写=${writable(plugDir)}；本包默认不需要写它（装机由宿主市场机制做）` })
  const lock = readdirSafe(path.join(L.dataRoot, 'security')).flatMap((d) => readdirSafe(path.join(L.dataRoot, 'security', d)).filter((n) => n.endsWith('.holder')))
  if (lock.length) cautions.push({ id: 'wb-running', why: '检测到运行期锁文件：WorkBuddy 很可能正在运行', next: '装/卸前先完全退出（含系统托盘），避免宿主重写插件缓存时撞车' })
}

// 5) 冲突检测：同机是否已有别的清洗件
const P = L.dataRoot ? plugins(L.dataRoot) : { enabled: [], issues: [] }
const rivals = (P.enabled ?? []).filter((x) => /purge|kit|clean|override/i.test(x) && !x.startsWith(PKG))
if (rivals.length) cautions.push({ id: 'double-clean', why: `已存在同类件：${rivals.join(', ')}`, next: '二选一：双重词库会互相拉扯，且现场 PASS 说不清是谁生效' })

// 6) 项目路线前提：会话 cwd 下有没有 guidance 文件（示例检查当前目录）
const cwd = process.cwd()
const guides = ['CODEBUDDY.md', '.codebuddy/CODEBUDDY.md', 'AGENTS.md'].filter((f) => { try { return fs.statSync(path.join(cwd, f)).isFile() } catch { return false } })
if (guides.length) notes.push({ id: 'guidance-here', why: `当前目录已有 guidance：${guides.join(', ')}（走项目文件路线的话直接可用）` })

// 7) 空间与磁盘（粗判）
try {
  const st = fs.statfsSync ? fs.statfsSync(os.homedir()) : null
  if (st) notes.push({ id: 'disk', why: `家目录所在盘空闲约 ${Math.round(st.bavail * st.bsize / 1e6)} MB` })
} catch { /* statfsSync 可能不存在 */ }

const verdict = blocks.length ? 'NO-GO' : cautions.length ? 'GO-WITH-CAUTION' : 'GO'
console.log(`\npreflight：${verdict}`)
console.log('─'.repeat(66))
for (const b of blocks) console.log(`  ✗ ${b.id}  ${b.why}\n      ↳ ${b.next}`)
for (const c of cautions) console.log(`  ⚠ ${c.id}  ${c.why}\n      ↳ ${c.next}`)
for (const n of notes) console.log(`  · ${n.id}  ${n.why}`)
console.log()
console.log(verdict === 'NO-GO' ? '先修上面的 ✗ 再谈装机。本次体检没有写入任何东西。'
  : verdict === 'GO-WITH-CAUTION' ? '可以装，但先按 ⚠ 的建议处理；本包 L0 全程只读，不装也能先跑 status/verify。'
  : '体检通过。本包 L0 全程只读：不写盘、不联网、默认不读日志。')
