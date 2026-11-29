$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

# Si no existe .env configurado con claves de nube, levanta el modo demo local completo
# para que tanto tu como el jurado puedan probar todo el flujo en 1 comando sin friccion.
$hasSupabase = $false
if (Test-Path (Join-Path $root ".env")) {
  $rawEnv = Get-Content (Join-Path $root ".env") -Raw
  if ($rawEnv -match '(?m)^SUPABASE_URL=https://') { $hasSupabase = $true }
}

if (-not $hasSupabase) {
  Write-Host "[demo] Sin SUPABASE_URL en .env -> Activando CHASKI_DEMO_MODE=local (Sandbox completo para pruebas locales)" -ForegroundColor Yellow
  $env:CHASKI_DEMO_MODE = "local"
} else {
  Write-Host "[demo] .env detectado -> Operando contra servicios en vivo y Solana Devnet" -ForegroundColor Green
}

Write-Host "[demo] Iniciando API (:3001) y Visor Web + Demo Target SSR (:3000)..." -ForegroundColor Cyan

$apiProc = Start-Process -FilePath "npm.cmd" -ArgumentList @("run", "dev", "--prefix", "apps/api") -WorkingDirectory $root -PassThru
$webProc = Start-Process -FilePath "npm.cmd" -ArgumentList @("run", "dev", "--prefix", "apps/web") -WorkingDirectory $root -PassThru

try {
  for ($i = 0; $i -lt 40; $i++) {
    Start-Sleep -Milliseconds 600
    try {
      $h = Invoke-RestMethod -Uri "http://localhost:3001/health" -TimeoutSec 2
      if ($h.ok) { break }
    } catch {}
  }

  if ($env:CHASKI_DEMO_MODE -eq "local") {
    $seedBody = @{
      pactId = "demo-pacto"
      title = "Diseno Web Estudio Norte (Demo Interactiva)"
      creator = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU"
      worker = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM"
      mint = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU"
      amount = 120000000
      amountUsdc = 120
      deadline = [int][double]::Parse((Get-Date -UFormat %s)) + 172800
      criteria = @{
        checklist = @(
          "Seccion de precios visible con planes y montos",
          "Boton directo de contacto por WhatsApp disponible"
        )
      }
      targetUrl = "http://localhost:3000/demo-target"
    } | ConvertTo-Json -Depth 5

    $prep = Invoke-RestMethod -Uri "http://localhost:3001/pacts/prepare" -Method Post -ContentType "application/json" -Body $seedBody
    $subBody = @{ pactId = "demo-pacto"; signedTransaction = $prep.transaction } | ConvertTo-Json
    Invoke-RestMethod -Uri "http://localhost:3001/pacts/submit" -Method Post -ContentType "application/json" -Body $subBody | Out-Null
    Write-Host "[demo] Pacto semilla 'demo-pacto' creado y listo en http://localhost:3000/pact/demo-pacto" -ForegroundColor Green
  }

  Write-Host "`n============================================================" -ForegroundColor Cyan
  Write-Host "  ENTORNO INTERACTIVO LISTO:" -ForegroundColor Cyan
  Write-Host "  - Portal Publico:   http://localhost:3000" -ForegroundColor White
  Write-Host "  - Recibo Demo:      http://localhost:3000/pact/demo-pacto" -ForegroundColor White
  Write-Host "  - Web Editable SSR: http://localhost:3000/demo-target" -ForegroundColor White
  Write-Host "  - Health API:       http://localhost:3001/health" -ForegroundColor White
  Write-Host "  Presiona Ctrl+C para detener ambos servidores." -ForegroundColor Yellow
  Write-Host "============================================================`n" -ForegroundColor Cyan

  Wait-Process -Id $apiProc.Id, $webProc.Id
} finally {
  if ($apiProc -and -not $apiProc.HasExited) { Stop-Process -Id $apiProc.Id -Force -ErrorAction SilentlyContinue }
  if ($webProc -and -not $webProc.HasExited) { Stop-Process -Id $webProc.Id -Force -ErrorAction SilentlyContinue }
}
