# Disposable Windows CI only. Consent is restricted to the generated localhost certificate.
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
public static class NexoCertificateConsent {
  delegate bool Callback(IntPtr window, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumWindows(Callback callback, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, Callback callback, IntPtr data);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int size);
  [DllImport("user32.dll")] static extern IntPtr GetDlgItem(IntPtr window, int id);
  [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr window, uint message, IntPtr first, IntPtr second);
  static string Text(IntPtr window) { var text=new StringBuilder(4096); GetWindowText(window,text,text.Capacity); return text.ToString(); }
  public static bool Confirm(string thumbprint) {
    bool confirmed=false;
    EnumWindows((window,data)=>{
      if (Text(window)!="Security Warning") return true;
      var text=new StringBuilder();
      EnumChildWindows(window,(child,unused)=>{text.Append(Text(child)); return true;},IntPtr.Zero);
      string body=text.ToString();
      if (!body.Contains("localhost") || !Regex.Replace(body,"[^a-fA-F0-9]","").ToUpperInvariant().Contains(thumbprint.ToUpperInvariant())) return true;
      var yes=GetDlgItem(window,6);
      if (yes!=IntPtr.Zero) { SendMessage(yes,0x00F5,IntPtr.Zero,IntPtr.Zero); confirmed=true; }
      return true;
    },IntPtr.Zero);
    return confirmed;
  }
}
"@
Start-Service Spooler
$installer = (Resolve-Path apps/web/public/downloads/nexopos-print-installer.exe).Path
$installed = Join-Path $env:LOCALAPPDATA 'NexoPOS\Print'
try {
  foreach ($pass in 1..2) {
    $start = [Diagnostics.ProcessStartInfo]::new($installer, '/S')
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $start.Environment['PATH'] = "$env:WINDIR\System32;$env:WINDIR;$env:WINDIR\System32\WindowsPowerShell\v1.0"
    $process = [Diagnostics.Process]::Start($start)
    $deadline = (Get-Date).AddSeconds(120)
    while (-not $process.WaitForExit(250)) {
      if ((Get-Date) -gt $deadline) { $process.Kill(); throw 'Installer timed out' }
      $certificate = Get-ChildItem Cert:\CurrentUser\My | Where-Object { $_.FriendlyName -eq 'NexoPOS impresion local' -and $_.Subject -eq 'CN=localhost' } | Sort-Object NotBefore -Descending | Select-Object -First 1
      if ($certificate -and [NexoCertificateConsent]::Confirm($certificate.Thumbprint)) { Write-Output 'Confirmed the exact generated localhost certificate in Windows.' }
    }
    if ($process.ExitCode -ne 0) { throw 'Installer failed' }
    $config = Get-Content (Join-Path $installed config.json) -Raw | ConvertFrom-Json
    if ($pass -eq 1) { $firstToken = $config.token }
    elseif ($config.token -cne $firstToken) { throw 'Update lost pairing' }
    $health = Invoke-RestMethod 'https://localhost:18443/printers' -Headers @{ Authorization = "Bearer $($config.token)" }
    if ($health.ok -ne $true) { throw 'Connector not ready' }
    Write-Output "PASS installation $pass without global Node, trusted HTTPS and Windows printer discovery."
  }
} catch {
  foreach ($log in @((Join-Path $env:TEMP 'nexopos-print-install.log'), (Join-Path $installed 'agent-error.log'), (Join-Path $installed 'agent.log'))) {
    if (Test-Path $log) { Get-Content -LiteralPath $log }
  }
  throw
} finally {
  $uninstall = Join-Path $installed 'uninstall-windows.ps1'
  if (Test-Path $uninstall) { & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $uninstall }
}
