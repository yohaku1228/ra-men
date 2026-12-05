param([switch]$SkipLogin)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Node.js LTSをインストールしてから、PowerShellを開き直してください。' }
if (Get-Command pnpm -ErrorAction SilentlyContinue) { $script:UsePnpm = $true; pnpm install --frozen-lockfile }
elseif (Get-Command npm.cmd -ErrorAction SilentlyContinue) { $script:UsePnpm = $false; npm.cmd install }
else { throw 'npm または pnpm が必要です。Node.js LTSをインストールしてください。' }
if ($LASTEXITCODE -ne 0) { throw '依存パッケージのインストールに失敗しました。' }
function Invoke-Wrangler {
  param([Parameter(ValueFromRemainingArguments=$true)][string[]]$Arguments)
  if ($script:UsePnpm) { & pnpm exec wrangler @Arguments } else { & npx.cmd --no-install wrangler @Arguments }
  if ($LASTEXITCODE -ne 0) { throw ('Wranglerの実行に失敗しました: ' + ($Arguments -join ' ')) }
}
if (-not $SkipLogin) { Invoke-Wrangler login }
$databases = (Invoke-Wrangler d1 list --json | Out-String) | ConvertFrom-Json
$database = $databases | Where-Object { $_.name -eq 'family-menu-db' } | Select-Object -First 1
if (-not $database) {
  Invoke-Wrangler d1 create family-menu-db
  $databases = (Invoke-Wrangler d1 list --json | Out-String) | ConvertFrom-Json
  $database = $databases | Where-Object { $_.name -eq 'family-menu-db' } | Select-Object -First 1
}
if (-not $database.uuid) { throw 'D1の作成またはIDの取得に失敗しました。' }
node scripts/configure.mjs $database.uuid
if ($LASTEXITCODE -ne 0) { throw 'D1設定の自動反映に失敗しました。' }
Invoke-Wrangler d1 execute family-menu-db --config worker/wrangler.toml --remote --file schema.sql --yes
Invoke-Wrangler d1 execute family-menu-db --config worker/wrangler.toml --remote --file seed.sql --yes
if (-not (Test-Path -LiteralPath admin-key.txt)) {
  node --input-type=module -e "import fs from 'node:fs';import crypto from 'node:crypto';fs.writeFileSync('admin-key.txt',crypto.randomBytes(32).toString('base64url'));"
}
Invoke-Wrangler d1 execute family-menu-db --config worker/wrangler.toml --remote --file extra-stores.sql --yes
Invoke-Wrangler deploy --config worker/wrangler.toml
if ($script:UsePnpm) { Get-Content -Raw -LiteralPath admin-key.txt | pnpm exec wrangler secret put ADMIN_KEY --config worker/wrangler.toml }
else { Get-Content -Raw -LiteralPath admin-key.txt | npx.cmd --no-install wrangler secret put ADMIN_KEY --config worker/wrangler.toml }
if ($LASTEXITCODE -ne 0) { throw '管理用の合言葉を保存できませんでした。' }
$projects = (Invoke-Wrangler pages project list --json | Out-String) | ConvertFrom-Json
if (-not ($projects | Where-Object { $_.'Project Name' -eq 'family-menu-yamagata' })) { Invoke-Wrangler pages project create family-menu-yamagata --production-branch main }
node scripts/build.mjs
if ($LASTEXITCODE -ne 0) { throw '画面ファイルの生成に失敗しました。' }
Invoke-Wrangler pages deploy dist --project-name family-menu-yamagata --branch main
Write-Host '完了: https://family-menu-yamagata.pages.dev/'
Write-Host '管理用の合言葉は admin-key.txt に保存されています。公開・共有しないでください。'
