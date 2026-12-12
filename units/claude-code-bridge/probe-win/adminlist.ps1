# S-WIN2d-2 ground truth, run by an ADMINISTRATOR: every process created at or after SinceIso with its owner (admin GetOwner) and whether it is in a job object.
param([string]$SinceIso, [string]$Out)
$ErrorActionPreference = 'Continue'
Add-Type -Namespace W -Name J -MemberDefinition '[DllImport("kernel32.dll")] public static extern IntPtr OpenProcess(uint a, bool i, uint pid); [DllImport("kernel32.dll")] public static extern bool IsProcessInJob(IntPtr h, IntPtr job, out bool r); [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);'
$since = [datetime]::Parse($SinceIso).ToUniversalTime()
$rows = @()
foreach ($p in Get-CimInstance Win32_Process) {
  if ($p.CreationDate -and $p.CreationDate.ToUniversalTime() -ge $since) {
    $o = $null; try { $o = Invoke-CimMethod -InputObject $p -MethodName GetOwner } catch { }
    $inJob = 'n/a'; $h = [W.J]::OpenProcess(0x1000, $false, [uint32]$p.ProcessId)
    if ($h -ne [IntPtr]::Zero) { $b = $false; if ([W.J]::IsProcessInJob($h, [IntPtr]::Zero, [ref]$b)) { $inJob = [string]$b }; [void][W.J]::CloseHandle($h) }
    $cl = '' + $p.CommandLine; if ($cl.Length -gt 150) { $cl = $cl.Substring(0, 150) }
    $rows += [pscustomobject]@{ pid = [int]$p.ProcessId; ppid = [int]$p.ParentProcessId; name = $p.Name; created = $p.CreationDate.ToUniversalTime().ToString('o'); ownerReturn = $o.ReturnValue; user = $o.User; domain = $o.Domain; inJob = $inJob; cmd = $cl }
  }
}
ConvertTo-Json -InputObject @($rows) -Depth 3 | Set-Content -Path $Out -Encoding utf8
