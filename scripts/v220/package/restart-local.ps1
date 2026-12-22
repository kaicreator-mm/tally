[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$Out,
  [Parameter(Mandatory = $true)][string]$Data,
  [int]$Port = 4173,
  [Parameter(Mandatory = $true)][string]$Pin,
  [int]$StopTimeoutSeconds = 25,
  [int]$StartTimeoutSeconds = 30
)

$ErrorActionPreference = 'Stop'

function Fail([string]$Message, [int]$Code = 2) {
  Write-Output $Message
  exit $Code
}

function Resolve-FullPath([string]$Value) {
  if ([string]::IsNullOrWhiteSpace($Value)) { throw 'EMPTY_PATH' }
  $full = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Value)
  $full = [System.IO.Path]::GetFullPath($full)
  if ($full.Length -gt 3) { $full = $full.TrimEnd([char[]]"\/") }
  return $full
}

try {
  if ($Port -lt 1024 -or $Port -gt 65535) { Fail "RESTART refused port-range=$Port" 2 }
  if ($Pin -cnotmatch '^[a-f0-9]{64}$') { Fail 'RESTART refused pin-format' 2 }
  if ($StopTimeoutSeconds -lt 1 -or $StopTimeoutSeconds -gt 120) { Fail "RESTART refused stop-timeout=$StopTimeoutSeconds" 2 }
  if ($StartTimeoutSeconds -lt 1 -or $StartTimeoutSeconds -gt 300) { Fail "RESTART refused start-timeout=$StartTimeoutSeconds" 2 }
  if ([string]::IsNullOrWhiteSpace($PSScriptRoot)) { Fail 'RESTART refused script-root-missing' 2 }

  $OutFull = Resolve-FullPath $Out
  $DataFull = Resolve-FullPath $Data
  $stopScript = Resolve-FullPath (Join-Path -Path $PSScriptRoot -ChildPath 'stop-local.ps1')
  $startScript = Resolve-FullPath (Join-Path -Path $PSScriptRoot -ChildPath 'start-local.ps1')
  if (-not (Test-Path -LiteralPath $stopScript -PathType Leaf)) {
    Fail "RESTART refused stop script missing: $stopScript" 2
  }
  if (-not (Test-Path -LiteralPath $startScript -PathType Leaf)) {
    Fail "RESTART refused start script missing: $startScript" 2
  }

  $StateFile = Join-Path -Path ($DataFull + '.local-host') -ChildPath 'state.json'
  if (Test-Path -LiteralPath $StateFile -PathType Leaf) {
    Write-Output "RESTART stopping existing instance..."
    $global:LASTEXITCODE = 0
    try {
      & $stopScript -Out $OutFull -Data $DataFull -Port $Port -Pin $Pin -TimeoutSeconds $StopTimeoutSeconds
    } catch {
      Fail ("RESTART aborted: stop error: {0}" -f $_.Exception.Message) 2
    }
    $stopCode = $LASTEXITCODE
    if ($null -eq $stopCode) { if ($?) { $stopCode = 0 } else { $stopCode = 1 } }
    if ($stopCode -ne 0) {
      Write-Output ("RESTART aborted: stop failed with exit code {0}" -f $stopCode)
      exit $stopCode
    }
    if (Test-Path -LiteralPath $StateFile -PathType Leaf) {
      Write-Output ("RESTART aborted: metadata still present after stop: {0}" -f $StateFile)
      exit 1
    }
  } else {
    Write-Output "RESTART no running instance metadata; starting open mode"
  }

  Write-Output "RESTART starting open mode..."
  $global:LASTEXITCODE = 0
  try {
    & $startScript -Out $OutFull -Data $DataFull -Port $Port -Pin $Pin -TimeoutSeconds $StartTimeoutSeconds
  } catch {
    Fail ("RESTART failed: start error: {0}" -f $_.Exception.Message) 2
  }
  $startCode = $LASTEXITCODE
  if ($null -eq $startCode) { if ($?) { $startCode = 0 } else { $startCode = 1 } }
  exit $startCode
} catch {
  Write-Output ("RESTART error: {0}" -f $_.Exception.Message)
  exit 2
}
