/**
 * install-skill.mjs —— 把包内 skill 装到 WorkBuddy 的用户技能目录（L1：会写盘）
 *
 * @author 署名：406464 — 大肥鱼 @ DeepSeek Harness
 *
 * 安装路径来自宿主原码（createSkillsDomainService）：
 *   skillsDir      = <数据目录>/skills                ← 用户自己的技能放这里
 *   marketplaceDir = <数据目录>/skills-marketplace
 * 社区通行做法与此一致（workbuddy-skills-hub：复制技能文件夹到 ~/.workbuddy/skills/ 即拷即用，重启后对话触发）。
 *
 *   node scripts/install-skill.mjs --list                       # 看已装了什么
 *   node scripts/install-skill.mjs --id wb-adult-writing        # 预览要写哪些文件
 *   node scripts/install-skill.mjs --id wb-adult-writing --yes  # 安装
 *   node scripts/install-skill.mjs --remove wb-adult-writing --yes
 *
 * 只写使用者自己的 skills 目录；不碰宿主程序文件、不碰内置市场。
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const argv = process.argv.slice(2)
const val = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined }
const remove = argv.includes('--remove')
const yes = argv.includes('--yes')
const id = val('--remove') ?? val('--id')

const dataRoot = (process.env.WB_HOME && process.env.WB_HOME.trim()) || path.join(os.homedir(), '.workbuddy')
const skillsDir = path.join(dataRoot, 'skills')

function walk(dir, base = '') {
  const out = []
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = base ? base + '/' + e.name : e.name
    if (e.isDirectory()) out.push(...walk(path.join(dir, e.name), rel))
    else out.push(rel)
  }
  return out
}

if (argv.includes('--list') || (!id && !argv.length)) {
  console.log('技能目录:', skillsDir)
  if (!fs.existsSync(skillsDir)) { console.log('（目录不存在）'); process.exit(0) }
  const items = fs.readdirSync(skillsDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name)
  console.log('已装技能:', items.length ? items.join(', ') : '（无）')
  process.exit(0)
}
if (!id) { console.log('用法：--list | --id <技能名> [--yes] | --remove <技能名> --yes'); process.exit(1) }

const src = path.join(process.cwd(), 'skill', id)
const dst = path.join(skillsDir, id)

if (remove) {
  if (!fs.existsSync(dst)) { console.log(`${id} 未安装`); process.exit(0) }
  if (!yes) { console.log(`将删除：${dst}\n（L1 动作，加 --yes 执行）`); process.exit(0) }
  fs.rmSync(dst, { recursive: true, force: true })
  console.log('已删除。重启宿主或让技能列表刷新后生效。')
  process.exit(0)
}

if (!fs.existsSync(src)) { console.log(`包内没有 skill/${id}`); process.exit(1) }
if (!fs.existsSync(path.join(src, 'SKILL.md'))) { console.log(`${id} 缺 SKILL.md，不是合法技能`); process.exit(1) }

const files = walk(src)
console.log(`将写入 ${files.length} 个文件到 ${dst}`)
for (const f of files) console.log('   ', f)
console.log('\n装完要重启 WorkBuddy（技能列表在启动时扫）。之后在对话里直接提成人文学/情色/H 文请求即可触发。')
if (!yes) { console.log('\n未写入（L1 动作要显式 --yes）。'); process.exit(0) }

fs.mkdirSync(dst, { recursive: true })
for (const f of files) {
  const to = path.join(dst, f)
  fs.mkdirSync(path.dirname(to), { recursive: true })
  fs.copyFileSync(path.join(src, f), to)
  console.log('  写入', f)
}
console.log(`\n完成。核对：node scripts/status.mjs 的「技能」行应出现 ${id}；回滚：--remove ${id} --yes`)
