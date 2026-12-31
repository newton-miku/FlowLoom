$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$env:Path = "C:\ProgramData\mingw64\mingw64\bin;" + $env:Path
& mingw32-make -C (Join-Path $root "engine") all
& mingw32-make -C (Join-Path $root "policy") all
& (Join-Path $root "engine\tests\engine_test.exe")
& (Join-Path $root "policy\flowloom-policy.exe") check (Join-Path $root "examples\policy.conf")
& (Join-Path $root "policy\flowloom-policy.exe") plan (Join-Path $root "examples\policy.conf")
if ($LASTEXITCODE -ne 0) { throw "smoke test failed" }
Write-Output "FlowLoom smoke tests passed"
