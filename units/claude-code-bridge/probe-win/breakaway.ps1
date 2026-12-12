# S-WIN2d-2 job probe, run INSIDE the sandboxed command: starts a sleeping node child with CreateProcessW, once with CREATE_BREAKAWAY_FROM_JOB and once without, and writes what Windows answered.
param([string]$Out, [string]$Node)
# the compiler writes a temp file: use the folder of the output file (the sandbox may write there), not the bridge tmp
$env:TEMP = [IO.Path]::GetDirectoryName($Out); $env:TMP = $env:TEMP
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public class BA {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] public struct SI { public int cb; public string r; public string d; public string t; public int x, y, xs, ys, xc, yc, fill, flags; public short sw, res2; public IntPtr res2p, hi, ho, he; }
  [StructLayout(LayoutKind.Sequential)] public struct PI { public IntPtr hP, hT; public int pid, tid; }
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] public static extern bool CreateProcessW(string app, string cmd, IntPtr pa, IntPtr ta, bool inh, uint flags, IntPtr env, string cwd, ref SI si, out PI pi);
  [DllImport("kernel32.dll")] public static extern bool IsProcessInJob(IntPtr h, IntPtr job, out bool r);
  [DllImport("kernel32.dll")] public static extern IntPtr GetCurrentProcess();
}
'@
$res = [ordered]@{}
$b = $false; [void][BA]::IsProcessInJob([BA]::GetCurrentProcess(), [IntPtr]::Zero, [ref]$b); $res.selfInJob = $b
$cases = @(@{ n = 'breakaway'; f = [uint32]0x09000000 }, @{ n = 'plain'; f = [uint32]0x08000000 })
foreach ($case in $cases) {
  $si = New-Object BA+SI; $si.cb = [Runtime.InteropServices.Marshal]::SizeOf($si); $pi = New-Object BA+PI
  $cmd = '"' + $Node + '" -e "setTimeout(function(){},600000)"'
  $ok = [BA]::CreateProcessW($null, $cmd, [IntPtr]::Zero, [IntPtr]::Zero, $false, $case.f, [IntPtr]::Zero, $null, [ref]$si, [ref]$pi)
  if ($ok) { $res[$case.n] = @{ ok = $true; pid = $pi.pid } } else { $res[$case.n] = @{ ok = $false; win32error = [Runtime.InteropServices.Marshal]::GetLastWin32Error() } }
}
($res | ConvertTo-Json -Depth 4) | Set-Content -Path $Out -Encoding utf8
Write-Output ($res | ConvertTo-Json -Depth 4 -Compress)
