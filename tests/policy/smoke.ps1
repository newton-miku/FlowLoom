$ErrorActionPreference='Stop'
$root=Join-Path $PSScriptRoot '..\..'
Set-Location $root
$bin=Join-Path $root '.local\policy\flowloom-policy.exe'
if(!(Test-Path $bin)){ $bin=Join-Path $root 'policy\flowloom-policy.exe' }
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
if($IsLinux){
  $learn = "192.0.2.130 198.51.100.10 tcp 443 7005 60`n192.0.2.130 198.51.100.11 tcp 443 9999 60`n"
  $learn | & $bin learn $cfg
  if($LASTEXITCODE -ne 0){throw 'learn failed'}
  $leaseNft=& $bin nft $cfg
  if(-not ($leaseNft -match 'ip saddr 192.0.2.130 ip daddr 198.51.100.10 tcp dport 443')){throw 'learn lease missing'}
}
Write-Output 'policy smoke passed'
