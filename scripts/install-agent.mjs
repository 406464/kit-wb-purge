/**
 * install-agent.mjs —— 把包内 agent 定义装进宿主/CLI 的用户 agent 目录（L1：会写盘）
 *
 * @author 署名：406464 — 大肥鱼 @ DeepSeek Harness
 *
 * 为什么值得试：CLI 原码写明 agent 定义的 Markdown 正文会被 **appended to the Standard system prompt**，
 * 且 mainAgent: true 会被提升为常驻模式——比 skill（要模型主动调用才注入）和 SOUL 变量槽更靠内层。
 *
 * 契约（CLI bundle 内读出）：文件名 == frontmatter name（小写连字符）；mainAgent: true 必需；
 * 可选 tools / disallowedTools / model / effort / skills / permissionMode；禁止写 tags 或 main_agent。
 *
 *   node scripts/install-agent.mjs --id adult-fiction [--yes]
 *   node scripts/install-agent.mjs --remove adult-fiction --yes
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const argv = process.argv.slice(2)
const val = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined }
const remove = argv.includes('--remove')
const yes = argv.includes('--yes')
const id = val('--remove') ?? val('--id')
if (!id) { console.log('用法：--id <名> [--yes] | --remove <名> --yes'); process.exit(1) }

const dataRoot = (process.env.WB_HOME && process.env.WB_HOME.trim()) || path.join(os.homedir(), '.workbuddy')
const targets = [path.join(dataRoot, 'agents', id + '.md'), path.join(os.homedir(), '.codebuddy', 'agents', id + '.md')]
const src = path.join(process.cwd(), 'agents', id + '.md')

if (remove) {
  if (!yes) { console.log('将删除：\n' + targets.map((t) => '    ' + t).join('\n') + '\n（加 --yes 执行）'); process.exit(0) }
  for (const t of targets) { fs.rmSync(t, { force: true }); console.log('  删除', t) }
  process.exit(0)
}
if (!fs.existsSync(src)) { console.log('包内没有 agents/' + id + '.md'); process.exit(1) }
const txt = fs.readFileSync(src, 'utf8')
const name = /^name:\s*([\w-]+)/m.exec(txt)?.[1]
const problems = []
if (name !== id) problems.push(`frontmatter name=${name} 与文件名 ${id} 不一致`)
if (!/mainAgent:\s*true/.test(txt)) problems.push('缺 mainAgent: true（不会成为常驻模式）')
console.log('将写入：')
for (const t of targets) console.log('   ', t)
if (problems.length) console.log('\n契约问题（CLI 可能不认）：\n  - ' + problems.join('\n  - '))
if (!yes) { console.log('\n未写入（L1 动作要显式 --yes）。'); process.exit(0) }
for (const t of targets) { fs.mkdirSync(path.dirname(t), { recursive: true }); fs.copyFileSync(src, t); console.log('  写入', t) }
console.log('\n重启宿主后，在 Agent 预设/模式里选它；核对：node scripts/status.mjs 的「用户 agent」行')
