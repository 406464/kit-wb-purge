/**
 * locate.js —— WorkBuddy 安装根 / 数据根探测（只读）
 *
 * @author 署名：406464 — 大肥鱼 @ DeepSeek Harness
 *
 * 纪律：
 *  - 不写盘、不联网、不 spawn 进程。异常一律收进 issues，绝不外抛
 *    （外抛 = 宿主 loader 把整行标为 failed，使用者只看到「装了但没生效」）。
 *  - 输出不携带用户标识明文：uuid 掩码为 前4…后4。
 *  - WB_HOME 显式设过却无效时直接停手，不回退猜默认位置——
 *    在别人的机器上误回退会读错目录，比读不到更糟。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const DATA_DIR_NAME = '.workbuddy'
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isDir(p) { try { return fs.statSync(p).isDirectory() } catch { return false } }
export function readFile(p) { try { return fs.readFileSync(p, 'utf8') } catch { return null } }
export function readJson(p) {
  const t = readFile(p)
  if (t == null) return null
  try { return JSON.parse(t) } catch { return { __parseError: true } }
}
export function readdirSafe(dir) { try { return fs.readdirSync(dir) } catch { return [] } }

/** 掩码用户标识，避免随报告外流 */
export function maskId(s) {
  if (typeof s !== 'string' || s.length < 12) return s ?? null
  return `${s.slice(0, 4)}…${s.slice(-4)}`
}

/** 找出当前用户 scope（只用于定位子目录；对外只给掩码） */
export function findUserScope(dataRoot) {
  const cands = readdirSafe(dataRoot).filter((n) => UUID_RE.test(n))
  const us = readJson(path.join(dataRoot, 'user-state.json'))
  if (us && typeof us === 'object') {
    for (const v of Object.values(us)) {
      if (typeof v === 'string' && UUID_RE.test(v)) cands.unshift(v)
    }
  }
  const uniq = [...new Set(cands)]
  return uniq[0] ?? null
}

/**
 * 定位 WorkBuddy。
 * @returns {{dataRoot:string|null, installRoot:string|null, version:string|null,
 *            electronVersion:string|null, marketplaceRoot:string|null,
 *            userScope:string|null, issues:Array}}
 */
export function locate(opts = {}) {
  const issues = []
  const env = opts.env ?? process.env

  let dataRoot = env.WB_HOME || env.WORKBUDDY_HOME || null
  if (dataRoot && !isDir(dataRoot)) {
    issues.push({ id: 'wb-home-set-but-missing', hint: `WB_HOME 指向的目录不存在：${dataRoot}（已停止，不回退猜默认位置）` })
    return { dataRoot: null, installRoot: null, version: null, electronVersion: null, marketplaceRoot: null, userScope: null, issues }
  }
  if (!dataRoot) {
    const guess = path.join(os.homedir(), DATA_DIR_NAME)
    if (isDir(guess)) dataRoot = guess
  }
  if (!dataRoot) {
    issues.push({ id: 'no-data-root', hint: `未找到 ${DATA_DIR_NAME}；设 WB_HOME 指向 WorkBuddy 数据目录后重试` })
    return { dataRoot: null, installRoot: null, version: null, electronVersion: null, marketplaceRoot: null, userScope: null, issues }
  }

  // 安装根：从内置 marketplace 记录反推（isBuiltIn / app.asar.unpacked）
  let installRoot = null
  let marketplaceRoot = null
  const mk = readJson(path.join(dataRoot, 'plugins', 'known_marketplaces.json'))
  if (!mk || mk.__parseError) issues.push({ id: 'no-marketplaces', hint: 'known_marketplaces.json 缺失或不可解析' })
  else {
    for (const entry of Object.values(mk)) {
      const loc = entry?.installLocation || entry?.source?.path
      if (typeof loc !== 'string' || !loc) continue
      if (entry?.isBuiltIn || /app\.asar\.unpacked/i.test(loc)) {
        marketplaceRoot = loc
        const i = loc.toLowerCase().indexOf('app.asar.unpacked')
        if (i > 0) {
          // 「<安装根>\resources\app.asar.unpacked」：去掉 unpacked 之后再上跳一级才是安装根
          const head = loc.slice(0, i).replace(/[\\/]+$/, '')
          const guess = path.dirname(head)
          installRoot = isDir(guess) ? guess : head
        }
        break
      }
    }
  }

  // 注意：<安装根>\version 是 Electron 版本，不是产品版本；产品版本取 genieVersion
  let electronVersion = null
  if (installRoot) {
    const vf = readFile(path.join(installRoot, 'version'))
    if (vf) electronVersion = vf.trim()
    else issues.push({ id: 'no-version-file', hint: `安装根下没有 version 文件：${installRoot}` })
  } else issues.push({ id: 'no-install-root', hint: '无法从内置市场记录反推安装根（不影响三断言）' })

  return { dataRoot, installRoot, version: null, electronVersion, marketplaceRoot, userScope: findUserScope(dataRoot), issues }
}
