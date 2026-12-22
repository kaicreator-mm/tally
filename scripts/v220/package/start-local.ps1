[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$Out,
  [Parameter(Mandatory = $true)][string]$Data,
  [int]$Port = 4173,
  [Parameter(Mandatory = $true)][string]$Pin,
  [switch]$Init,
  [int]$TimeoutSeconds = 30,
  [string]$NodePath = 'node'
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

function Test-PathSame([string]$Left, [string]$Right) {
  try { return ((Resolve-FullPath $Left) -ieq (Resolve-FullPath $Right)) } catch { return $false }
}

function Resolve-Node([string]$Name) {
  $command = Get-Command -Name $Name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($null -eq $command) { Fail "REFUSED_NODE_NOT_FOUND: $Name" 2 }
  $versionText = (& $command.Source --version 2>&1 | Out-String).Trim()
  if ($LASTEXITCODE -ne 0 -or $versionText -notmatch '^v24\.') {
    Fail "REFUSED_NODE_24_REQUIRED: $versionText" 2
  }
  return $command.Source
}

function ConvertTo-ArgumentString([string[]]$Items) {
  $parts = foreach ($item in $Items) {
    if ($item -eq '') { '""' }
    elseif ($item -match '[\s"]') { '"' + ($item -replace '"', '\"') + '"' }
    else { $item }
  }
  return ($parts -join ' ')
}

function Test-PortFree([int]$PortNumber) {
  $listener = $null
  try {
    $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $PortNumber)
    $listener.Start()
    return $true
  } catch {
    return $false
  } finally {
    if ($null -ne $listener) { try { $listener.Stop() } catch {} }
  }
}

function Write-StopRequest([string]$ControlFile, [string]$InstanceId, [int]$SupervisorPid, [int]$TimeoutMs) {
  $request = [ordered]@{
    action = 'stop'
    instanceId = $InstanceId
    supervisorPid = $SupervisorPid
    requestedAt = (Get-Date).ToUniversalTime().ToString('o')
    timeoutMs = $TimeoutMs
  }
  $json = $request | ConvertTo-Json -Compress
  $temporary = $ControlFile + '.tmp-' + $PID
  [System.IO.File]::WriteAllText($temporary, $json, (New-Object System.Text.UTF8Encoding($false)))
  Move-Item -LiteralPath $temporary -Destination $ControlFile -Force
}

function Stop-LaunchedSupervisor([int]$SupervisorPid, [string]$StateDirPath, [string]$InstanceId, [int]$WaitSeconds) {
  $controlFile = Join-Path -Path $StateDirPath -ChildPath 'stop.request.json'
  if (Test-Path -LiteralPath $StateDirPath -PathType Container) {
    $graceMs = [Math]::Min(120000, [Math]::Max(1000, ($WaitSeconds - 4) * 1000))
    try {
      Write-StopRequest -ControlFile $controlFile -InstanceId $InstanceId -SupervisorPid $SupervisorPid -TimeoutMs $graceMs
    } catch {}
  }
  $process = Get-Process -Id $SupervisorPid -ErrorAction SilentlyContinue
  if ($null -ne $process) {
    $exited = $false
    try { $exited = $process.WaitForExit($WaitSeconds * 1000) } catch { $exited = $false }
    if (-not $exited) {
      try { Stop-Process -Id $SupervisorPid -Force -ErrorAction Stop } catch {}
      try { [void]$process.WaitForExit(2000) } catch {}
    }
  }
}

function Complete-FailedStart($State, $Process) {
  $message = if ($State.error) { [string]$State.error } else { 'UNKNOWN_STARTUP_FAILURE' }
  try { [void]$Process.WaitForExit(3000) } catch {}
  $supervisorAlive = $null -ne (Get-Process -Id ([int]$State.supervisorPid) -ErrorAction SilentlyContinue)
  $childAlive = $false
  if ($State.childPid) {
    $childAlive = $null -ne (Get-Process -Id ([int]$State.childPid) -ErrorAction SilentlyContinue)
  }
  if (-not $supervisorAlive -and -not $childAlive) {
    Remove-Item -LiteralPath $StateFile -Force -ErrorAction SilentlyContinue
    $controlFile = Join-Path -Path $StateDir -ChildPath 'stop.request.json'
    if (Test-Path -LiteralPath $controlFile) {
      Remove-Item -LiteralPath $controlFile -Force -ErrorAction SilentlyContinue
    }
  }
  Write-Output ("START failed error={0} log={1}" -f $message, [string]$State.logFile)
  exit 1
}

try {
  if ($Port -lt 1024 -or $Port -gt 65535) { Fail "REFUSED_PORT_RANGE: $Port" 2 }
  if ($Pin -cnotmatch '^[a-f0-9]{64}$') { Fail 'REFUSED_PIN_FORMAT: expected 64 lowercase hex characters' 2 }
  if ($TimeoutSeconds -lt 1 -or $TimeoutSeconds -gt 300) { Fail "REFUSED_TIMEOUT: $TimeoutSeconds" 2 }
  if ([string]::IsNullOrWhiteSpace($PSScriptRoot)) { Fail 'REFUSED_SCRIPT_ROOT_MISSING' 2 }

  $OutFull = Resolve-FullPath $Out
  $DataFull = Resolve-FullPath $Data
  $LocalHost = Resolve-FullPath (Join-Path -Path $PSScriptRoot -ChildPath 'local-host.mjs')
  if (-not (Test-Path -LiteralPath $LocalHost -PathType Leaf)) {
    Fail "REFUSED_LOCAL_HOST_MISSING: $LocalHost" 2
  }
  if (-not (Test-Path -LiteralPath $OutFull -PathType Container)) {
    Fail "REFUSED_OUT_MISSING: $OutFull" 2
  }
  $StartMjs = [System.IO.Path]::Combine($OutFull, 'scripts', 'v220', 'package', 'start.mjs')
  if (-not (Test-Path -LiteralPath $StartMjs -PathType Leaf)) {
    Fail "REFUSED_START_MISSING: $StartMjs" 2
  }

  $StateDir = $DataFull + '.local-host'
  $StateFile = Join-Path -Path $StateDir -ChildPath 'state.json'
  if (Test-Path -LiteralPath $StateFile) {
    Fail "REFUSED_INSTANCE_STATE_EXISTS: $StateFile (inspect with status-local.ps1 before removing anything)" 2
  }

  $Continuity = $DataFull + '.continuity'
  if ($Init) {
    if ((Test-Path -LiteralPath $DataFull) -or (Test-Path -LiteralPath $Continuity)) {
      Fail "REFUSED_INIT_REQUIRES_BRAND_NEW_DATA: $DataFull and $Continuity must both be new paths" 2
    }
    $parent = Split-Path -Path $DataFull -Parent
    if (-not (Test-Path -LiteralPath $parent -PathType Container)) {
      Fail "REFUSED_DATA_PARENT_MISSING: $parent" 2
    }
    $mode = 'init'
  } else {
    if (-not (Test-Path -LiteralPath $DataFull -PathType Container)) {
      Fail "REFUSED_DATA_MISSING: $DataFull (use -Init only for a brand-new data path)" 2
    }
    $mode = 'open'
  }

  if (-not (Test-PortFree $Port)) {
    Fail "REFUSED_PORT_OCCUPIED: 127.0.0.1:$Port is already in use; no other process was touched" 2
  }

  $node = Resolve-Node $NodePath
  $InstanceId = [System.Guid]::NewGuid().ToString('N')
  $arguments = @(
    $LocalHost,
    '--start', $StartMjs,
    '--out', $OutFull,
    '--data', $DataFull,
    '--port', [string]$Port,
    '--pin', $Pin,
    '--mode', $mode,
    '--state-dir', $StateDir,
    '--instance', $InstanceId
  )
  $argumentString = ConvertTo-ArgumentString $arguments
  $process = Start-Process -FilePath $node -ArgumentList $argumentString -WorkingDirectory $OutFull -WindowStyle Hidden -PassThru
  if ($null -eq $process) { Fail 'START failed: could not launch supervisor' 1 }

  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while ($true) {
    $state = $null
    if (Test-Path -LiteralPath $StateFile -PathType Leaf) {
      try {
        $raw = [string][System.IO.File]::ReadAllText($StateFile)
        if ($raw.Length -gt 0) { $state = $raw | ConvertFrom-Json }
      } catch { $state = $null }
    }
    if ($null -ne $state) {
      if ([string]$state.instanceId -ne $InstanceId) {
        Fail "REFUSED_STATE_BELONGS_TO_OTHER_INSTANCE: $StateFile" 2
      }
      if ([string]$state.state -eq 'failed') {
        Complete-FailedStart $state $process
      }
      if ([string]$state.state -eq 'ready') {
        $problem = $null
        if ((-not (Test-PathSame ([string]$state.out) $OutFull)) -and (-not (Test-PathSame ([string]$state.outInput) $OutFull))) { $problem = 'out mismatch' }
        elseif ((-not (Test-PathSame ([string]$state.data) $DataFull)) -and (-not (Test-PathSame ([string]$state.dataInput) $DataFull))) { $problem = 'data mismatch' }
        elseif ([string]$state.port -ne [string]$Port) { $problem = 'port mismatch' }
        elseif (([string]$state.pin) -cne $Pin) { $problem = 'pin mismatch' }
        elseif ([string]$state.mode -ne $mode) { $problem = 'mode mismatch' }
        elseif ((-not (Test-PathSame ([string]$state.stateDir) $StateDir)) -and (-not (Test-PathSame ([string]$state.stateDirInput) $StateDir))) { $problem = 'state dir mismatch' }
        elseif ([int]$state.supervisorPid -ne $process.Id) { $problem = 'supervisor pid mismatch' }
        elseif ([int]$state.childPid -le 0) { $problem = 'child pid missing' }
        elseif ($null -eq (Get-Process -Id ([int]$state.childPid) -ErrorAction SilentlyContinue)) { $problem = 'child process not running' }
        elseif ([string]$state.origin -ne ("http://127.0.0.1:{0}" -f $Port)) { $problem = 'origin mismatch' }
        if ($problem) {
          Stop-LaunchedSupervisor -SupervisorPid $process.Id -StateDirPath $StateDir -InstanceId $InstanceId -WaitSeconds 10
          Fail "REFUSED_METADATA_MISMATCH: $problem state=$StateFile" 2
        }
        Write-Output ("STARTED origin={0} generation={1} mode={2} supervisorPid={3} childPid={4} state={5} log={6}" -f `
          [string]$state.origin, [string]$state.generation, $mode, $process.Id, [string]$state.childPid, $StateFile, [string]$state.logFile)
        exit 0
      }
    }

    $exited = $false
    try { $exited = $process.HasExited } catch { $exited = $true }
    if ($exited) {
      Start-Sleep -Milliseconds 150
      if (Test-Path -LiteralPath $StateFile -PathType Leaf) {
        $final = $null
        try { $final = ([string][System.IO.File]::ReadAllText($StateFile)) | ConvertFrom-Json } catch { $final = $null }
        if ($null -ne $final) {
          if ([string]$final.instanceId -ne $InstanceId) {
            Fail "REFUSED_STATE_BELONGS_TO_OTHER_INSTANCE: $StateFile" 2
          }
          if ([string]$final.state -eq 'failed') { Complete-FailedStart $final $process }
        }
      }
      $code = 'unknown'
      try { $code = $process.ExitCode } catch {}
      Write-Output ("START failed supervisor-exited code={0} state={1} log={2}" -f $code, $StateFile, (Join-Path -Path $StateDir -ChildPath 'host.log'))
      exit 1
    }

    if ((Get-Date) -ge $deadline) {
      Stop-LaunchedSupervisor -SupervisorPid $process.Id -StateDirPath $StateDir -InstanceId $InstanceId -WaitSeconds 10
      $stateLeft = Test-Path -LiteralPath $StateFile -PathType Leaf
      Write-Output ("START failed timeout after {0} seconds stateLeft={1} state={2}" -f $TimeoutSeconds, $stateLeft, $StateFile)
      exit 1
    }
    Start-Sleep -Milliseconds 100
  }
} catch {
  Write-Output ("START error: {0}" -f $_.Exception.Message)
  exit 2
}
