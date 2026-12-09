$ErrorActionPreference = 'Stop'
$node = Join-Path $PSScriptRoot 'runtime\node.exe'
$server = Join-Path $PSScriptRoot 'server.cjs'
Start-Process -FilePath $node -ArgumentList @('"' + $server + '"') -WindowStyle Hidden -RedirectStandardOutput (Join-Path $PSScriptRoot 'agent.log') -RedirectStandardError (Join-Path $PSScriptRoot 'agent-error.log')
