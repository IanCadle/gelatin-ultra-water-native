param(
    [string]$Dawn = $env:DAWN_SDK,
    [string]$NodeRoot = $env:NODE_GYP_ROOT,
    [switch]$CppOnly,
    [switch]$Realism,
    [switch]$Photo
)
$ErrorActionPreference = 'Stop'
if ($Realism -and $Photo) { throw 'Select only one native variant per build.' }
$root = Split-Path $PSScriptRoot -Parent
Push-Location $root
try {
    if (!$Dawn) { $Dawn = Join-Path $env:USERPROFILE '.gelatin-cache/dawn-release/Dawn-7e347c06066e20a4a670bb428a65c675ea0bcf5f-windows-latest-Release' }
    if (!$NodeRoot) { $NodeRoot = Join-Path $env:USERPROFILE "AppData/Local/node-gyp/Cache/$(node -p 'process.versions.node')" }
    & "$PSScriptRoot/compile.cmd" $Dawn $NodeRoot
    if ($LASTEXITCODE) { throw 'C++ build failed' }
    if (!$CppOnly) {
        if ($Photo) { node native/bundle.mjs --photo }
        elseif ($Realism) { node native/bundle.mjs --realism }
        else { node native/bundle.mjs }
        if ($LASTEXITCODE) { throw 'JS build failed' }
        & "$PSScriptRoot/package.ps1" -Realism:$Realism -Photo:$Photo
    }
} finally { Pop-Location }
