# S-WIN2d-2 CI helpers (probe branch only): run a batch file as the standard user e2euser, and serve the administrator side of the process listings.
function Get-E2eCred { $plain = (Get-Content "$env:RUNNER_TEMP\pw.txt" -Raw).Trim(); $pw = ConvertTo-SecureString $plain -AsPlainText -Force; New-Object System.Management.Automation.PSCredential('.\e2euser', $pw) }
function Start-AsUser([string]$bat) { Start-Process -FilePath cmd.exe -ArgumentList "/c $bat" -Credential (Get-E2eCred) -LoadUserProfile -WorkingDirectory C:\e2e -PassThru }
function Serve-Sig($proc, [int]$maxSec) {
  $t0 = Get-Date; $served = 0
  while ((-not $proc.HasExited) -and (((Get-Date) - $t0).TotalSeconds -lt $maxSec)) {
    foreach ($f in @(Get-ChildItem C:\e2e\sig -Filter 'req-*.json' -ErrorAction SilentlyContinue)) {
      $id = ($f.Name -replace '^req-', '') -replace '\.json$', ''
      $ack = "C:\e2e\sig\ack-$id.json"; if (Test-Path $ack) { continue }
      try {
        $req = Get-Content $f.FullName -Raw | ConvertFrom-Json
        $tmp = "C:\e2e\out\admin-$id.json"
        $at = (Get-Date).ToUniversalTime().ToString('o')
        if ($req.kill) { powershell.exe -NoProfile -ExecutionPolicy Bypass -File C:\e2e\probe\adminlist.ps1 -SinceIso $req.since -Out $tmp -Kill } else { powershell.exe -NoProfile -ExecutionPolicy Bypass -File C:\e2e\probe\adminlist.ps1 -SinceIso $req.since -Out $tmp }
        $body = '{"adminAt":"' + $at + '","since":"' + $req.since + '","rows":' + (Get-Content $tmp -Raw) + '}'
        Set-Content -Path "$ack.tmp" -Value $body -Encoding utf8; Move-Item "$ack.tmp" $ack; $served++
      } catch { Set-Content -Path $ack -Value ('{"adminError":' + (ConvertTo-Json ([string]$_)) + ',"rows":[]}') -Encoding utf8 }
    }
    Start-Sleep -Milliseconds 200
  }
  Write-Host "served $served listings; user process exited: $($proc.HasExited)"
  if (-not $proc.HasExited) { Write-Host 'user process still running at the time limit'; try { Stop-Process -Id $proc.Id -Force } catch { } }
}
