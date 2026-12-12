$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
$envFile = Join-Path $repoRoot ".env"
$backupDir = Join-Path $repoRoot "backups"

if (!(Test-Path $backupDir)) {
  New-Item -ItemType Directory -Path $backupDir | Out-Null
}

$databaseUrl = $env:DATABASE_URL
if (-not $databaseUrl -and (Test-Path $envFile)) {
  $line = Get-Content $envFile | Where-Object { $_ -match '^\s*DATABASE_URL\s*=' } | Select-Object -First 1
  if ($line) {
    $databaseUrl = ($line -replace '^\s*DATABASE_URL\s*=\s*', '').Trim().Trim('"').Trim("'")
  }
}

if (-not $databaseUrl) {
  throw "DATABASE_URL not found in environment or .env"
}

$timestamp = Get-Date -Format "yyyyMMdd_HHmmss"
$outFile = Join-Path $backupDir "hinthar_core_$timestamp.sql"

$pgDumpCmd = Get-Command pg_dump -ErrorAction SilentlyContinue
$pgDumpPath = if ($pgDumpCmd) {
  $pgDumpCmd.Source
} else {
  Get-ChildItem "C:\Program Files\PostgreSQL\*\bin\pg_dump.exe" -ErrorAction SilentlyContinue |
    Sort-Object FullName -Descending |
    Select-Object -First 1 -ExpandProperty FullName
}

$pgUrl = ($databaseUrl -replace '\?schema=[^&]*&?', '?' -replace '&schema=[^&]*', '' -replace '\?$', '')

if ($pgDumpPath) {
  & $pgDumpPath --dbname="$pgUrl" --no-owner --no-privileges --file="$outFile"
  if ($LASTEXITCODE -ne 0) {
    throw "pg_dump exited with code $LASTEXITCODE"
  }
} else {
  $uri = [Uri]$databaseUrl
  $dbName = $uri.AbsolutePath.TrimStart("/")
  $userInfo = $uri.UserInfo.Split(":")
  $pgUser = if ($userInfo.Length -ge 1 -and $userInfo[0]) { $userInfo[0] } else { "postgres" }
  $container = (docker ps --format "{{.Names}}" | Where-Object { $_ -match "postgres|hinthar" } | Select-Object -First 1)
  if (-not $container) {
    throw "Neither pg_dump nor a running PostgreSQL Docker container was found."
  }
  docker exec $container pg_dump -U $pgUser -d $dbName --no-owner --no-privileges | Out-File -FilePath $outFile -Encoding utf8
  if ($LASTEXITCODE -ne 0) {
    throw "docker exec pg_dump exited with code $LASTEXITCODE"
  }
}

$cutoff = (Get-Date).AddDays(-30)
Get-ChildItem -Path $backupDir -Filter "hinthar_core_*.sql" |
  Where-Object { $_.LastWriteTime -lt $cutoff } |
  Remove-Item -Force

Write-Host "Backup saved to $outFile"
