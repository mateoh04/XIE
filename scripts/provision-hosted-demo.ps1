param(
    [Parameter(Mandatory)][ValidatePattern('^[a-z0-9]{20}$')][string]$ProjectRef,
    [Parameter(Mandatory)][string]$RootCertificate,
    [ValidatePattern('^aws-[0-9]+-[a-z0-9-]+\.pooler\.supabase\.com$')][string]$SessionPoolerHost
)

$ErrorActionPreference = 'Stop'
$certificate = (Resolve-Path -LiteralPath $RootCertificate).Path
$server = "db.$ProjectRef.supabase.co"
$databaseUser = 'postgres'
if ($SessionPoolerHost) {
    $server = $SessionPoolerHost
    $databaseUser = "postgres.$ProjectRef"
}
$psql = (Get-Command psql -CommandType Application).Source
Write-Host "Proyecto: https://supabase.com/dashboard/project/$ProjectRef"
Write-Host "Destino: $databaseUser@$server (postgres, puerto 5432, TLS verificado)"
Write-Host 'Comprueba el proyecto dedicado en el panel y que sus tres cuentas sean ficticias.'
if ((Read-Host "Escribe APROVISIONAR $ProjectRef para confirmar") -cne "APROVISIONAR $ProjectRef") {
    throw 'Confirmación incorrecta. No se abrió ninguna conexión.'
}

$previousMode = $env:PGSSLMODE
$previousCertificate = $env:PGSSLROOTCERT
$previousEncoding = $env:PGCLIENTENCODING
$previousHostAddress = $env:PGHOSTADDR
$previousService = $env:PGSERVICE
try {
    $env:PGSSLMODE = 'verify-full'
    $env:PGSSLROOTCERT = $certificate
    $env:PGCLIENTENCODING = 'UTF8'
    $env:PGHOSTADDR = $null
    $env:PGSERVICE = $null
    & $psql -X -W -h $server -p 5432 -U $databaseUser -d postgres -v ON_ERROR_STOP=1 -f (Join-Path $PSScriptRoot 'provision-hosted-demo.sql')
    if ($LASTEXITCODE -ne 0) { throw 'El aprovisionamiento falló. Revisa el diagnóstico de psql antes de reintentar.' }
} finally {
    $env:PGSSLMODE = $previousMode
    $env:PGSSLROOTCERT = $previousCertificate
    $env:PGCLIENTENCODING = $previousEncoding
    $env:PGHOSTADDR = $previousHostAddress
    $env:PGSERVICE = $previousService
}
