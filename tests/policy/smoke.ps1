$ErrorActionPreference='Stop'
Set-Location (Join-Path $PSScriptRoot '..\..\policy')
$bin=Join-Path $PSScriptRoot '..\..\build\policy\flowloom-policy.exe'
if(!(Test-Path $bin)){gcc -std=c11 -O2 flowloom_policy.c flowloom_policy_main.c -o $bin}
$cfg=Join-Path $PWD 'example.conf'
if ((& $bin check $cfg) -ne 'ok') { throw 'check failed' }
$nft=& $bin nft $cfg
if(-not ($nft -match 'ct mark set 0x1000000')){throw 'missing WAN1 mark'}
if(-not ($nft -match 'ct mark set 0x2000000')){throw 'missing WAN2 mark'}
$plan=& $bin plan $cfg
if(-not ($plan -match 'groups 2')){throw 'plan parse failed'}
$json=& $bin status $cfg | ConvertFrom-Json
if($json.lines.Count -ne 2){throw 'status line count failed'}
$bad=Join-Path $env:TEMP 'flowloom-policy-bad.conf'; Set-Content $bad "lan br-lan 192.0.2.0/24`nwan 1 wan0 - 198.51.100.2 0.0.0.0/0`ndefault nope`n"; if((& $bin check $bad 2>$null) -eq 'ok'){throw 'bad config accepted'}
Remove-Item $bad -Force
