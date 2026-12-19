#Requires -Version 7.0
param([switch]$ProbeOnly)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$player = Join-Path $PSScriptRoot 'dist/UltraWater/UltraWater.exe'
$runtime = Join-Path $PSScriptRoot 'dist/UltraWater/node.exe'
if (!(Test-Path -LiteralPath $player)) { throw 'Build the local native player first.' }

function Measure-BackgroundLoad {
    # System-wide CPU busy time, and low-cost GPU samples from NVIDIA's own utility.
    $sample = @'
const os = require('node:os'), { execFileSync } = require('node:child_process');
const cpu = () => os.cpus().reduce((acc, {times:t}) => [acc[0]+t.idle,acc[1]+t.user+t.nice+t.sys+t.idle], [0,0]);
const pause = ms => new Promise(r => setTimeout(r,ms));
(async () => {
  const start = cpu(), samples = [];
  for(let i=0;i<5;i++) {
    let gpu=null;
    try {
      const text = execFileSync(process.env.SystemRoot + '\\System32\\nvidia-smi.exe',
        ['--query-gpu=utilization.gpu,temperature.gpu,power.draw,clocks.gr','--format=csv,noheader,nounits'],
        {encoding:'utf8',windowsHide:true,timeout:4000});
      const [percent,tempC,watts,clockMHz] = text.trim().split('\n')[0].split(',').map(Number);
      gpu = {percent,tempC,watts,clockMHz};
    } catch {}
    samples.push({time:new Date().toISOString(),gpu});
    await pause(900);
  }
  const end=cpu(), gpu=samples.flatMap(s=>Number.isFinite(s.gpu?.percent)? [s.gpu.percent]:[]);
  console.log(JSON.stringify({cpuBusyPct:end[1]>start[1]?+((1-(end[0]-start[0])/(end[1]-start[1]))*100).toFixed(1):null,
    gpuBusyPct:gpu.length?gpu.reduce((a,b)=>a+b,0)/gpu.length:null,samples}));
})()
'@
    $result = & $runtime -e $sample
    if ($LASTEXITCODE) { throw 'Could not measure system load.' }
    return ($result | ConvertFrom-Json)
}

if ($ProbeOnly) { Measure-BackgroundLoad | ConvertTo-Json -Depth 6; return }
$parent = Join-Path $PSScriptRoot 'dist/Benchmarks'
[void][IO.Directory]::CreateDirectory($parent)
$lock = Join-Path $parent 'benchmark.lock'
try { $guard = [IO.File]::Open($lock,'OpenOrCreate','ReadWrite','None') }
catch { throw "An existing rerun may be active. Check $parent before launching another." }
try {
    $output = Join-Path $parent (Get-Date -Format 'yyyyMMdd-HHmmss-fff')
    [void][IO.Directory]::CreateDirectory($output)
    Write-Output "Saving this run in $output"
    foreach ($backend in 'dx12','vulkan') {
        $load = Measure-BackgroundLoad
        $load | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath "$output/$backend-load.json"
        Write-Output "Before $backend   CPU $($load.cpuBusyPct)%   GPU $($load.gpuBusyPct)%"
        $proc = Start-Process -FilePath $player -WindowStyle Hidden -WorkingDirectory $output -PassThru -Wait -ArgumentList "--benchmark --backend $backend --width 1920 --height 1080 --warmup 30 --frames 180 --runs 1 --out $backend.json" -RedirectStandardOutput "$output/$backend.log" -RedirectStandardError "$output/$backend.err"
        if ($proc.ExitCode -ne 0) {
            Write-Warning "$backend exited with code $($proc.ExitCode). See $output/$backend.err"
            continue
        }
        $data = Get-Content -LiteralPath "$output/$backend.json" -Raw | ConvertFrom-Json
        if (!$data.native1080pSettings -or $data.results.Count -ne 15 -or $data.host.backend -ne $backend) {
            throw "Unexpected settings in the $backend report"
        }
        $data.summary | Select-Object view,minFps,worstGpuP99Ms,floor200 | Format-Table -AutoSize
    }
    & $runtime "$PSScriptRoot/compare.mjs" $output
    if ($LASTEXITCODE) { throw "Check the saved reports in $output" }
} finally { $guard.Dispose() }
