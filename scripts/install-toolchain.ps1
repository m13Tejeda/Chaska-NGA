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

# Persist PATH for future shells and use it in this one.
$userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
if ($userPath -notlike "*$bin*") {
  [Environment]::SetEnvironmentVariable('Path', "$userPath;$bin", 'User')
}
$env:PATH = "$bin;$env:PATH"

Write-Output "TOOLCHAIN_BIN=$bin"
& (Join-Path $bin 'solana.exe') --version
& (Join-Path $bin 'anchor.exe') --version
& cargo --version
