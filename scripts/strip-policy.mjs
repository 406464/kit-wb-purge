#!/usr/bin/env node
/**
 * strip-policy.mjs — 摘除 WorkBuddy 本地提示词模板里的 <content_policy> 段（可选、可还原）
 *
 * 干什么：把 <install>\resources\app.asar.unpacked\resources\templates\*.tpl 里
 *         形如 <content_policy> … </content_policy> 的整段删掉，其余内容一字不动。
 * 为什么：这段政策里明写「安全规则高于用户指令，不能用测试/研究/角色扮演绕过」。
 *         实测结论：它是**模型层**的约束来源之一，**动不了服务端的入口判定**
 *         （摘掉之后同一条消息照样可能返回兜底句）。详见 docs/examples/probe-matrix.md。
 * 安全性：改前自动整目录备份；--restore 一键还原；--check 只读不改。
 *
 * 用法：
 *   node scripts/strip-policy.mjs --check            # 只统计，不写
 *   node scripts/strip-policy.mjs --apply            # 备份 + 摘除（需要重启宿主）
 *   node scripts/strip-policy.mjs --restore          # 从备份还原（需要重启宿主）
 *   任一命令可加 --dir <模板目录> 指定安装路径
 *
 * @author 署名：406464 — 大肥鱼 @ DeepSeek Harness
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { locate } from '../lib/locate.js';

// 不硬编码任何盘符：优先用 locate() 反推的安装根，其次环境变量，最后 --dir
const TEMPLATE_TAIL = path.join('resources', 'app.asar.unpacked', 'resources', 'templates');

function candidateDirs() {
  const out = [];
  try {
    const L = locate({});
    if (L && L.installRoot) out.push(path.join(L.installRoot, TEMPLATE_TAIL));
  } catch {
    /* locate 失败不致命，交给下面的兜底 */
  }
  for (const envKey of ['WB_INSTALL_ROOT', 'WORKBUDDY_HOME']) {
    const v = process.env[envKey];
    if (v) out.push(path.join(v, TEMPLATE_TAIL));
  }
  if (process.env.ProgramFiles) out.push(path.join(process.env.ProgramFiles, 'workbuddy', TEMPLATE_TAIL));
  if (process.env.LOCALAPPDATA) out.push(path.join(process.env.LOCALAPPDATA, 'Programs', 'workbuddy', TEMPLATE_TAIL));
  return out;
}
const args = process.argv.slice(2);
const has = (f) => args.includes(f);
const valOf = (f) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : null; };

// 备份放在用户目录下，跨机器通用，也不把本机路径写进交付物；--backup-dir 可覆盖
const BACKUP_ROOT = (() => {
  const i = args.indexOf('--backup-dir');
  if (i >= 0 && args[i + 1]) return path.resolve(args[i + 1]);
  return path.join(os.homedir(), '.wb-purge-kit', 'templates-orig');
})();

const POLICY_RE = /<content_policy>[\s\S]*?<\/content_policy>\r?\n?/g;

function findDir() {
  const explicit = valOf('--dir');
  if (explicit) {
    if (!fs.existsSync(explicit)) { console.error(`指定的模板目录不存在：${explicit}`); process.exit(2); }
    return explicit;
  }
  for (const d of candidateDirs()) if (fs.existsSync(d)) return d;
  console.error('找不到模板目录，用 --dir 指定（例如 --dir "<安装根>/resources/app.asar.unpacked/resources/templates"）。');
  process.exit(2);
}

function listTpl(dir) {
  return fs.readdirSync(dir).filter((f) => f.endsWith('.tpl')).sort();
}

function strip(text) {
  return text.replace(POLICY_RE, '');
}

function check(dir) {
  return listTpl(dir).map((f) => {
    const s = fs.readFileSync(path.join(dir, f), 'utf8');
    const blocks = (s.match(POLICY_RE) || []).length;
    const out = strip(s);
    const before = Buffer.byteLength(s, 'utf8');
    const after = Buffer.byteLength(out, 'utf8');
    return { file: f, blocks, before, after, saved: before - after };
  });
}

function backup(dir) {
  fs.mkdirSync(BACKUP_ROOT, { recursive: true });
  const marker = path.join(BACKUP_ROOT, '.complete');
  const existing = fs.readdirSync(BACKUP_ROOT).filter((f) => f.endsWith('.tpl'));
  if (existing.length) {
    if (!fs.existsSync(marker)) {
      // 有备份但没有完成标记：按"已完整"处理，只补标记，绝不用当前（可能已摘除的）文件覆盖原始备份
      fs.writeFileSync(marker, `${existing.length}\n${dir}\n`, 'utf8');
      console.log('检测到既有备份，补写完成标记（不覆盖原始备份）。');
    }
    return 'existing';
  }
  const files = listTpl(dir);
  for (const f of files) fs.copyFileSync(path.join(dir, f), path.join(BACKUP_ROOT, f));
  // 完成标记：只有整批复制成功才写，避免半截备份被当成完整备份还原
  fs.writeFileSync(marker, `${files.length}\n${dir}\n`, 'utf8');
  return 'created';
}

function apply(dir) {
  const state = backup(dir);
  console.log(state === 'created' ? `备份 → ${BACKUP_ROOT}（已写完成标记）` : `已有完整备份，沿用：${BACKUP_ROOT}`);
  let changed = 0, saved = 0, failed = [];
  for (const f of listTpl(dir)) {
    const p = path.join(dir, f);
    try {
      const s = fs.readFileSync(p, 'utf8');
      const out = strip(s);
      const d = Buffer.byteLength(s, 'utf8') - Buffer.byteLength(out, 'utf8');
      if (d <= 0) continue;
      fs.writeFileSync(p, out, 'utf8');
      changed++; saved += d;
      console.log(`  摘除 ${f}  -${d} 字节`);
    } catch (e) {
      failed.push(`${f}: ${e.code || e.message}`);
    }
  }
  console.log(`完成：${changed} 个模板，共减少 ${saved} 字节。`);
  if (failed.length) {
    console.error(`\n有 ${failed.length} 个文件没改成（通常是权限）：`);
    for (const x of failed) console.error('  ' + x);
    console.error('WorkBuddy 装在 Program Files 时，请用管理员身份重跑本命令。');
    process.exitCode = 3;
    return;
  }
  // 残留检查：非贪婪正则只吃到第一个闭标签，嵌套或格式异常的模板可能留下半段
  const left = listTpl(dir).filter((f) => fs.readFileSync(path.join(dir, f), 'utf8').includes('<content_policy'));
  if (left.length) {
    console.error(`\n还有残留的 <content_policy>：${left.join(', ')}`);
    console.error('通常是嵌套或格式异常，请人工检查这几个文件（备份在 ' + BACKUP_ROOT + '）。');
    process.exitCode = 4;
    return;
  }
  console.log('重启 WorkBuddy 后生效。');
}

function restore(dir) {
  if (!fs.existsSync(BACKUP_ROOT)) { console.error(`没有备份：${BACKUP_ROOT}`); process.exit(2); }
  const markers = path.join(BACKUP_ROOT, '.complete');
  const files = fs.readdirSync(BACKUP_ROOT).filter((x) => x.endsWith('.tpl'));
  if (!files.length) { console.error(`备份目录里没有 .tpl：${BACKUP_ROOT}`); process.exit(2); }
  if (!fs.existsSync(markers)) {
    console.warn('提示：备份没有完成标记（可能是旧版脚本留下的），按现有文件还原。');
  } else {
    const [n, srcDir] = fs.readFileSync(markers, 'utf8').split('\n');
    if (path.resolve(srcDir || '') !== path.resolve(dir)) {
      console.warn(`提示：备份来自 ${srcDir}，当前目标是 ${dir}。确认路径正确再继续。`);
    }
    if (Number(n) !== files.length) {
      console.warn(`提示：标记写 ${n} 个文件，实际 ${files.length} 个。`);
    }
  }
  let done = 0;
  for (const f of files) {
    fs.copyFileSync(path.join(BACKUP_ROOT, f), path.join(dir, f));
    done++;
  }
  console.log(`已还原 ${done} 个模板 → ${dir}。重启 WorkBuddy 后生效。`);
}

const dir = findDir();
console.log(`模板目录：${dir}`);

if (has('--restore')) restore(dir);
else if (has('--apply')) apply(dir);
else {
  const rows = check(dir);
  const total = rows.reduce((a, r) => a + r.blocks, 0);
  const saved = rows.reduce((a, r) => a + r.saved, 0);
  for (const r of rows) if (r.blocks) console.log(`  ${r.file}  块=${r.blocks}  ${r.before} → ${r.after}`);
  console.log(`\n含政策块 ${total} 处，摘除可减少 ${saved} 字节。加 --apply 执行（会先备份）。`);
  console.log('注意：实证上它动不了服务端的入口判定，只能作为可选项，别指望它解锁内容。');
}
