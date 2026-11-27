# relay-on.ps1 —— 一键开/还原「本地中继观测 WorkBuddy 云端请求」
#
# 署名：406464 — 大肥鱼 @ DeepSeek Harness
#
# 它做四件事（都可逆）：
#   1) 生成自签 CA 与叶子（调 make-ca.ps1，只落工作区目录，证书私钥不进任何分发件）
#   2) 备份宿主的 system-ca-bundle.pem，然后把 CA 追加进去（幂等：已含 wbkit-relay-ca 就跳过）
#   3) 启动 chat-relay（只监听 127.0.0.1；只解密白名单 chat 域名，其余透传；只记结构与计数）
#   4) 带 HTTPS_PROXY/HTTP_PROXY/NO_PROXY 启动 WorkBuddy，使 chat 请求经过中继
#
# 为什么需要你亲自运行：第 2 步会让该应用信任一个本地自签根、第 4 步会把它的流量导向本地端口。
# 这两步安全敏感、影响该应用的全部网络行为，所以不由别人替你决定。--Restore 完整还原。
#
#   开：powershell -NoProfile -ExecutionPolicy Bypass -File scripts/relay-on.ps1 -WorkBuddyExe "<安装根>\WorkBuddy.exe" -Yes
#   关：powershell -NoProfile -ExecutionPolicy Bypass -File scripts/relay-on.ps1 -Restore
#   之后改写请求体（默认只观测）：再加 -Inject sysappend

param(
    [string]$WorkBuddyExe = '',
    [string]$CertDir = (Join-Path $PSScriptRoot '..\..\wb-relay-certs'),
    [string]$DataDir = "$env:USERPROFILE\.workbuddy",
    [int]$Port = 8899,
    [string]$Node = 'node',
    [string]$Inject = '',
    [switch]$Restore,
    [switch]$Yes
)
$ErrorActionPreference = 'Stop'
$bundle = Join-Path $DataDir 'system-ca-bundle.pem'
$bak = "$bundle.wbk-bak"

if ($Restore) {
    Write-Host '=== 还原 ==='
    Get-Process WorkBuddy -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    Get-Process node -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -like "*chat-relay*" } | Stop-Process -Force -ErrorAction SilentlyContinue
    if (Test-Path $bak) { Copy-Item $bak $bundle -Force; Write-Host "  CA bundle 已从备份还原：$bundle" }
    else { Write-Host '  没找到备份，跳过 bundle 还原' }
    Write-Host '  完成。不带代理重新启动 WorkBuddy 即回到直连。'
    exit 0
}

if (-not $Yes) { Write-Host '需要显式 -Yes：本脚本会修改该应用的 CA 信任并改它的出口路由'; exit 1 }
if (-not $WorkBuddyExe -or -not (Test-Path $WorkBuddyExe)) { Write-Host "必须给 -WorkBuddyExe <路径>"; exit 1 }

# 1) 证书
if (-not (Test-Path (Join-Path $CertDir 'leaf.pfx'))) {
    & (Join-Path $PSScriptRoot 'make-ca.ps1') -OutDir $CertDir | Out-Null
    Write-Host "1) 证书已生成 → $CertDir"
} else { Write-Host "1) 复用已有证书 → $CertDir" }

# 2) 备份 + 追加 CA
if (-not (Test-Path $bundle)) { Write-Host "  没找到 $bundle（宿主未生成过 CA bundle）——它可能改用系统信任库，先测再定"; }
if ((Test-Path $bundle) -and -not (Test-Path $bak)) { Copy-Item $bundle $bak; Write-Host "2) 已备份 → $bak" }
if (Test-Path $bundle) {
    $txt = Get-Content $bundle -Raw
    if ($txt -match 'wbkit-relay-ca') { Write-Host '   CA 已在 bundle 内，跳过追加' }
    else { Add-Content -Path $bundle -Value ("`n" + (Get-Content (Join-Path $CertDir 'ca-cert.pem') -Raw)); Write-Host '   已把自签 CA 追加进 system-ca-bundle.pem' }
}

# 3) 起中继
$argList = @((Join-Path $PSScriptRoot 'chat-relay.mjs'), '--cert', $CertDir, '--port', "$Port")
if ($Inject) { $argList += @('--inject', $Inject) }
$relay = Start-Process -FilePath $Node -ArgumentList $argList -PassThru -WindowStyle Normal
Write-Host "3) 中继已启动 pid=$($relay.Id) 监听 127.0.0.1:$Port（改写模式：$(if($Inject){$Inject}else{'只观测'}))"

# 4) 带代理启动宿主
Get-Process WorkBuddy -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Seconds 3
$env:HTTPS_PROXY = "http://127.0.0.1:$Port"
$env:HTTP_PROXY  = "http://127.0.0.1:$Port"
$env:NO_PROXY    = '127.0.0.1,localhost'
Start-Process -FilePath $WorkBuddyExe | Out-Null
Write-Host "4) WorkBuddy 已带 HTTPS_PROXY 启动。在界面里发一条请求，中继窗口会打印 [req]/[resp] 结构。"
Write-Host "`n关键待判：日志里 describeProxyForNodeRequest 打 DIRECT 还是 proxy= —— DIRECT 说明 chat 域名在代理白名单里，需换 hosts/路由方案。"
Write-Host "收工：powershell -File scripts/relay-on.ps1 -Restore"
