# host-redirect.ps1 —— 把 chat 域名临时指到本机中继（DNS 层旁挂），可完整还原
#
# 署名：406464 — 大肥鱼 @ DeepSeek Harness
#
# 用于宿主把自家域名写死直连、不吃代理的环境（实测：带 HTTPS_PROXY 启动后日志仍是 DIRECT）。
# hosts 会强制所有解析落到 127.0.0.1，配合中继的 --https-port 443 + --upstream 保持真实回源。
#
#   装上：powershell -NoProfile -ExecutionPolicy Bypass -File scripts/host-redirect.ps1 -Apply
#   还原：powershell -NoProfile -ExecutionPolicy Bypass -File scripts/host-redirect.ps1 -Revert
#
# 注意：写 hosts 需要管理员。若从普通会话运行，脚本会自动提权（弹 UAC，由你点）。
# 期间**所有**程序访问这三个域名都会落到本机中继；中继不匹配的路径原样回源，但请只在实验窗口内开启，做完立刻 -Revert。

param(
    [switch]$Apply,
    [switch]$Revert,
    [string[]]$Domains = @('www.workbuddy.cn', 'copilot.tencent.com', 'wb.tencentbuddy.com', 'open.workbuddy.cn'),
    [string]$Mark = 'wbkit-relay',
    [switch]$AddV6 = $true
)
$ErrorActionPreference = 'Stop'
$hostsFile = Join-Path $env:SystemRoot 'System32\drivers\etc\hosts'
$bak = "$hostsFile.$Mark.bak"

function Show-State {
    $lines = Get-Content $hostsFile -ErrorAction SilentlyContinue
    $mine = $lines | Where-Object { $_ -match [regex]::Escape("# $Mark") }
    Write-Host "hosts 里属于本工具的条目: $($mine.Count)"
    if ($mine) { $mine | ForEach-Object { "   $_" } }
}

# PS 5.1 没有 $IsAdmin：用 Windows 主体自己判管理员
$isAdmin=([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    # 自动提权重跑（UAC 由你点）
    $argList = @('-NoProfile','-ExecutionPolicy','Bypass','-File',$PSCommandPath)
    if ($Apply) { $argList += '-Apply' }
    if ($Revert) { $argList += '-Revert' }
    foreach ($d in $Domains) { $argList += @('-Domains', $d) }
    Start-Process -FilePath 'powershell.exe' -ArgumentList $argList -Verb RunAs
    Write-Host '已请求管理员权限（UAC），请在弹窗里确认。'
    exit 0
}

if ($Revert) {
    $lines = @(Get-Content $hostsFile -ErrorAction SilentlyContinue)
    $kept = @($lines | Where-Object { $_ -notmatch [regex]::Escape("# $Mark") })
    # 硬保护：读到空就别写，避免把整个 hosts 清空（这也是"流不可读"报错的来源）
    if ($lines.Count -eq 0) { Write-Error "hosts 读取为空，已中止（不会覆盖系统文件）"; exit 1 }
    if ($kept.Count -ge $lines.Count) { Write-Host '没有本工具写入的条目，无需还原。'; exit 0 }
    Set-Content -Path $hostsFile -Value $kept -Encoding utf8
    Write-Host "已移除本工具写入的 $($lines.Count - $kept.Count) 行。"
    Show-State
    exit 0
}

if (-not $Apply) { Write-Host '给 -Apply 或 -Revert'; exit 1 }

if (-not (Test-Path $bak)) { Copy-Item $hostsFile $bak; Write-Host "已备份 hosts → $bak" }
$lines = Get-Content $hostsFile -ErrorAction SilentlyContinue
$kept = $lines | Where-Object { $_ -notmatch [regex]::Escape("# $Mark") }
# **必须同时写 A(127.0.0.1) 与 AAAA(::1)**：只写 IPv4 时，客户端会优先走 IPv6 的 AAAA 记录，
# 实测就是这样绕过了中继（/v2/chat/busy 走 IPv4 被截到，chat/completions 走 IPv6 没被截到）。
$add = @()
foreach ($d in $Domains) {
    $add += "127.0.0.1 $d # $Mark"
    if ($AddV6) { $add += "::1 $d # $Mark" }
}
Set-Content -Path $hostsFile -Value ($kept + $add) -Encoding utf8
Write-Host "已写入 $($add.Count) 条映射（IPv4 + IPv6）→ 回环"
Show-State
Write-Host "`n现在起中继（管理员窗口里，端口 443 需要管理员）："
Write-Host '  node scripts\chat-relay.mjs --cert <证书目录> --https-port 443 --upstream 127.0.0.1:<你现有代理端口>'
Write-Host "`n做完务必：powershell -File scripts\host-redirect.ps1 -Revert"
