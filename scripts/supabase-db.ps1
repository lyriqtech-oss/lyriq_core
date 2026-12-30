param([switch]$Apply)

$ErrorActionPreference = 'Stop'
$projectHost = 'aws-0-us-west-2.pooler.supabase.com'
$projectUser = 'postgres.qttllbedjynshqvbgozj'
$databaseName = 'postgres'
$connection = "host=$projectHost port=5432 user=$projectUser dbname=$databaseName sslmode=require"
$scriptRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$repoRoot = (Resolve-Path (Join-Path $scriptRoot '..')).Path

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
  throw 'Docker CLI is required. Open Docker Desktop and try again.'
}
docker info --format '{{.ServerVersion}}' | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Docker Desktop is not accessible in this PowerShell session.' }

$password = Read-Host 'Supabase database password' -AsSecureString
$passwordPtr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($password)
try {
  $env:PGPASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($passwordPtr)
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($passwordPtr)
  $password.Dispose()
}

function Invoke-DatabaseQuery([string]$sql) {
  docker run --rm --env PGPASSWORD postgres:16-alpine `
    psql -X -v ON_ERROR_STOP=1 -A -t `
    -d $connection -c $sql
  if ($LASTEXITCODE -ne 0) { throw 'Database connection or query failed.' }
}

try {
  Write-Host 'Checking Supabase connection...'
  $database = Invoke-DatabaseQuery 'SELECT current_database();'
  Write-Host "Connected to database: $database"

  $hasMigrations = Invoke-DatabaseQuery "SELECT to_regclass('core.schema_migrations') IS NOT NULL;"
  $coreTables = Invoke-DatabaseQuery "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'core';"
  if ($hasMigrations -eq 'f' -and [int]$coreTables -gt 0) {
    throw 'The core schema already has tables but no migration registry. Inspect it before applying migrations.'
  }
  if ($hasMigrations -eq 't') {
    Write-Host 'Applied Core migrations:'
    Invoke-DatabaseQuery 'SELECT version FROM core.schema_migrations ORDER BY version;' | ForEach-Object { Write-Host "  $_" }
  } else {
    Write-Host 'No Core migrations have been applied.'
  }

  if (-not $Apply) {
    Write-Host 'Read-only check complete. Run this script with -Apply to add the missing Core tables.'
    return
  }

  $migrations = Get-ChildItem -LiteralPath (Join-Path $repoRoot 'db\migrations') -Filter '*.sql' | Sort-Object Name
  foreach ($migration in $migrations) {
    $version = [IO.Path]::GetFileNameWithoutExtension($migration.Name)
    if ($hasMigrations -eq 't') {
      $exists = Invoke-DatabaseQuery "SELECT EXISTS (SELECT 1 FROM core.schema_migrations WHERE version = '$version');"
      if ($exists -eq 't') { Write-Host "Skipping $version (already applied)"; continue }
    }
    Write-Host "Applying $version..."
    Get-Content -LiteralPath $migration.FullName -Raw | docker run --rm -i --env PGPASSWORD postgres:16-alpine `
      psql -X -v ON_ERROR_STOP=1 -q `
      -d $connection
    if ($LASTEXITCODE -ne 0) { throw "Migration $version failed. Later migrations were not attempted." }
    $hasMigrations = 't'
  }
  Write-Host 'Final Core migration versions:'
  Invoke-DatabaseQuery 'SELECT version FROM core.schema_migrations ORDER BY version;' | ForEach-Object { Write-Host "  $_" }
} finally {
  Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
}
