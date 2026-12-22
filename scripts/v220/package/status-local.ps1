[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$Out,
  [Parameter(Mandatory = $true)][string]$Data,
  [int]$Port = 4173,
  [Parameter(Mandatory = $true)][string]$Pin,
  [int]$HttpTimeoutSeconds = 5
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

function Get-HttpStatus([string]$Url, [int]$TimeoutMs) {
  $request = [System.Net.HttpWebRequest]::Create($Url)
  $request.Method = 'GET'
  $request.Timeout = $TimeoutMs
  $request.ReadWriteTimeout = $TimeoutMs
  $request.AllowAutoRedirect = $false
  $request.Proxy = $null
  $request.KeepAlive = $false
  try {
    $response = $request.GetResponse()
    try { return [int]$response.StatusCode } finally { $response.Close() }
  } catch [System.Net.WebException] {
    if ($null -ne $_.Exception.Response) {
      try { return [int]$_.Exception.Response.StatusCode } finally { $_.Exception.Response.Close() }
    }
    throw
  }
}

try {
  if ($Port -lt 1024 -or $Port -gt 65535) { Fail "STATUS unverified port-range=$Port" 2 }
  if ($Pin -cnotmatch '^[a-f0-9]{64}$') { Fail 'STATUS unverified pin-format' 2 }
  if ($HttpTimeoutSeconds -lt 1 -or $HttpTimeoutSeconds -gt 30) { Fail "STATUS unverified timeout=$HttpTimeoutSeconds" 2 }
  if ([string]::IsNullOrWhiteSpace($PSScriptRoot)) { Fail 'STATUS unverified script-root-missing' 2 }

  $OutFull = Resolve-FullPath $Out
  $DataFull = Resolve-FullPath $Data
  $StateDir = $DataFull + '.local-host'
  $StateFile = Join-Path -Path $StateDir -ChildPath 'state.json'
  if (-not (Test-Path -LiteralPath $StateFile -PathType Leaf)) {
    Write-Output ("STATUS not-running data={0} state={1}" -f $DataFull, $StateFile)
    exit 1
  }

  $state = $null
  try {
    $raw = [string][System.IO.File]::ReadAllText($StateFile)
    if ($raw.Length -gt 0) { $state = $raw | ConvertFrom-Json }
  } catch {
    Fail "STATUS unverified state-unreadable: $StateFile" 2
  }
  if ($null -eq $state) { Fail "STATUS unverified state-empty: $StateFile" 2 }

  $identityProblem = Test-InstanceIdentity $state $OutFull $DataFull $Port $Pin $StateDir
  if ($identityProblem) {
    Fail ("STATUS unverified ownership: {0} state={1}" -f $identityProblem, $StateFile) 2
  }

  $stateName = [string]$state.state
  if ($stateName -ne 'ready') {
    $detail = if ($state.error) { " error=" + [string]$state.error } else { '' }
    Write-Output ("STATUS not-running state={0}{1} stateFile={2}" -f $stateName, $detail, $StateFile)
    exit 1
  }
  if ([string]$state.origin -ne ("http://127.0.0.1:{0}" -f $Port)) {
    Fail ("STATUS unverified ownership: origin mismatch state={0}" -f $StateFile) 2
  }

  $LocalHost = Resolve-FullPath (Join-Path -Path $PSScriptRoot -ChildPath 'local-host.mjs')
  $StartMjs = [System.IO.Path]::Combine($OutFull, 'scripts', 'v220', 'package', 'start.mjs')
  $supervisor = Test-SupervisorOwnership $state $LocalHost $StartMjs $OutFull $DataFull $Port $Pin $StateDir
  if (-not $supervisor.Ok) {
    Fail ("STATUS unverified ownership: {0} state={1}" -f $supervisor.Reason, $StateFile) 2
  }
  $child = Test-ChildOwnership $state ([int]$supervisor.Pid) $StartMjs $DataFull $Port $Pin
  if (-not $child.Ok) {
    Fail ("STATUS unverified ownership: {0} state={1}" -f $child.Reason, $StateFile) 2
  }

  $appUrl = "http://127.0.0.1:{0}/app/" -f $Port
  $sessionUrl = "http://127.0.0.1:{0}/api/v1/session" -f $Port
  try {
    $appStatus = Get-HttpStatus -Url $appUrl -TimeoutMs ($HttpTimeoutSeconds * 1000)
    $sessionStatus = Get-HttpStatus -Url $sessionUrl -TimeoutMs ($HttpTimeoutSeconds * 1000)
  } catch {
    Write-Output ("STATUS unhealthy http-error={0} origin={1} supervisorPid={2} childPid={3} state={4}" -f `
      $_.Exception.Message, [string]$state.origin, [int]$supervisor.Pid, [int]$child.Pid, $StateFile)
    exit 2
  }
  if ($appStatus -ne 200 -or $sessionStatus -ne 401) {
    Write-Output ("STATUS unhealthy app={0} session={1} expected-app=200 expected-session=401 origin={2} state={3}" -f `
      $appStatus, $sessionStatus, [string]$state.origin, $StateFile)
    exit 2
  }

  Write-Output ("STATUS running verified origin={0} generation={1} mode={2} supervisorPid={3} childPid={4} data={5} pin={6} log={7}" -f `
    [string]$state.origin, [string]$state.generation, [string]$state.mode, [int]$supervisor.Pid, [int]$child.Pid, $DataFull, $Pin, [string]$state.logFile)
  exit 0
} catch {
  Write-Output ("STATUS unverified error: {0}" -f $_.Exception.Message)
  exit 2
}
