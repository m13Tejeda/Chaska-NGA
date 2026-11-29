# Los comandos nativos escriben errores esperados en stderr (p. ej. "RPC caído"
# mientras arranca el validator); no queremos que PowerShell los convierta en
# excepciones terminantes.
$ErrorActionPreference = 'Continue'

$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

# Herramientas instaladas por scripts/install-toolchain.ps1.
$bin = Join-Path $env:LOCALAPPDATA 'chaski-tools\bin'
$cargoBin = Join-Path $env:USERPROFILE '.cargo\bin'
# Anchor 0.32 lanza el script de tests con `bash -c` incluso en Windows.
$gitBinCandidates = @(
  (Join-Path ${env:ProgramFiles} 'Git\bin'),
  (Join-Path ${env:LOCALAPPDATA} 'Programs\Git\bin')
)
$gitUsrBinCandidates = @(
  (Join-Path ${env:ProgramFiles} 'Git\usr\bin'),
  (Join-Path ${env:LOCALAPPDATA} 'Programs\Git\usr\bin')
)
$gitBin = $gitBinCandidates | Where-Object { Test-Path (Join-Path $_ 'bash.exe') } | Select-Object -First 1
$gitUsrBin = $gitUsrBinCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
$scope = Join-Path ${env:ProgramFiles} 'Microsoft Visual Studio\2022\Community\SDK\ScopeCppSDK\vc15'
$toolPath = "$cargoBin;$bin"
if (Test-Path $gitBin) { $toolPath = "$gitBin;$toolPath" }
if (Test-Path $gitUsrBin) { $toolPath = "$gitUsrBin;$toolPath" }
if (Test-Path (Join-Path $scope 'VC\bin\link.exe')) {
  $toolPath = "$scope\VC\bin;$toolPath"
  $env:LIB = "$scope\VC\lib;$scope\SDK\lib"
  $env:INCLUDE = "$scope\VC\include;$scope\SDK\include"
}
$env:PATH = "$toolPath;$env:PATH"

# El program ID lo fija `anchor build` a partir de target/deploy/*-keypair.json.
# Leerlo de Anchor.toml evita que el validator cargue el .so con un ID obsoleto.
$anchorToml = Get-Content -Path (Join-Path $root 'Anchor.toml') -Raw
$programId = [regex]::Match($anchorToml, '(?m)^\s*chaski_escrow\s*=\s*"([^"]+)"').Groups[1].Value
if (-not $programId) {
  throw 'No se pudo leer chaski_escrow de Anchor.toml; ejecuta npm run build.'
}
$so = Join-Path $root 'target\deploy\chaski_escrow.so'
if (-not (Test-Path $so)) {
  Write-Host '[test] Compilando el programa (target/deploy/chaski_escrow.so no existe)...'
  anchor build
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

# En Windows el validator por defecto crea un symlink y falla con ERROR_PRIVILEGE_NOT_HELD.
# --log evita el symlink; el programa se precarga como bpf-program para no depender de anchor deploy.
$rpcUrl = 'http://127.0.0.1:8899'
$existing = & solana cluster-version --url $rpcUrl 2>$null
if ($LASTEXITCODE -eq 0) {
  throw "Ya hay un validator respondiendo en $rpcUrl; deténlo antes de ejecutar los tests."
}

$ledger = Join-Path $root '.anchor\test-ledger'
New-Item -ItemType Directory -Force -Path $ledger | Out-Null
# Los archivos redirigidos deben vivir fuera del ledger: --reset borra su contenido
# y Windows no permite borrar archivos abiertos por el propio proceso.
$stdout = Join-Path $root '.anchor\validator-stdout.log'
$stderr = Join-Path $root '.anchor\validator-stderr.log'
$proc = Start-Process -FilePath (Join-Path $bin 'solana-test-validator.exe') `
  -ArgumentList @('--ledger', $ledger, '--reset', '--log', '--bpf-program', $programId, $so) `
  -RedirectStandardOutput $stdout -RedirectStandardError $stderr `
  -PassThru -WindowStyle Hidden

$exitCode = 1
try {
  $ready = $false
  for ($i = 0; $i -lt 120; $i++) {
    Start-Sleep -Milliseconds 500
    $version = & solana cluster-version --url $rpcUrl 2>$null
    if ($LASTEXITCODE -eq 0) {
      Write-Host "[test] Validator local listo: $version"
      $ready = $true
      break
    }
    if ($proc.HasExited) { break }
  }

  if (-not $ready) {
    Write-Error "El validator no arrancó. Revisa $stderr"
    Get-Content $stderr -Tail 40 -ErrorAction SilentlyContinue
    exit 1
  }

  # AnchorProvider.env() lee ~/.config/solana/id.json. Si no existe lo creamos
  # y pedimos SOL al faucet local (con reintentos por el límite de ritmo).
  $wallet = Join-Path $env:USERPROFILE '.config\solana\id.json'
  if (-not (Test-Path $wallet)) {
    New-Item -ItemType Directory -Force -Path (Split-Path $wallet) | Out-Null
    & (Join-Path $bin 'solana-keygen.exe') new --no-bip39-passphrase --force -o $wallet | Out-Null
  }
  $pubkey = & (Join-Path $bin 'solana-keygen.exe') pubkey $wallet
  for ($i = 0; $i -lt 15; $i++) {
    $balance = & (Join-Path $bin 'solana.exe') balance --url $rpcUrl $pubkey 2>$null
    if ($LASTEXITCODE -eq 0 -and $balance -match '[1-9]') { break }
    & (Join-Path $bin 'solana.exe') airdrop 1 $pubkey --url $rpcUrl 2>$null | Out-Null
    Start-Sleep -Milliseconds 1000
  }

  anchor test --provider.cluster localnet --skip-local-validator --skip-deploy --skip-build
  $exitCode = $LASTEXITCODE
} finally {
  if (-not $proc.HasExited) { Stop-Process -Id $proc.Id -Force }
}

exit $exitCode
