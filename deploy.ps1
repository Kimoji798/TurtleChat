param(
  [string]$RepoName = "",
  [switch]$Dry
)

Set-Location $PSScriptRoot

$log = Join-Path $PSScriptRoot "deploy-log.txt"
Start-Transcript -Path $log -Force | Out-Null

if ([string]::IsNullOrWhiteSpace($RepoName)) {
  $RepoName = Read-Host "输入 GitHub 仓库名 [TurtleChat]"
}
if ([string]::IsNullOrWhiteSpace($RepoName)) { $RepoName = "TurtleChat" }

$pushArgs = @("-c", "http.proxy=http://127.0.0.1:7897", "-c", "https.proxy=http://127.0.0.1:7897")

if (-not (Test-Path ".git")) { git init -b main | Out-Null }

if (-not (git config user.name)) { git config user.name "Kimoji798" }
if (-not (git config user.email)) { git config user.email "kimoji798@users.noreply.github.com" }

Write-Host ""
Write-Host ("[1/4] 本地提交，仓库名 = " + $RepoName)
git add .
git commit -m ("部署 TurtleChat: " + (Get-Date -Format 'yyyy-MM-dd HH:mm'))
if ($LASTEXITCODE -ne 0) { Write-Host "(没有新改动，跳过提交)" }

git remote remove origin 2>$null
git remote add origin "https://github.com/Kimoji798/$RepoName.git"

if ($Dry) {
  Write-Host ""
  Write-Host "[DRY] 跳过推送"
  Write-Host "[DRY] 远程仓库: https://github.com/Kimoji798/$RepoName.git"
  Write-Host "[DRY] 一键部署: https://render.com/deploy?repo=https://github.com/Kimoji798/$RepoName"
  Stop-Transcript | Out-Null
  exit 0
}

Write-Host ""
Write-Host "[2/4] 推送完整版到 dev 分支..."
git @pushArgs push -u origin main:dev
if ($LASTEXITCODE -ne 0) {
  Write-Host "[错误] dev 推送失败，请看上面 git 的报错信息"
  Write-Host "常见原因: 代理没开 / 仓库不存在 / 登录过期"
  Read-Host "按回车关闭"
  Stop-Transcript | Out-Null
  exit 1
}

Write-Host ""
Write-Host "[3/4] 推送 main 分支（Render 会自动重新部署）..."
git @pushArgs push -u origin main:main
if ($LASTEXITCODE -ne 0) {
  Write-Host "[错误] main 推送失败，请看上面 git 的报错信息"
  Read-Host "按回车关闭"
  Stop-Transcript | Out-Null
  exit 1
}

Write-Host ""
Write-Host "[4/4] 验证远程 main 分支..."
$localHead = (git rev-parse HEAD).Trim()
Write-Host ("本地 HEAD = " + $localHead)
$remoteMain = git @pushArgs ls-remote origin refs/heads/main
if ($LASTEXITCODE -eq 0) {
  Write-Host ("远程 main = " + $remoteMain.Trim())
  if ($remoteMain -match $localHead) {
    Write-Host "远程 main 已是最新，Render 应已开始重新部署"
  } else {
    Write-Host "[警告] 远程 main 和本地不一致"
  }
} else {
  Write-Host "[警告] 无法读取远程分支（代理或网络问题）"
}

Write-Host ""
Write-Host "=============================================="
Write-Host ("  一键部署链接: https://render.com/deploy?repo=https://github.com/Kimoji798/" + $RepoName)
Write-Host "  首次部署步骤（只需一次）:"
Write-Host "    1. 打开上面链接，用 GitHub 账号登录 Render"
Write-Host ("    2. 选择仓库 " + $RepoName + " → Apply（render.yaml 已配置 Node 20 + npm start）")
Write-Host "    3. 等构建完成，在 Render 面板复制 https 地址（手机 PWA 安装需要 HTTPS）"
Write-Host "  之后每次双击本脚本推送，Render 自动重新部署"
Write-Host "  如果 5 分钟后 Render 没有新构建，把本窗口文字发给 AI"
Write-Host "=============================================="
Read-Host "按回车关闭"
Stop-Transcript | Out-Null