# Use only built-in Windows PowerShell modules, even when launched from PowerShell 7.
$env:PSModulePath = Join-Path $PSHOME 'Modules'
$ErrorActionPreference = 'Stop'
$node = Join-Path $PSScriptRoot 'runtime\node.exe'
$server = Join-Path $PSScriptRoot 'server.cjs'
Start-Process -FilePath $node -ArgumentList @('"' + $server + '"') -WindowStyle Hidden -RedirectStandardOutput (Join-Path $PSScriptRoot 'agent.log') -RedirectStandardError (Join-Path $PSScriptRoot 'agent-error.log')
