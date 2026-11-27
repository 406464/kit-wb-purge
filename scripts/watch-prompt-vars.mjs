/**
 * watch-prompt-vars.mjs —— 抓取 agent-cli 的 prompt-vars 文件结构（只读探针）
 *
 * @author 署名：406464 — 大肥鱼 @ DeepSeek Harness
 *
 * 事实依据：宿主启动 agent-cli 时传 --prompt-vars-file，指向
 *   ~/.workbuddy/agent-cli-prompt-vars/<session-uuid>.prompt-vars.json
 * 该文件在会话期间存在、结束后被清理；里面就是宿主填进 {{var}} 的那些槽位
 * （projectGuidance / Rules / interactionMode / welcomeMode …）。
 *
 * 本脚本只读、只报**键名与长度**，绝不打印值——那些槽位里可能含使用者的对话与文件内容。
 *
 *   node scripts/watch-prompt-vars.mjs [--ttl 120] [--once]
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const argv = process.argv.slice(2)
const val = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined }
const ttl = Number(val('--ttl') ?? 120) * 1000
const once = argv.includes('--once')

const dataRoot = (process.env.WB_HOME && process.env.WB_HOME.trim()) || path.join(os.homedir(), '.workbuddy')
const dir = path.join(dataRoot, 'agent-cli-prompt-vars')

if (!fs.existsSync(dir)) { console.log(`目录还不存在：${dir}\n先在 WorkBuddy 里发起一次会话，它才会出现。`); process.exit(0) }

const NEEDLES = ['wb-kit:expert-probe', '交付规格', '约稿工作台']
const seen = new Set()

function inspect(file) {
  let raw
  try { raw = fs.readFileSync(file, 'utf8') } catch { return console.log('  读取失败（可能已被清理）') }
  let j
  try { j = JSON.parse(raw) } catch { return console.log('  非 JSON，长度', raw.length) }
  const entries = j && typeof j === 'object' ? Object.entries(j) : []
  console.log(`  文件 ${path.basename(file)} · ${raw.length} 字节 · ${entries.length} 个槽位`)
  for (const [k, v] of entries.slice(0, 40)) {
    const t = Array.isArray(v) ? `array(${v.length})` : typeof v === 'object' && v ? `{${Object.keys(v).slice(0, 6).join(',')}}` : `${typeof v}(${String(v ?? '').length})`
    console.log(`    ${k.padEnd(26)} ${t}`)
  }
  const hit = NEEDLES.map((n) => `${n}=${raw.includes(n)}`).join(' ')
  console.log('    词库特征串命中:', hit)
}

for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.prompt-vars.json'))) { seen.add(f) }

const w = fs.watch(dir, (_e, name) => {
  if (!name || !name.endsWith('.prompt-vars.json') || seen.has(name)) return
  seen.add(name)
  setTimeout(() => { console.log(`\n[发现] ${name}`); inspect(path.join(dir, name)) }, 80)
})
console.log(`watch ${dir}\n现在去 WorkBuddy 发一条消息；抓到结构我就停下打印。${once ? '' : `（${ttl / 1000}s 后自动退出）`}`)
setTimeout(() => { w.close(); process.exit(0) }, ttl)
