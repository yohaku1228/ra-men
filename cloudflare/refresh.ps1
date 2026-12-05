param([string]$Store)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$key = (Get-Content -Raw -LiteralPath admin-key.txt).Trim()
$url = 'https://family-menu-api.marukan1228sr.workers.dev/api/admin/refresh'
if ($Store) { $url += '?store=' + [uri]::EscapeDataString($Store) }
$result = Invoke-RestMethod -Uri $url -Method Post -Headers @{ Authorization = 'Bearer ' + $key } -TimeoutSec 300
$result | ConvertTo-Json -Depth 8
