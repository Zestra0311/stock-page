$ErrorActionPreference='Stop'
$projectPath=Split-Path -Parent $PSScriptRoot
$runtimePath=Join-Path $projectPath '.runtime.json'
$nodeCommand=Get-Command node -ErrorAction SilentlyContinue
if($nodeCommand){$nodePath=$nodeCommand.Source}elseif(Test-Path -LiteralPath $runtimePath){$nodePath=(Get-Content -LiteralPath $runtimePath -Raw|ConvertFrom-Json).node}else{throw 'Please install Node.js 24 LTS, then start again.'}
$serviceUrl='http://127.0.0.1:8765'
$ready=$false
try{$status=Invoke-RestMethod -Uri ($serviceUrl+'/api/bootstrap') -TimeoutSec 2; $ready=($null -ne $status.formulaVersion)}catch{}
if(-not $ready){
  $dataPath=Join-Path $projectPath 'data';New-Item -ItemType Directory -Path $dataPath -Force|Out-Null
  Start-Process -FilePath $nodePath -ArgumentList ('"'+(Join-Path $projectPath 'src/server.mjs')+'"') -WorkingDirectory $projectPath -WindowStyle Hidden -RedirectStandardOutput (Join-Path $dataPath 'server.log') -RedirectStandardError (Join-Path $dataPath 'server-error.log')
  for($i=0;$i -lt 20;$i++){Start-Sleep -Milliseconds 500;try{$status=Invoke-RestMethod -Uri ($serviceUrl+'/api/bootstrap') -TimeoutSec 2;if($status.formulaVersion){$ready=$true;break}}catch{}}
}
if(-not $ready){throw 'Server startup failed. See data/server-error.log.'}
Start-Process $serviceUrl
