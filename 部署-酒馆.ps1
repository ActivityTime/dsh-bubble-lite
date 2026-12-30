# 部署-酒馆.ps1 —— 把本插件以「酒馆插件」方式装进 DSHT（热加载，不重启）
#
# 逻辑就是 DSHT 自己的热同步：data/plugins/<文件夹> 出现 → Tavern 生成 .tavern-entry.mjs
# 并写进 profile 的 cordis.patch.yml → DSH 装载；目录删掉 → 条目移除、插件卸载。
#
# 注意两点（实测所得）：
#   1. 只覆盖文件不会重载 —— 入口路径没变，Node 模块缓存不会重新 import。所以要先删目录。
#   2. 不要再用 dsh plugin add link:（那是 DSH 的 profile 插件，会与酒馆通道同名互判重名）。
#
# 用法：
#   pwsh -File .\部署-酒馆.ps1              # 部署 / 更新
#   pwsh -File .\部署-酒馆.ps1 -Remove      # 卸载（删部署目录，patch 自动清理）
#   pwsh -File .\部署-酒馆.ps1 -NoWait      # 不等装载结果

[CmdletBinding()]
param(
  [switch]$Remove,
  [switch]$NoWait,
  [string]$PluginsDir = 'E:\MyWorkSpace\.dsh\profile-data\tavern\data\plugins',
  [string]$PatchFile = 'E:\MyWorkSpace\.dsh\profiles\tavern\cordis.patch.yml',
  [string]$LogFile = 'E:\MyWorkSpace\.dsh\logs'
)

$ErrorActionPreference = 'Stop'
$src = $PSScriptRoot
$name = 'dsh-bubble-lite'
$dst = Join-Path $PluginsDir $name

function Show-Latest([int]$take = 3) {
  $log = Get-ChildItem $LogFile -Filter 'desktop-next-*.jsonl' -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if (-not $log) { return }
  $fs = [IO.File]::Open($log.FullName, 'Open', 'Read', 'Read')
  try {
    $len = [Math]::Min(200000, $fs.Length)
    $fs.Position = $fs.Length - $len
    $buf = New-Object byte[] $len
    $n = $fs.Read($buf, 0, $len)
  } finally { $fs.Close() }
  $text = [Text.Encoding]::UTF8.GetString($buf, 0, $n)
  ($text -split "`n" | Where-Object { $_ -match '\[dsh-bubble-lite\]' } | Select-Object -Last $take) |
    ForEach-Object { try { $j = $_ | ConvertFrom-Json; "{0}  {1}" -f $j.time, ([string]$j.message) } catch {} }
}

function Remove-DeployDir([string]$path) {
  $item = Get-Item -LiteralPath $path -Force
  if ($item.LinkType) { [IO.Directory]::Delete($path); return }
  # 先清只读属性：.git 的 pack/对象文件是只读的，直接 Remove-Item 会抛「目录不是空的」
  Get-ChildItem -LiteralPath $path -Recurse -Force -ErrorAction SilentlyContinue |
    ForEach-Object { try { $_.Attributes = 'Normal' } catch {} }
  Remove-Item -LiteralPath $path -Recurse -Force
}

function Test-PatchEntry {
  if (-not (Test-Path $PatchFile)) { return $false }
  return [bool](Select-String -Path $PatchFile -Pattern "tavern-user-plugin-$name" -Quiet)
}

if ($Remove) {
  if (Test-Path $dst) {
    Remove-DeployDir $dst
    "已删除部署目录：$dst"
  } else { "部署目录本来就不存在：$dst" }
  Start-Sleep -Seconds 4
  "patch 条目：" + $(if (Test-PatchEntry) { '仍在（等一下再看）' } else { '已移除' })
  return
}

# 1) 先删：让 Tavern 移除条目并卸载旧实例
if (Test-Path $dst) {
  Remove-DeployDir $dst
  "已清掉旧部署目录（触发卸载）"
  Start-Sleep -Seconds 3
} else {
  "首次部署，无需清理"
}

# 2) 再放：复制源码（排除文档、备份、测试、依赖）
#    docs/ 与 _archive/ 只是本地资料，运行目录不需要；备份目录体积大且不入库。
$null = robocopy $src $dst /E /XD '.git' '_backup-*' 'test' 'node_modules' 'docs' '_archive' /XF '*.bak-*' '部署-酒馆.ps1' /NFL /NDL /NJH /NJS /NP
if ($LASTEXITCODE -ge 8) { throw "robocopy 失败（exit=$LASTEXITCODE）" }
"已复制到：$dst"

if ($NoWait) { return }

# 3) 等 Tavern 生成守卫入口并装载
for ($i = 0; $i -lt 20; $i++) {
  Start-Sleep -Milliseconds 500
  if ((Test-Path (Join-Path $dst '.tavern-status.json')) -and (Test-PatchEntry)) { break }
}
$status = Join-Path $dst '.tavern-status.json'
"patch 条目：" + $(if (Test-PatchEntry) { '已登记' } else { '未登记（看日志里的跳过原因）' })
if (Test-Path $status) { "状态：" + (Get-Content $status -Raw).Trim() } else { "状态：尚未生成（Tavern 可能还在同步）" }
"最近日志："
Show-Latest 3