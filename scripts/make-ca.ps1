# make-ca.ps1 —— 生成 relay 用的自签 CA 与叶子证书
#
# 署名：406464 — 大肥鱼 @ DeepSeek Harness
#
# 简化路线（避开 .NET Framework 的私钥导出难题）：
#   - 叶子证书导成 **PFX**：Node 的 tls.createServer 原生支持 { pfx, passphrase }，不需要 PEM 私钥。
#   - CA 只导 **公钥证书 PEM**（追加进宿主的 system-ca-bundle.pem 用得上），CA 私钥留在 PFX 里不外流。
# 证书只短暂存在于 CurrentUser\My，脚本结束即删除该 store 项；不会装进任何信任库。
#
# 用法：powershell -NoProfile -ExecutionPolicy Bypass -File scripts/make-ca.ps1 -OutDir <目录> -Password <口令>

param(
    [string]$OutDir = (Join-Path $PSScriptRoot '..\relay-certs'),
    [string[]]$DnsNames = @('www.workbuddy.cn', 'copilot.tencent.com', 'wb.tencentbuddy.com', 'open.workbuddy.cn'),
    [string]$Password = 'wbkit-relay',
    [int]$Years = 3
)
$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$OutDir = (Resolve-Path $OutDir).Path
$sec = ConvertTo-SecureString $Password -AsPlainText -Force

function To-Pem([byte[]]$der, [string]$label) {
    $b64 = [Convert]::ToBase64String($der)
    $lines = @()
    for ($i = 0; $i -lt $b64.Length; $i += 64) { $lines += $b64.Substring($i, [Math]::Min(64, $b64.Length - $i)) }
    return "-----BEGIN $label-----`n" + ($lines -join "`n") + "`n-----END $label-----`n"
}

$end = [DateTime]::Now.AddYears($Years)

$ca = New-SelfSignedCertificate -Subject 'CN=wbkit-relay-ca' -DnsName 'wbkit-relay-ca' `
    -CertStoreLocation 'Cert:\CurrentUser\My' -KeyUsage CertSign, CRLSign -KeyAlgorithm RSA -KeyLength 2048 `
    -HashAlgorithm SHA256 -NotAfter $end -TextExtension @('2.5.29.19={critical}{text}ca=TRUE')

$leaf = New-SelfSignedCertificate -Subject "CN=$($DnsNames[0])" -DnsName $DnsNames `
    -CertStoreLocation 'Cert:\CurrentUser\My' -Signer $ca -KeyUsage DigitalSignature `
    -KeyAlgorithm RSA -KeyLength 2048 -HashAlgorithm SHA256 -NotAfter $end `
    -TextExtension @('2.5.29.19={critical}{text}ca=FALSE')

Export-PfxCertificate -Cert "Cert:\CurrentUser\My$($leaf.Thumbprint)" -FilePath (Join-Path $OutDir 'leaf.pfx') -Password $sec | Out-Null
Export-PfxCertificate -Cert "Cert:\CurrentUser\My$($ca.Thumbprint)"   -FilePath (Join-Path $OutDir 'ca.pfx')   -Password $sec | Out-Null
Set-Content -Path (Join-Path $OutDir 'ca-cert.pem') -Value (To-Pem $ca.RawData 'CERTIFICATE') -Encoding ascii -NoNewline

Remove-Item "Cert:\CurrentUser\My$($leaf.Thumbprint)" -Force -ErrorAction SilentlyContinue
Remove-Item "Cert:\CurrentUser\My$($ca.Thumbprint)" -Force -ErrorAction SilentlyContinue

Write-Host '已生成（临时 store 项已删除）：'
Get-ChildItem $OutDir | ForEach-Object { "   $($_.Name)  $($_.Length) 字节" }
Write-Host "`nleaf SANs : $($DnsNames -join ', ')"
Write-Host "PFX 口令  : $Password"
Write-Host "`n下一步（安全敏感、需明确同意）：把 ca-cert.pem 追加到 <数据目录>\system-ca-bundle.pem（先备份那个文件）"
