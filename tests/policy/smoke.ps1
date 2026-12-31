$ErrorActionPreference='Stop'
$root=Join-Path $PSScriptRoot '..\..'
Set-Location $root
$bin=Join-Path $root 'policy\flowloom-policy.exe'
if(!(Test-Path $bin)){ $bin=Join-Path $root '.local\policy\flowloom-policy.exe' }
if(!(Test-Path $bin)){ throw 'build policy binary first' }
$cfg=Join-Path $root 'policy\example.conf'
if ((& $bin check $cfg) -ne 'ok') { throw 'check failed' }
$nft=& $bin nft $cfg
if(-not ($nft -match 'ct mark set ct mark & 0xF0FFFFFF \| 0x1000000')){throw 'missing WAN1 mark'}
if(-not ($nft -match 'ct mark set ct mark & 0xF0FFFFFF \| 0x2000000')){throw 'missing WAN2 mark'}
if(-not ($nft -match 'meta nfproto ipv4 tcp dport 443')){throw 'missing tcp match'}
$plan=& $bin plan $cfg
if(-not ($plan -match 'groups 2')){throw 'plan parse failed'}
$json=& $bin status $cfg | ConvertFrom-Json
if($json.lines.Count -ne 2){throw 'status line count failed'}
$bad=Join-Path $env:TEMP 'flowloom-policy-bad.conf'; Set-Content $bad "lan br-lan 192.0.2.0/24`nwan 1 wan0 - 198.51.100.2 0.0.0.0/0`ndefault nope`n"
$oldError = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
& $bin check $bad 2>$null
$badCode = $LASTEXITCODE
$ErrorActionPreference = $oldError
if($badCode -eq 0){throw 'bad config accepted'}
Remove-Item $bad -Force
$badWan=Join-Path $env:TEMP 'flowloom-policy-bad-wan.conf'; Set-Content $badWan "lan br-lan 192.0.2.0/24`nwan 1 label wan0 - 198.51.100.2 0.0.0.0/0 10 1 extra`ngroup g main random 1`ndefault g`n"
$ErrorActionPreference = 'Continue'; & $bin check $badWan 2>$null; $badWanCode = $LASTEXITCODE; $ErrorActionPreference = $oldError
if($badWanCode -eq 0){throw 'extra wan field accepted'}
Remove-Item $badWan -Force
if(-not ($nft -match 'meta l4proto udp')){throw 'missing wildcard UDP protocol'}
if(-not ($nft -match 'ct direction reply return')){throw 'missing reply guard'}
$ip=& $bin ip $cfg
if(-not ($ip -match 'ip -4 rule add fwmark .+ priority 11001 protocol 196 table 1001')){throw 'missing priority'}
if($ip -match 'replace'){throw 'unsafe route replacement'}
Write-Output 'policy smoke passed'
