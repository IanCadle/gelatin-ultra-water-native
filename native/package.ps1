#Requires -Version 7.0
# Run after building ultra.node and the selected JS bundle.
# The two vendored LICENSE files come from nodejs/node v22.16.0 and
# google/dawn 7e347c06066e20a4a670bb428a65c675ea0bcf5f respectively.
param(
    [string] $NodeExe = "$env:ProgramFiles\nodejs\node.exe",
    [string] $DxcDir = "${env:ProgramFiles(x86)}\Windows Kits\10\Redist\D3D\x64",
    [switch] $Realism,
    [switch] $Photo
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ($Realism -and $Photo) { throw 'Select only one native variant per package.' }

$root = Split-Path -Parent $PSScriptRoot
$build = Join-Path $root '.vite/native-build'
$output = Join-Path $PSScriptRoot 'dist'
$product = if ($Photo) { 'UltraWaterPhoto' } elseif ($Realism) { 'UltraWaterRealism' } else { 'UltraWater' }
$bundle = if ($Photo) { 'photo.cjs' } elseif ($Realism) { 'realism.cjs' } else { 'player.cjs' }
$folder = Join-Path $output $product
$zip = Join-Path $output "$product-Windows-x64.zip"
$compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
$launcher = Join-Path $PSScriptRoot 'launcher.cs'
$executable = Join-Path $folder "$product.exe"

# Copy the installed dependency licences directly so a web build is optional.
$files = [ordered]@{
    'Benchmark.cmd'          = Join-Path $PSScriptRoot 'Benchmark.cmd'
    'dxcompiler.dll'         = Join-Path $DxcDir 'dxcompiler.dll'
    'dxil.dll'               = Join-Path $DxcDir 'dxil.dll'
    'node.exe'               = $NodeExe
    'player.cjs'             = Join-Path $build $bundle
    'ultra.node'             = Join-Path $build 'ultra.node'
    'LICENSE'                = Join-Path $root 'LICENSE'
    'THIRD_PARTY_NOTICES.md' = Join-Path $root 'THIRD_PARTY_NOTICES.md'
    'licenses/Node.txt'      = Join-Path $PSScriptRoot 'licenses/Node.txt'
    'licenses/Dawn.txt'      = Join-Path $PSScriptRoot 'licenses/Dawn.txt'
    'licenses/DXC.txt'       = Join-Path $PSScriptRoot 'licenses/DXC.txt'
    'licenses/DXC-ThirdParty.txt' = Join-Path $PSScriptRoot 'licenses/DXC-ThirdPartyNotices.txt'
    'licenses/Gelatin.txt'   = Join-Path $root 'node_modules/@gelatin/engine/LICENSE'
    'licenses/lil-gui.txt'   = Join-Path $root 'node_modules/lil-gui/LICENSE.md'
}
if ($Photo) {
    $files['materials.bin'] = Join-Path $build 'materials.bin'
    $files['Vulkan.cmd'] = Join-Path $PSScriptRoot 'photo/Vulkan.cmd'
    $files['README.md'] = Join-Path $PSScriptRoot 'photo/README.md'
} else {
    $readme = Join-Path $PSScriptRoot 'README.md'
    if ($Realism) { $readme = Join-Path $PSScriptRoot 'realism/README.md' }
    if (Test-Path -LiteralPath $readme -PathType Leaf) { $files['README.md'] = $readme }
}
foreach ($path in @($compiler, $launcher) + @($files.Values)) {
    if (!(Test-Path -LiteralPath $path -PathType Leaf) -or (Get-Item -LiteralPath $path).Length -eq 0) {
        throw "Missing or empty package input: $path"
    }
}
if ((Get-Item -LiteralPath $NodeExe).VersionInfo.ProductVersion -ne '22.16.0' -or
    (& $NodeExe -p 'process.arch') -ne 'x64') {
    throw 'Expected Node.js v22.16.0 x64 to match the native build and bundled licence.'
}

[void][System.IO.Directory]::CreateDirectory((Join-Path $folder 'licenses'))
& $compiler /nologo /target:winexe /platform:x64 /optimize+ "/out:$executable" $launcher
if ($LASTEXITCODE -ne 0) { throw "Launcher compilation failed with exit code $LASTEXITCODE." }
foreach ($name in $files.Keys) {
    Copy-Item -LiteralPath $files[$name] -Destination (Join-Path $folder $name) -Force
}

# Archive exactly the release files, even if a local run left captures in the
# output directory. Keep the previous archive until the new one is complete.
$temporary = "$zip.$([System.Guid]::NewGuid()).tmp"
try {
    $archive = [System.IO.Compression.ZipFile]::Open($temporary, 'Create')
    try {
        foreach ($name in @("$product.exe") + @($files.Keys)) {
            [void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
                $archive, (Join-Path $folder $name), "$product/$name", 'Optimal')
        }
    } finally {
        $archive.Dispose()
    }
    [System.IO.File]::Move($temporary, $zip, $true)
} finally {
    if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary }
}

Write-Output "Player: $executable"
Write-Output "Archive: $zip"
