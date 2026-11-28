$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$tools = Join-Path $env:LOCALAPPDATA 'chaski-tools'
$bin = Join-Path $tools 'bin'
New-Item -ItemType Directory -Force -Path $bin | Out-Null

# Rust 1.86.0 (compatible with Solana/Agave 2.2.x)
if (-not (Get-Command cargo -ErrorAction SilentlyContinue)) {
  Write-Output 'Installing rustup + Rust 1.86.0...'
  $rustup = Join-Path $env:TEMP 'rustup-init.exe'
  Invoke-WebRequest -Uri 'https://static.rust-lang.org/rustup/dist/x86_64-pc-windows-msvc/rustup-init.exe' -OutFile $rustup
  & $rustup -y --profile minimal --default-toolchain 1.86.0 --component rustfmt
}

# Solana / Agave CLI 2.2.14 (last release with Windows binaries, matches Anchor 0.32.1 / solana crates ^2)
if (-not (Test-Path (Join-Path $bin 'solana.exe'))) {
  Write-Output 'Installing Solana CLI 2.2.14 (Windows)...'
  $archive = Join-Path $env:TEMP 'solana-release-x86_64-pc-windows-msvc.tar.bz2'
  Invoke-WebRequest -Uri 'https://github.com/anza-xyz/agave/releases/download/v2.2.14/solana-release-x86_64-pc-windows-msvc.tar.bz2' -OutFile $archive
  $extract = Join-Path $env:TEMP 'solana-extract-2214'
  New-Item -ItemType Directory -Force -Path $extract | Out-Null
  tar -xjf $archive -C $extract
  $releaseBin = Join-Path $extract 'solana-release\bin'
  if (-not (Test-Path $releaseBin)) {
    $releaseBin = (Get-ChildItem -Path $extract -Recurse -Directory -Filter 'bin' | Select-Object -First 1).FullName
  }
  Copy-Item -Path (Join-Path $releaseBin '*') -Destination $bin -Force
}

# Anchor CLI 0.32.1 prebuilt Windows binary (official Coral line, matches @coral-xyz/anchor 0.32.1)
if (-not (Test-Path (Join-Path $bin 'anchor.exe'))) {
  Write-Output 'Installing Anchor CLI 0.32.1 (Windows)...'
  $anchorExe = Join-Path $env:TEMP 'anchor-0.32.1.exe'
  Invoke-WebRequest -Uri 'https://github.com/otter-sec/anchor/releases/download/v0.32.1/anchor-0.32.1-x86_64-pc-windows-msvc.exe' -OutFile $anchorExe
  Copy-Item -Path $anchorExe -Destination (Join-Path $bin 'anchor.exe') -Force
}

# SBF platform tools v1.47 (rustc + LLVM used by cargo-build-sbf)
$sdk = Join-Path $bin 'platform-tools-sdk\sbf'
if (-not (Test-Path (Join-Path $sdk 'rust\bin\rustc.exe'))) {
  Write-Output 'Installing SBF platform tools v1.47 (~537 MB, resumable)...'
  $archive = Join-Path $env:TEMP 'platform-tools-windows-x86_64-v1.47.tar.bz2'
  $url = 'https://github.com/anza-xyz/platform-tools/releases/download/v1.47/platform-tools-windows-x86_64.tar.bz2'
  $curlArgs = @('-L', '--retry', '10', '--retry-delay', '5', '--max-time', '7200')
  if (Test-Path $archive) { $curlArgs += @('-C', '-') }
  $curlArgs += @('-o', $archive, $url)
  & curl.exe @curlArgs
  if ($LASTEXITCODE -ne 0) { throw "SDK download failed: $LASTEXITCODE" }
  New-Item -ItemType Directory -Force -Path $sdk | Out-Null
  tar -xjf $archive -C $sdk --strip-components 1
}

# cargo-build-sbf resuelve rust/llvm desde ~/.cache/solana/v1.47/platform-tools
# y exige que dependencies/platform-tools apunte exactamente a esa ruta.
# Dos junctions evitan duplicar ~1.5 GB y no requieren privilegios de admin.
$cacheLink = Join-Path $env:USERPROFILE '.cache\solana\v1.47\platform-tools'
if ((Test-Path $sdk) -and -not (Test-Path $cacheLink)) {
  New-Item -ItemType Directory -Force -Path (Split-Path $cacheLink) | Out-Null
  New-Item -ItemType Junction -Path $cacheLink -Target $sdk | Out-Null
}

$depLink = Join-Path $sdk 'dependencies\platform-tools'
if ((Test-Path $cacheLink) -and -not (Test-Path $depLink)) {
  New-Item -ItemType Directory -Force -Path (Split-Path $depLink) | Out-Null
  New-Item -ItemType Junction -Path $depLink -Target $cacheLink | Out-Null
}

# En Windows, cargo-build-sbf 2.2.14 comprueba `rustc`/`cargo` sin extensión
# aunque los ejecutables sean .exe. Hardlinks satisfacen esa comprobación.
$rustBin = Join-Path $sdk 'rust\bin'
foreach ($name in @('rustc', 'cargo')) {
  $source = Join-Path $rustBin "$name.exe"
  $alias = Join-Path $rustBin $name
  if ((Test-Path $source) -and -not (Test-Path $alias)) {
    New-Item -ItemType HardLink -Path $alias -Target $source | Out-Null
  }
}

# cargo-build-sbf invokes rustup with the `+solana` toolchain override.
$rustupExe = Join-Path $env:USERPROFILE '.cargo\bin\rustup.exe'
if (Test-Path (Join-Path $sdk 'rust\bin\rustc.exe')) {
  & $rustupExe toolchain link solana (Join-Path $sdk 'rust')
}

# Persist PATH for future shells and use it in this one.
$cargoBin = Join-Path $env:USERPROFILE '.cargo\bin'
$userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
if ($userPath -notlike "*$bin*") {
  $userPath = "$userPath;$bin"
  [Environment]::SetEnvironmentVariable('Path', $userPath, 'User')
}

# Los build scripts del host necesitan link.exe. Si no hay Build Tools completos,
# reutilizamos el ScopeCppSDK que viene con Visual Studio Community.
$scopeCandidates = @(
  (Join-Path ${env:ProgramFiles} 'Microsoft Visual Studio\2022\Community\SDK\ScopeCppSDK\vc15'),
  (Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\2022\BuildTools\SDK\ScopeCppSDK\vc15'),
  (Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\2019\Community\SDK\ScopeCppSDK\vc15')
)
$scope = $scopeCandidates | Where-Object { Test-Path (Join-Path $_ 'VC\bin\link.exe') } | Select-Object -First 1
if ($scope) {
  $vsBin = Join-Path $scope 'VC\bin'
  if ($userPath -notlike "*$vsBin*") {
    $userPath = "$userPath;$vsBin"
    [Environment]::SetEnvironmentVariable('Path', $userPath, 'User')
  }
  $env:PATH = "$vsBin;$cargoBin;$bin;$env:PATH"
  $vsLib = "$(Join-Path $scope 'VC\lib');$(Join-Path $scope 'SDK\lib')"
  $vsInclude = "$(Join-Path $scope 'VC\include');$(Join-Path $scope 'SDK\include')"
  [Environment]::SetEnvironmentVariable('LIB', $vsLib, 'User')
  [Environment]::SetEnvironmentVariable('INCLUDE', $vsInclude, 'User')
  $env:LIB = $vsLib
  $env:INCLUDE = $vsInclude
} else {
  $env:PATH = "$cargoBin;$bin;$env:PATH"
}

# cargo-build-sbf otherwise tries to download its own copy of platform-tools.
if (Test-Path (Join-Path $sdk 'rust\bin\rustc.exe')) {
  [Environment]::SetEnvironmentVariable('SBF_SDK_PATH', $sdk, 'User')
  $env:SBF_SDK_PATH = $sdk
}

Write-Output "TOOLCHAIN_BIN=$bin"
& (Join-Path $bin 'solana.exe') --version
& (Join-Path $bin 'anchor.exe') --version
& cargo --version
