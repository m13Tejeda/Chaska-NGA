$ErrorActionPreference = 'Stop'

$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:LOCALAPPDATA\chaski-tools\bin;$env:PATH"
$env:SBF_SDK_PATH = "$env:LOCALAPPDATA\chaski-tools\bin\platform-tools-sdk\sbf"

$rpc = 'https://api.devnet.solana.com'
$wallet = Join-Path $env:USERPROFILE '.config\solana\id.json'
$verifier = 'keypairs/verifier.json'
$programId = 'Hx3sLTQ2mA8zxUjKCVR7nk11ExaKHrVFybpU697wZC4a'

function Get-BalanceLamports([string] $keypairPath) {
  $pubkey = & solana-keygen pubkey $keypairPath
  $raw = & solana balance $pubkey --lamports --url $rpc 2>$null
  if ($LASTEXITCODE -ne 0) { return 0 }
  return [long]($raw -replace '[^\d]', '')
}

# Rent-exempt for the program account (.so bytes + header) plus fees and the
# 0.1 SOL transfer that funds the verifier.
$soBytes = (Get-Item 'target\deploy\chaski_escrow.so').Length
$rentRaw = & solana rent ($soBytes + 64) --lamports --url $rpc
if ($LASTEXITCODE -ne 0) { throw 'Could not compute program rent' }
$required = [long](($rentRaw -join ' ') -replace '[^\d]', '') + 120000000

if (-not (Test-Path $wallet)) {
  New-Item -ItemType Directory -Force -Path (Split-Path $wallet) | Out-Null
  & solana-keygen new --no-bip39-passphrase --force -o $wallet | Out-Null
}
if (-not (Test-Path $verifier)) {
  New-Item -ItemType Directory -Force -Path (Split-Path $verifier) | Out-Null
  & solana-keygen new --no-bip39-passphrase --force -o $verifier | Out-Null
}

$balance = Get-BalanceLamports $wallet
Write-Host "[deploy] authority: $balance lamports, required: $required"

if ($balance -lt $required) {
  Write-Host "[deploy] Trying PoW faucets for $($required - $balance) lamports..."
  & devnet-pow mine -d 3 --reward 0.02 --no-infer -t ($required - $balance) -k $wallet -u dev
  $balance = Get-BalanceLamports $wallet
}

if ($balance -lt $required) {
  throw "Insufficient funds: $balance/$required lamports. Request SOL at https://faucet.solana.com/?walletAddress=$(& solana-keygen pubkey $wallet)&amount=1&cluster=devnet"
}

Write-Host '[deploy] Deploying chaski_escrow on Devnet...'
& anchor deploy --provider.cluster devnet
if ($LASTEXITCODE -ne 0) { throw 'anchor deploy failed' }

Write-Host '[deploy] Verifying program...'
& solana program show $programId --url $rpc
if ($LASTEXITCODE -ne 0) { throw 'Program verification failed' }

# The PoW faucet needs lamports to pay fees, so fund the verifier by transfer
# from the authority instead of mining with it.
$verifierBalance = Get-BalanceLamports $verifier
if ($verifierBalance -lt 100000000) {
  Write-Host '[deploy] Funding verifier with 0.1 SOL...'
  & solana transfer (& solana-keygen pubkey $verifier) 0.1 --url $rpc --allow-unfunded-recipient --keypair $wallet
  if ($LASTEXITCODE -ne 0) { throw 'Could not fund the verifier' }
}

Write-Host "[deploy] Explorer: https://explorer.solana.com/address/$programId`?cluster=devnet"
Write-Host "[deploy] Verifier: $(& solana-keygen pubkey $verifier)"
