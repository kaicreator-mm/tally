[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$Out,
  [Parameter(Mandatory = $true)][string]$Data,
  [int]$Port = 4173,
  [Parameter(Mandatory = $true)][string]$Pin,
  [int]$TimeoutSeconds = 25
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

function Test-CommandValue([string]$CommandLine, [string]$Value) {
  if ([string]::IsNullOrEmpty($CommandLine) -or [string]::IsNullOrEmpty($Value)) { return $false }
  $pattern = '(^|\s)"?' + [regex]::Escape($Value) + '"?(\s|$)'
  return [regex]::IsMatch($CommandLine, $pattern, [System.Text.RegularExpressions.RegexOptions]::IgnoreCase)
}

function Test-CommandToken([string]$CommandLine, [string]$Name, [string]$Value) {
  if ([string]::IsNullOrEmpty($CommandLine) -or [string]::IsNullOrEmpty($Name) -or [string]::IsNullOrEmpty($Value)) { return $false }
  $pattern = '(^|\s)"?' + [regex]::Escape($Name) + '"?\s+"?' + [regex]::Escape($Value) + '"?(\s|$)'
  return [regex]::IsMatch($CommandLine, $pattern, [System.Text.RegularExpressions.RegexOptions]::IgnoreCase)
}

function Test-CommandAnyValue([string]$CommandLine, [string[]]$Values) {
  foreach ($value in $Values) {
    if ([string]::IsNullOrEmpty($value)) { continue }
    if (Test-CommandValue $CommandLine $value) { return $true }
  }
  return $false
}

function Get-ProcessRecord([int]$ProcessIdValue) {
  if ($ProcessIdValue -le 0) { return $null }
  $records = @(Get-CimInstance -ClassName Win32_Process -Filter "ProcessId = $ProcessIdValue" -ErrorAction Stop)
  if ($records.Count -eq 0) { return $null }
  $record = $records[0]
  return [pscustomobject]@{
    Id = [int]$record.ProcessId
    ParentId = [int]$record.ParentProcessId
    Name = [string]$record.Name
    CommandLine = if ($null -eq $record.CommandLine) { '' } else { [string]$record.CommandLine }
  }
}

function Test-InstanceIdentity($State, [string]$OutFull, [string]$DataFull, [int]$PortValue, [string]$PinValue, [string]$StateDir) {
  if ($null -eq $State) { return 'state missing' }
  if ([int]$State.schemaVersion -ne 1) { return 'schema mismatch' }
  if (([string]$State.instanceId) -notmatch '^[a-f0-9]{32}$') { return 'instance id invalid' }
  if ((-not (Test-PathSame ([string]$State.out) $OutFull)) -and (-not (Test-PathSame ([string]$State.outInput) $OutFull))) { return 'out mismatch' }
  if ((-not (Test-PathSame ([string]$State.data) $DataFull)) -and (-not (Test-PathSame ([string]$State.dataInput) $DataFull))) { return 'data mismatch' }
  if ([string]$State.port -ne [string]$PortValue) { return 'port mismatch' }
  if (([string]$State.pin) -cne $PinValue) { return 'pin mismatch' }
  if ((-not (Test-PathSame ([string]$State.stateDir) $StateDir)) -and (-not (Test-PathSame ([string]$State.stateDirInput) $StateDir))) { return 'state dir mismatch' }
  if (([string]$State.mode) -ne 'open' -and ([string]$State.mode) -ne 'init') { return 'mode invalid' }
  return $null
}

function Test-SupervisorOwnership($State, [string]$LocalHostPath, [string]$StartMjsPath, [string]$OutFull, [string]$DataFull, [int]$PortValue, [string]$PinValue, [string]$StateDir) {
  $supervisorPid = 0
  if (-not [int]::TryParse([string]$State.supervisorPid, [ref]$supervisorPid) -or $supervisorPid -le 0) {
    return @{Ok = $false; Reason = 'supervisor pid invalid'}
  }
  $record = Get-ProcessRecord $supervisorPid
  if ($null -eq $record) {
    return @{Ok = $false; Reason = ("supervisor pid {0} is not running" -f $supervisorPid)}
  }
  if ($record.Name -notmatch '^node(\.exe)?$') {
    return @{Ok = $false; Reason = 'supervisor process is not node'}
  }
  if (-not (Test-CommandValue $record.CommandLine $LocalHostPath)) {
    return @{Ok = $false; Reason = 'supervisor command line does not run local-host.mjs'}
  }
  $startCandidates = @($StartMjsPath)
  foreach ($base in @([string]$State.out, [string]$State.outInput)) {
    if (-not [string]::IsNullOrEmpty($base)) {
      $startCandidates += [System.IO.Path]::Combine($base, 'scripts', 'v220', 'package', 'start.mjs')
    }
  }
  $outCandidates = @($OutFull, [string]$State.out, [string]$State.outInput)
  $dataCandidates = @($DataFull, [string]$State.data, [string]$State.dataInput)
  $stateDirCandidates = @($StateDir, [string]$State.stateDir, [string]$State.stateDirInput)
  $checks = @(
    @('--start', $startCandidates),
    @('--instance', @([string]$State.instanceId)),
    @('--state-dir', $stateDirCandidates),
    @('--out', $outCandidates),
    @('--data', $dataCandidates),
    @('--port', @([string]$PortValue)),
    @('--pin', @($PinValue)),
    @('--mode', @([string]$State.mode))
  )
  foreach ($pair in $checks) {
    $matched = $false
    foreach ($value in $pair[1]) {
      if ([string]::IsNullOrEmpty($value)) { continue }
      if (Test-CommandToken $record.CommandLine $pair[0] $value) { $matched = $true; break }
    }
    if (-not $matched) {
      return @{Ok = $false; Reason = ("supervisor command line missing {0}" -f $pair[0])}
    }
  }
  return @{Ok = $true; Reason = $null; Record = $record; Pid = $supervisorPid}
}

function Test-ChildOwnership($State, [int]$SupervisorPid, [string]$StartMjsPath, [string]$DataFull, [int]$PortValue, [string]$PinValue) {
  $childPid = 0
  if (-not [int]::TryParse([string]$State.childPid, [ref]$childPid) -or $childPid -le 0) {
    return @{Ok = $false; Reason = 'child pid invalid'}
  }
  $record = Get-ProcessRecord $childPid
  if ($null -eq $record) {
    return @{Ok = $false; Reason = ("child pid {0} is not running" -f $childPid)}
  }
  if ($record.Name -notmatch '^node(\.exe)?$') {
    return @{Ok = $false; Reason = 'child process is not node'}
  }
  if ($record.ParentId -ne $SupervisorPid) {
    return @{Ok = $false; Reason = 'child parent does not match supervisor pid'}
  }
  $startCandidates = @($StartMjsPath)
  foreach ($base in @([string]$State.out, [string]$State.outInput)) {
    if (-not [string]::IsNullOrEmpty($base)) {
      $startCandidates += [System.IO.Path]::Combine($base, 'scripts', 'v220', 'package', 'start.mjs')
    }
  }
  if (-not (Test-CommandAnyValue $record.CommandLine $startCandidates)) {
    return @{Ok = $false; Reason = 'child command line does not run start.mjs'}
  }
  $dataCandidates = @($DataFull, [string]$State.data, [string]$State.dataInput)
  if (-not (Test-CommandAnyValue $record.CommandLine $dataCandidates)) {
    return @{Ok = $false; Reason = 'child command line does not match instance arguments'}
  }
  foreach ($value in @([string]$PortValue, $PinValue, [string]$State.mode)) {
    if (-not (Test-CommandValue $record.CommandLine $value)) {
      return @{Ok = $false; Reason = 'child command line does not match instance arguments'}
    }
  }
  return @{Ok = $true; Reason = $null; Record = $record; Pid = $childPid}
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

try {
  if ($Port -lt 1024 -or $Port -gt 65535) { Fail "STOP refused port-range=$Port" 2 }
  if ($Pin -cnotmatch '^[a-f0-9]{64}$') { Fail 'STOP refused pin-format' 2 }
  if ($TimeoutSeconds -lt 1 -or $TimeoutSeconds -gt 120) { Fail "STOP refused timeout=$TimeoutSeconds" 2 }
  if ([string]::IsNullOrWhiteSpace($PSScriptRoot)) { Fail 'STOP refused script-root-missing' 2 }

  $OutFull = Resolve-FullPath $Out
  $DataFull = Resolve-FullPath $Data
  $StateDir = $DataFull + '.local-host'
  $StateFile = Join-Path -Path $StateDir -ChildPath 'state.json'
  $ControlFile = Join-Path -Path $StateDir -ChildPath 'stop.request.json'
  if (-not (Test-Path -LiteralPath $StateFile -PathType Leaf)) {
    Write-Output ("STOP not-running data={0} state={1}" -f $DataFull, $StateFile)
    exit 1
  }

  $state = $null
  try {
    $raw = [string][System.IO.File]::ReadAllText($StateFile)
    if ($raw.Length -gt 0) { $state = $raw | ConvertFrom-Json }
  } catch {
    Fail "STOP refused state-unreadable: $StateFile" 2
  }
  if ($null -eq $state) { Fail "STOP refused state-empty: $StateFile" 2 }

  $identityProblem = Test-InstanceIdentity $state $OutFull $DataFull $Port $Pin $StateDir
  if ($identityProblem) {
    Fail ("STOP refused ownership metadata mismatch: {0} state={1}; no signal sent" -f $identityProblem, $StateFile) 2
  }

  $LocalHost = Resolve-FullPath (Join-Path -Path $PSScriptRoot -ChildPath 'local-host.mjs')
  $StartMjs = [System.IO.Path]::Combine($OutFull, 'scripts', 'v220', 'package', 'start.mjs')
  $supervisor = Test-SupervisorOwnership $state $LocalHost $StartMjs $OutFull $DataFull $Port $Pin $StateDir
  if (-not $supervisor.Ok) {
    Fail ("STOP refused supervisor ownership unverified: {0} state={1}; no signal sent" -f $supervisor.Reason, $StateFile) 2
  }
  $supervisorPid = [int]$supervisor.Pid

  $recordedChild = 0
  [void][int]::TryParse([string]$state.childPid, [ref]$recordedChild)
  if ($recordedChild -gt 0) {
    $childRecord = Get-ProcessRecord $recordedChild
    if ($null -ne $childRecord -and ($childRecord.Name -ieq 'node' -or $childRecord.Name -ieq 'node.exe')) {
      $child = Test-ChildOwnership $state $supervisorPid $StartMjs $DataFull $Port $Pin
      if (-not $child.Ok) {
        Fail ("STOP refused child ownership unverified: {0} state={1}; no signal sent" -f $child.Reason, $StateFile) 2
      }
    }
  }

  Write-StopRequest -ControlFile $ControlFile -InstanceId ([string]$state.instanceId) -SupervisorPid $supervisorPid -TimeoutMs ($TimeoutSeconds * 1000)

  $process = Get-Process -Id $supervisorPid -ErrorAction SilentlyContinue
  if ($null -ne $process) {
    $exited = $false
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds + 5)
    while (-not $exited -and (Get-Date) -lt $deadline) {
      try { $exited = $process.HasExited } catch { $exited = $true }
      if (-not $exited) { Start-Sleep -Milliseconds 200 }
    }
    if (-not $exited) {
      Write-Output ("STOP timeout waiting for verified supervisor pid={0}; no process was terminated; control={1} state={2}" -f $supervisorPid, $ControlFile, $StateFile)
      exit 1
    }
  }

  for ($i = 0; $i -lt 20 -and (Test-Path -LiteralPath $StateFile -PathType Leaf); $i++) {
    Start-Sleep -Milliseconds 100
  }
  if (Test-Path -LiteralPath $StateFile -PathType Leaf) {
    Write-Output ("STOP failed supervisor exited but metadata remains: {0}; inspect before retry" -f $StateFile)
    exit 1
  }

  if ($recordedChild -gt 0) {
    $leftover = Get-ProcessRecord $recordedChild
    $leftoverStart = @($StartMjs)
    foreach ($base in @([string]$state.out, [string]$state.outInput)) {
      if (-not [string]::IsNullOrEmpty($base)) {
        $leftoverStart += [System.IO.Path]::Combine($base, 'scripts', 'v220', 'package', 'start.mjs')
      }
    }
    if ($null -ne $leftover -and $leftover.ParentId -eq $supervisorPid -and $leftover.Name -match '^node(\.exe)?$' -and (Test-CommandAnyValue $leftover.CommandLine $leftoverStart)) {
      Write-Output ("STOP failed recorded child pid={0} is still running; inspect state={1}" -f $recordedChild, $StateFile)
      exit 1
    }
  }

  if (Test-Path -LiteralPath $ControlFile -PathType Leaf) {
    try { Remove-Item -LiteralPath $ControlFile -Force -ErrorAction SilentlyContinue } catch {}
  }
  Write-Output ("STOP stopped verified instance data={0} port={1} pin={2} supervisorPid={3} childPid={4} state={5}" -f `
    $DataFull, $Port, $Pin, $supervisorPid, $recordedChild, $StateFile)
  exit 0
} catch {
  Write-Output ("STOP error: {0}" -f $_.Exception.Message)
  exit 2
}
