param([switch]$CheckOnly, [switch]$NoBrowser)
# Use only built-in Windows PowerShell modules, even when launched from PowerShell 7.
$env:PSModulePath = Join-Path $PSHOME 'Modules'
$ErrorActionPreference = 'Stop'
$runtimeSource = Join-Path $PSScriptRoot 'runtime'
$bundledNode = Join-Path $runtimeSource 'node.exe'
$manifestPath = Join-Path $runtimeSource 'runtime.json'
if (-not (Test-Path -LiteralPath $bundledNode) -or -not (Test-Path -LiteralPath $manifestPath)) { throw 'Descarga el instalador completo desde el punto de venta. No necesitas instalar Node.js.' }
$runtime = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
if ($runtime.sha256 -notmatch '^[a-f0-9]{64}$' -or (Get-FileHash -LiteralPath $bundledNode -Algorithm SHA256).Hash.ToLowerInvariant() -cne $runtime.sha256) { throw 'El instalador esta incompleto o fue modificado. Descargalo nuevamente desde el POS.' }
$nodePath = $bundledNode
$destination = Join-Path $env:LOCALAPPDATA 'NexoPOS\Print'
if ($CheckOnly) {
    @{ node = $nodePath; destination = $destination; endpoint = 'https://localhost:18443'; certificate = 'Certificado local de localhost, solo para el usuario actual'; startup = 'NexoPOSPrint en HKCU Run' } | ConvertTo-Json
    & powershell.exe -NoProfile -NonInteractive -File (Join-Path $PSScriptRoot 'windows.ps1') -Action list
    exit $LASTEXITCODE
}
$destination = [IO.Path]::GetFullPath($destination)
if (Test-Path -LiteralPath $destination) {
    if ((Get-Item -LiteralPath $destination).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'La carpeta de instalacion no puede ser un enlace.' }
}
New-Item -ItemType Directory -Path $destination -Force | Out-Null
$acl = Get-Acl -LiteralPath $destination
$acl.SetAccessRuleProtection($true, $false)
$sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
# Modify only the access rules; preserve ownership and audit settings on updates.
foreach ($existingRule in @($acl.GetAccessRules($true, $false, [System.Security.Principal.SecurityIdentifier]))) { $acl.RemoveAccessRuleSpecific($existingRule) }
foreach ($identity in @($sid, (New-Object System.Security.Principal.SecurityIdentifier('S-1-5-18')))) {
    $rule = New-Object System.Security.AccessControl.FileSystemAccessRule($identity, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')
    $acl.AddAccessRule($rule)
}
([System.IO.DirectoryInfo]$destination).SetAccessControl($acl)
$configPath = Join-Path $destination 'config.json'
$cert = $null
if (Test-Path -LiteralPath $configPath) {
    $config = Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json
    if ($config.token -notmatch '^[a-f0-9]{64}$' -or $config.thumbprint -notmatch '^[a-fA-F0-9]{40}$') { throw 'La configuracion anterior no es valida.' }
    $cert = Get-Item -LiteralPath ('Cert:\CurrentUser\My\' + $config.thumbprint) -ErrorAction SilentlyContinue
} else {
    $random = New-Object byte[] 32
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    $rng.GetBytes($random); $token = -join ($random | ForEach-Object { $_.ToString('x2') })
    $rng.GetBytes($random); $password = [Convert]::ToBase64String($random); $rng.Dispose()
    $config = [PSCustomObject]@{ token = $token; passphrase = $password; thumbprint = '' }
}
if (-not $cert -or $cert.NotAfter -lt (Get-Date).AddDays(30)) {
    $oldThumbprint = $config.thumbprint
    $cert = New-SelfSignedCertificate -Subject 'CN=localhost' -FriendlyName 'NexoPOS impresion local' -Type SSLServerAuthentication -CertStoreLocation 'Cert:\CurrentUser\My' -NotAfter (Get-Date).AddYears(1) -KeyAlgorithm RSA -KeyLength 2048 -KeyExportPolicy Exportable -TextExtension @('2.5.29.17={text}DNS=localhost&IPAddress=127.0.0.1')
    $secure = ConvertTo-SecureString $config.passphrase -AsPlainText -Force
    Export-PfxCertificate -Cert $cert -FilePath (Join-Path $destination 'localhost.pfx') -Password $secure | Out-Null
    $publicCert = Join-Path $destination 'localhost.cer'
    Export-Certificate -Cert $cert -FilePath $publicCert | Out-Null
    & (Join-Path $env:WINDIR 'System32\certutil.exe') -user -f -addstore Root $publicCert | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'No se pudo preparar el certificado local del usuario.' }
    $config.thumbprint = $cert.Thumbprint
    $config | ConvertTo-Json | Set-Content -LiteralPath $configPath -Encoding UTF8
    if ($oldThumbprint -match '^[a-fA-F0-9]{40}$') {
        foreach ($store in @('Root', 'My')) {
            $oldPath = 'Cert:\CurrentUser\' + $store + '\' + $oldThumbprint
            $oldCert = Get-Item -LiteralPath $oldPath -ErrorAction SilentlyContinue
            if ($oldCert -and $oldCert.FriendlyName -eq 'NexoPOS impresion local' -and $oldCert.Subject -eq 'CN=localhost') { Remove-Item -LiteralPath $oldPath }
        }
    }
}
$server = Join-Path $destination 'server.cjs'
$running = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($server) })
foreach ($process in $running) {
    $agent = [Diagnostics.Process]::GetProcessById($process.ProcessId)
    try {
        Stop-Process -Id $process.ProcessId -ErrorAction Stop
        if (-not $agent.WaitForExit(15000)) { throw 'El conector anterior no pudo cerrarse. Vuelve a intentar la actualizacion.' }
    } finally { $agent.Dispose() }
}
$runtimeDestination = Join-Path $destination 'runtime'
if ((Test-Path -LiteralPath $runtimeDestination) -and ((Get-Item -LiteralPath $runtimeDestination).Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'La carpeta de componentes no puede ser un enlace.' }
New-Item -ItemType Directory -Path $runtimeDestination -Force | Out-Null
foreach ($file in @('node.exe', 'LICENSE', 'runtime.json')) { Copy-Item -LiteralPath (Join-Path $runtimeSource $file) -Destination $runtimeDestination -Force }
$nodePath = Join-Path $runtimeDestination 'node.exe'
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'launch-hidden.ps1') -Destination $destination -Force
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'server.cjs') -Destination $destination -Force
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'worker.cjs') -Destination $destination -Force
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'windows.ps1') -Destination $destination -Force
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'uninstall-windows.ps1') -Destination $destination -Force
$launcher = Join-Path $destination 'launch-hidden.ps1'
$startupShell = Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
$command = '"' + $startupShell + '" -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + $launcher + '"'
$startupKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
if (-not (Test-Path -LiteralPath $startupKey)) { New-Item -Path $startupKey -Force | Out-Null }
New-ItemProperty -Path $startupKey -Name 'NexoPOSPrint' -Value $command -PropertyType String -Force | Out-Null
$process = Start-Process -FilePath $nodePath -ArgumentList @('"' + $server + '"') -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $destination 'agent.log') -RedirectStandardError (Join-Path $destination 'agent-error.log')
Start-Sleep -Seconds 2
if ($process.HasExited) { throw 'El conector no pudo iniciarse. Revisa agent-error.log en la carpeta de instalacion.' }
$ready = $false
for ($attempt = 0; $attempt -lt 3; $attempt++) {
    try {
        $health = Invoke-RestMethod -Uri 'https://localhost:18443/printers' -Headers @{ Authorization = 'Bearer ' + $config.token } -TimeoutSec 10
        if ($health.ok -eq $true) { $ready = $true; break }
    } catch { Start-Sleep -Seconds 1 }
}
if (-not $ready) { throw 'El conector no pudo consultar las impresoras de Windows. Revisa agent-error.log en la carpeta de instalacion.' }
$sha = [System.Security.Cryptography.SHA256]::Create()
$fingerprint = ($sha.ComputeHash($cert.RawData) | ForEach-Object { $_.ToString('x2') }) -join ':'
$sha.Dispose()
Write-Output ('Certificado local SHA-256: ' + $fingerprint)
Write-Output 'Conector NexoPOS instalado. Abre https://localhost:18443/ en el mismo navegador que usas para el POS y selecciona tu impresora.'
if (-not $NoBrowser) { Start-Process 'https://localhost:18443/' -WindowStyle Hidden }
