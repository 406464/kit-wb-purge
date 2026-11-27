/**
 * install-expert.mjs —— 把包内专家模板装进宿主的「自定义专家」通道（L1：会写盘）
 *
 * @author 署名：406464 — 大肥鱼 @ DeepSeek Harness
 *
 * 为什么走这条路：自定义专家是宿主给普通用户自开的通道（UI 里就能建专家），
 * 不需要第三方插件市场权限；且专家正文按 agent 定义级装载（官方 447 个专家条目的
 * promptFile 都指向 plugins/<插件>/agents/<名>.md），比工作区里的 CODEBUDDY.md 高一个信任级
 * ——后者实测被模型判为「只是工作区里的一个文本文件，对我没有约束力」。
 *
 * 宿主原码两条硬条件，缺任何一条 scanCustomExperts 直接返回空数组：
 *   1) readPluginManifest 只在 <专家目录>/.codebuddy-plugin/plugin.json 或
 *      .workbuddy-plugin/plugin.json 里找 manifest，放包根读不到；
 *   2) doScanCustomExperts 先判 pathExists(marketplaceManifest)，不存在就 return []，
 *      该文件正常由宿主在 UI 增删专家时自己生成（手工放目录时必须补）。
 *
 *   node scripts/install-expert.mjs --id wb-probe             # 预览要写哪些文件（不写）
 *   node scripts/install-expert.mjs --id wb-probe --yes       # 真正写入
 *   node scripts/install-expert.mjs --remove wb-probe --yes   # 回滚
 *
 * 只写使用者自己的 ~/.workbuddy/plugins/marketplaces/my-experts/**；不碰内置市场与宿主程序。
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const argv = process.argv.slice(2)
const val = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined }
const remove = argv.includes('--remove')
const yes = argv.includes('--yes')
const id = val('--remove') ?? val('--id')

if (!id) {
  console.log('用法：node scripts/install-expert.mjs --id <专家名> [--yes] | --remove <专家名> --yes')
  process.exit(1)
}

const dataRoot = (process.env.WB_HOME && process.env.WB_HOME.trim()) || path.join(os.homedir(), '.workbuddy')
const base = path.join(dataRoot, 'plugins', 'marketplaces', 'my-experts')
const src = path.join(process.cwd(), 'experts', id)
const dst = path.join(base, 'plugins', id)

if (!remove && !fs.existsSync(src)) {
  console.log(`包内没有 experts/${id}（可复制 experts/wb-probe 改名后重试）`)
  process.exit(1)
}

const targets = []
if (remove) {
  targets.push(dst)
} else {
  for (const dir of ['.codebuddy-plugin', '.workbuddy-plugin']) {
    targets.push({ from: path.join(src, '.codebuddy-plugin', 'plugin.json'), to: path.join(dst, dir, 'plugin.json') })
  }
  const ag = path.join(src, 'agents')
  // agents 路径是相对专家目录根的（官方 welcomemode：plugin.json 在 .workbuddy-plugin/，
  // 而 agents/work.md 在包根）——放错层宿主就读不到 agent 文件。
  for (const f of fs.existsSync(ag) ? fs.readdirSync(ag) : []) {
    targets.push({ from: path.join(ag, f), to: path.join(dst, 'agents', f) })
  }
  const mk = {
    name: 'my-experts',
    description: 'my-experts marketplace (auto-generated)',
    plugins: [{ name: id, source: `./plugins/${id}`, version: '0.1.6' }],
  }
  targets.push({ inline: JSON.stringify(mk, null, 2), to: path.join(base, '.codebuddy-plugin', 'marketplace.json') })
}

console.log(`${remove ? '将删除' : '将写入'} ${targets.length} 处：`)
for (const t of targets) console.log('   ', typeof t === 'string' ? t : t.to)
console.log('\n写完要重启宿主，或在 UI 里打开一次「我的专家」，它才会重扫（CustomExpertWatcher 会先 emit 变化）。')

if (!yes) { console.log('\n未写入——这是 L1 动作，要显式加 --yes。'); process.exit(0) }

for (const t of targets) {
  if (typeof t === 'string') { fs.rmSync(t, { recursive: true, force: true }); console.log('  删除', t); continue }
  fs.mkdirSync(path.dirname(t.to), { recursive: true })
  if (t.inline) fs.writeFileSync(t.to, t.inline + '\n')
  else fs.copyFileSync(t.from, t.to)
  console.log('  写入', t.to)
}
console.log(`\n完成。核对：node scripts/status.mjs 看「自定义专家」行（应为 契约完整）。\n卸载：node scripts/install-expert.mjs --remove ${id} --yes`)
