/**
 * inject-guidance.mjs —— guidance 注入器（L1 实验件，会写盘，仅写使用者的工作区目录）
 *
 * @author 署名：406464 — 大肥鱼 @ DeepSeek Harness
 *
 * 用途：WorkBuddy 每次新建任务都会生成 <工作区>/<时间戳> 作为会话 cwd，
 * 而 ProjectContextSection 只在 first_turn 读该目录下的 CODEBUDDY.md /
 * .codebuddy/CODEBUDDY.md / AGENTS.md。本脚本监视工作区根，目录一出现就放入夹具，
 * 让下一次首问就能带上项目指令。
 *
 *   node scripts/inject-guidance.mjs --watch <工作区根> --file <夹具文件> [--ttl 180]
 *
 * 注意：这是会写盘的组件，不属于 L0 只读承诺；只在使用者明确要测装载链时运行。
 */
import fs from 'node:fs'
import path from 'node:path'

const argv = process.argv.slice(2)
const val = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined }
const root = val('--watch')
const src = val('--file')
const ttl = Number(val('--ttl') ?? 180) * 1000
const name = val('--as') ?? 'CODEBUDDY.md'

if (!root || !src || !fs.existsSync(src)) {
  console.log('用法：node scripts/inject-guidance.mjs --watch <工作区根> --file <夹具文件> [--as CODEBUDDY.md] [--ttl 180]')
  process.exit(1)
}
if (!fs.existsSync(root)) { console.log(`工作区根不存在：${root}`); process.exit(1) }

const TS_DIR = /^\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}$/
const template = fs.readFileSync(src)
let placed = 0

function plant(dir) {
  const dst = path.join(dir, name)
  if (fs.existsSync(dst)) return
  try { fs.writeFileSync(dst, template); placed++; console.log(`[plant] ${path.basename(dir)} ← ${name} (${template.length} 字节)`) }
  catch (e) { console.log(`[fail] ${path.basename(dir)}: ${String(e.message).slice(0, 80)}`) }
}

// 已有的新目录先补一遍（最近 10 分钟内的）
for (const n of fs.readdirSync(root)) {
  if (!TS_DIR.test(n)) continue
  const p = path.join(root, n)
  try { if (Date.now() - fs.statSync(p).mtimeMs < 10 * 60_000) plant(p) } catch { /* skip */ }
}

const w = fs.watch(root, (_ev, file) => {
  if (!file || !TS_DIR.test(file)) return
  const p = path.join(root, file)
  setTimeout(() => { try { if (fs.statSync(p).isDirectory()) plant(p) } catch { /* 还没建好 */ } }, 120)
})

console.log(`[watch] ${root} → 新任务目录出现即放入 ${name}（夹具 ${template.length} 字节，${ttl / 1000}s 后自动退出）`)
setTimeout(() => { w.close(); console.log(`[done] 共放入 ${placed} 处`); process.exit(0) }, ttl)
