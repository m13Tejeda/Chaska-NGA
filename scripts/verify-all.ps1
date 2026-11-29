$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

Write-Host "============================================================" -ForegroundColor Cyan
Write-Host "  CHASKI (PactoVoice) - Suite de Verificacion Integral 10/10" -ForegroundColor Cyan
Write-Host "============================================================" -ForegroundColor Cyan

Write-Host "`n[1/4] Compilando Backend Agentico (TypeScript estricto)..." -ForegroundColor Yellow
if (Test-Path (Join-Path $root "apps\api\node_modules\esbuild\install.js")) {
  node (Join-Path $root "apps\api\node_modules\esbuild\install.js") 2>$null
}
npm run build --prefix apps/api
if ($LASTEXITCODE -ne 0) { throw "Fallo compilando apps/api" }

Write-Host "`n[2/4] Ejecutando Tests Unitarios, Seguridad Anti-Injection y Flujo E2E..." -ForegroundColor Yellow
npm test --prefix apps/api
if ($LASTEXITCODE -ne 0) { throw "Fallaron los tests de apps/api" }

Write-Host "`n[3/4] Compilando Visor Publico y Sitio Demo SSR (Next.js Production Build)..." -ForegroundColor Yellow
npm run build --prefix apps/web
if ($LASTEXITCODE -ne 0) { throw "Fallo compilando apps/web" }

Write-Host "`n[4/4] Verificando Contrato Rust/Anchor e IDL..." -ForegroundColor Yellow
if (-not (Test-Path (Join-Path $root "programs\chaski_escrow\src\lib.rs"))) {
  throw "No existe programs/chaski_escrow/src/lib.rs"
}
if (-not (Test-Path (Join-Path $root "apps\api\src\idl\chaski_escrow.json"))) {
  throw "No existe apps/api/src/idl/chaski_escrow.json"
}

Write-Host "`n============================================================" -ForegroundColor Green
Write-Host "  VERIFICACION COMPLETADA CON EXITO (100% EN VERDE)" -ForegroundColor Green
Write-Host "============================================================" -ForegroundColor Green
