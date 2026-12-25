<#
.SYNOPSIS
    Batch 1080p video converter for Windows (drag-and-drop & CLI).
    - Auto-detects ffmpeg.exe (script folder, PATH, common install locations).
    - Scales to 1080p preserving aspect ratio (scale=-2:1080:flags=lanczos) + yuv420p.
    - Tries GPU encoding first (h264_nvenc), falls back to high-quality CPU (libx264 CRF 17).
    - Stream-copies audio (-c:a copy), falls back to AAC 192k if copying fails.
    - Saves alongside source as <name>_1080p.mp4 (never overwrites source).
    - Prints live progress, per-file details, total elapsed time, and any errors.
#>

param(
    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$InputPaths
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Continue'
$ProgressPreference = 'SilentlyContinue'

try {
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
} catch {
    # Ignore if host does not support changing console encoding
}

# Supported video extensions when expanding dropped folders
$VideoExtensions = @(
    '.mp4', '.mov', '.mkv', '.avi', '.webm', '.m4v', '.wmv',
    '.flv', '.mpg', '.mpeg', '.ts', '.mts', '.m2ts', '.3gp', '.ogv'
)

# ---------- Helper: Find ffmpeg.exe ----------
function Find-FFmpeg {
    $candidates = New-Object System.Collections.Generic.List[string]

    # 1. Next to this script
    $scriptDir = $PSScriptRoot
    if (-not $scriptDir) {
        $scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
    }
    if ($scriptDir) {
        $candidates.Add((Join-Path $scriptDir 'ffmpeg.exe'))
        $candidates.Add((Join-Path $scriptDir 'bin\ffmpeg.exe'))
        $candidates.Add((Join-Path $scriptDir 'ffmpeg\bin\ffmpeg.exe'))
    }

    # 2. Current working directory
    $candidates.Add((Join-Path (Get-Location).Path 'ffmpeg.exe'))

    # 3. PATH
    foreach ($cmdName in @('ffmpeg.exe', 'ffmpeg')) {
        $cmd = Get-Command -Name $cmdName -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($cmd -and $cmd.Source) {
            $candidates.Add($cmd.Source)
        }
    }

    # 4. Common Windows install folders
    $fixedPaths = @(
        'C:\ffmpeg\bin\ffmpeg.exe',
        'C:\ffmpeg\ffmpeg.exe',
        'D:\ffmpeg\bin\ffmpeg.exe',
        'C:\ProgramData\chocolatey\bin\ffmpeg.exe'
    )
    if ($env:ProgramFiles) {
        $fixedPaths += (Join-Path $env:ProgramFiles 'ffmpeg\bin\ffmpeg.exe')
        $fixedPaths += (Join-Path $env:ProgramFiles 'FFmpeg\bin\ffmpeg.exe')
    }
    if (${env:ProgramFiles(x86)}) {
        $fixedPaths += (Join-Path ${env:ProgramFiles(x86)} 'ffmpeg\bin\ffmpeg.exe')
    }
    if ($env:LOCALAPPDATA) {
        $fixedPaths += (Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Links\ffmpeg.exe')
        $fixedPaths += (Join-Path $env:LOCALAPPDATA 'Programs\ffmpeg\bin\ffmpeg.exe')
    }
    if ($env:USERPROFILE) {
        $fixedPaths += (Join-Path $env:USERPROFILE 'scoop\shims\ffmpeg.exe')
        $fixedPaths += (Join-Path $env:USERPROFILE 'scoop\apps\ffmpeg\current\bin\ffmpeg.exe')
    }
    foreach ($p in $fixedPaths) {
        $candidates.Add($p)
    }

    # Check direct candidates first
    $seen = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)
    foreach ($candidate in $candidates) {
        if ([string]::IsNullOrWhiteSpace($candidate)) { continue }
        if (-not $seen.Add($candidate)) { continue }
        if (Test-Path -LiteralPath $candidate -PathType Leaf) {
            return (Resolve-Path -LiteralPath $candidate).Path
        }
    }

    # 5. Wildcard fallback (WinGet packages / extracted Downloads folder)
    $globPatterns = @()
    if ($env:LOCALAPPDATA) {
        $globPatterns += (Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Packages\Gyan.FFmpeg*\*\bin\ffmpeg.exe')
    }
    if ($env:USERPROFILE) {
        $globPatterns += (Join-Path $env:USERPROFILE 'Downloads\ffmpeg*\bin\ffmpeg.exe')
        $globPatterns += (Join-Path $env:USERPROFILE 'Downloads\ffmpeg*\*\bin\ffmpeg.exe')
    }
    foreach ($pattern in $globPatterns) {
        $match = Get-ChildItem -Path $pattern -File -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($match) {
            return $match.FullName
        }
    }

    return $null
}

# ---------- Helper: Probe NVENC support ----------
function Test-NvencSupport {
    param([string]$FFmpegPath)

    $errLog = [System.IO.Path]::GetTempFileName()
    try {
        $probeArgs = @(
            '-hide_banner', '-y', '-loglevel', 'error',
            '-f', 'lavfi', '-i', 'color=c=black:s=256x256:d=0.1',
            '-c:v', 'h264_nvenc', '-pix_fmt', 'yuv420p',
            '-f', 'null', '-'
        )
        & $FFmpegPath @probeArgs 2> $errLog | Out-Null
        return ($LASTEXITCODE -eq 0)
    } catch {
        return $false
    } finally {
        Remove-Item -LiteralPath $errLog -Force -ErrorAction SilentlyContinue
    }
}

# ---------- Helper: Format bytes & duration ----------
function Format-Bytes {
    param([double]$Bytes)
    if ($Bytes -ge 1GB) { return '{0:N2} GB' -f ($Bytes / 1GB) }
    if ($Bytes -ge 1MB) { return '{0:N2} MB' -f ($Bytes / 1MB) }
    if ($Bytes -ge 1KB) { return '{0:N1} KB' -f ($Bytes / 1KB) }
    return '{0:N0} B' -f $Bytes
}

function Format-Elapsed {
    param([TimeSpan]$Span)
    if ($Span.TotalHours -ge 1) {
        return ('{0:00}:{1:00}:{2:00}' -f [int][Math]::Floor($Span.TotalHours), $Span.Minutes, $Span.Seconds)
    }
    return ('{0:00}:{1:00}.{2:0}' -f $Span.Minutes, $Span.Seconds, [int][Math]::Floor($Span.Milliseconds / 100))
}

# ---------- Helper: Safe unique output path alongside source ----------
function Get-SafeOutputPath {
    param([string]$SourcePath)

    $dir = Split-Path -Parent $SourcePath
    $baseName = [System.IO.Path]::GetFileNameWithoutExtension($SourcePath)
    $candidate = Join-Path $dir ($baseName + '_1080p.mp4')

    $counter = 1
    while (
        ($candidate -ieq $SourcePath) -or
        (Test-Path -LiteralPath $candidate)
    ) {
        $candidate = Join-Path $dir ('{0}_1080p_{1}.mp4' -f $baseName, $counter)
        $counter++
    }
    return $candidate
}

# ---------- Helper: Run ffmpeg with live progress + captured stderr ----------
function Invoke-FFmpegEncode {
    param(
        [string]$FFmpegPath,
        [string]$InputFile,
        [string]$OutputFile,
        [ValidateSet('h264_nvenc', 'libx264')]
        [string]$VideoCodec,
        [ValidateSet('copy', 'aac')]
        [string]$AudioMode
    )

    $errLog = [System.IO.Path]::GetTempFileName()
    $argsList = New-Object System.Collections.Generic.List[string]

    $argsList.Add('-hide_banner')
    $argsList.Add('-y')
    $argsList.Add('-loglevel')
    $argsList.Add('error')
    $argsList.Add('-nostats')
    $argsList.Add('-progress')
    $argsList.Add('pipe:1')
    $argsList.Add('-i')
    $argsList.Add($InputFile)
    $argsList.Add('-vf')
    $argsList.Add('scale=-2:1080:flags=lanczos,setsar=1,format=yuv420p')

    if ($VideoCodec -eq 'h264_nvenc') {
        $argsList.AddRange([string[]]@(
            '-c:v', 'h264_nvenc',
            '-preset', 'p6',
            '-tune', 'hq',
            '-rc', 'vbr',
            '-cq', '18',
            '-b:v', '0',
            '-profile:v', 'high',
            '-pix_fmt', 'yuv420p'
        ))
    } else {
        # High-quality near-lossless / low-CRF CPU fallback
        $argsList.AddRange([string[]]@(
            '-c:v', 'libx264',
            '-preset', 'slow',
            '-crf', '17',
            '-profile:v', 'high',
            '-pix_fmt', 'yuv420p'
        ))
    }

    if ($AudioMode -eq 'copy') {
        $argsList.AddRange([string[]]@('-c:a', 'copy'))
    } else {
        $argsList.AddRange([string[]]@('-c:a', 'aac', '-b:a', '192k', '-ar', '48000'))
    }

    $argsList.AddRange([string[]]@('-movflags', '+faststart', $OutputFile))

    $frame = ''
    $fps = ''
    $outTime = ''
    $speed = ''
    $lastProgressPrint = [DateTime]::MinValue
    $sawProgress = $false
    $exitCode = -1

    try {
        & $FFmpegPath @argsList 2> $errLog | ForEach-Object {
            $line = [string]$_
            if ($line -match '^frame=(.*)$')    { $frame = $Matches[1].Trim() }
            elseif ($line -match '^fps=(.*)$')  { $fps = $Matches[1].Trim() }
            elseif ($line -match '^out_time=(.*)$') {
                $t = $Matches[1].Trim()
                if ($t.Length -ge 8) { $outTime = $t.Substring(0, 8) } else { $outTime = $t }
            }
            elseif ($line -match '^speed=(.*)$') { $speed = $Matches[1].Trim() }
            elseif ($line -match '^progress=(continue|end)$') {
                $now = [DateTime]::UtcNow
                if (($Matches[1] -eq 'end') -or (($now - $lastProgressPrint).TotalMilliseconds -ge 250)) {
                    $status = '  Progress: time={0}  frame={1}  fps={2}  speed={3}' -f $outTime, $frame, $fps, $speed
                    Write-Host ("`r" + $status.PadRight(76)) -NoNewline -ForegroundColor DarkCyan
                    $lastProgressPrint = $now
                    $sawProgress = $true
                }
            }
        }
        $exitCode = $LASTEXITCODE
    } catch {
        $exitCode = 1
        $_ | Out-String | Add-Content -LiteralPath $errLog -ErrorAction SilentlyContinue
    } finally {
        if ($sawProgress) { Write-Host '' }
    }

    $errorText = ''
    if (Test-Path -LiteralPath $errLog) {
        $rawErr = Get-Content -LiteralPath $errLog -Raw -ErrorAction SilentlyContinue
        if ($rawErr) {
            $errorText = $rawErr.Trim()
        }
        Remove-Item -LiteralPath $errLog -Force -ErrorAction SilentlyContinue
    }

    $outputValid = ($exitCode -eq 0) -and (Test-Path -LiteralPath $OutputFile -PathType Leaf) -and ((Get-Item -LiteralPath $OutputFile).Length -gt 0)

    if (-not $outputValid) {
        Remove-Item -LiteralPath $OutputFile -Force -ErrorAction SilentlyContinue
        if (-not $errorText) {
            $errorText = "ffmpeg exited with code $exitCode."
        }
    }

    return [PSCustomObject]@{
        Success = $outputValid
        ExitCode = $exitCode
        Error = $errorText
        VideoCodec = $VideoCodec
        AudioMode = $AudioMode
    }
}

# ---------- Helper: Wait before exit ----------
function Wait-Exit {
    param([int]$Code = 0)
    Write-Host ''
    try {
        [void](Read-Host 'Press Enter to close')
    } catch {
        # Non-interactive host
    }
    exit $Code
}

# ---------- Main ----------
Write-Host '============================================================' -ForegroundColor Cyan
Write-Host '  1080p Lanczos Video Converter (NVENC -> libx264 fallback)' -ForegroundColor White
Write-Host '============================================================' -ForegroundColor Cyan
Write-Host ''

# 1. Locate ffmpeg.exe
$ffmpegPath = Find-FFmpeg
if (-not $ffmpegPath) {
    Write-Host '[ERROR] ffmpeg.exe was NOT found!' -ForegroundColor Red
    Write-Host ''
    Write-Host 'Fix it in ONE of these ways:' -ForegroundColor Yellow
    Write-Host '  1. Place ffmpeg.exe right next to this script.'
    Write-Host '  2. Install via WinGet:  winget install Gyan.FFmpeg'
    Write-Host '  3. Install in C:\ffmpeg\bin\ffmpeg.exe (or add it to PATH).'
    Write-Host ''
    Wait-Exit 1
}

Write-Host "FFmpeg : $ffmpegPath" -ForegroundColor Green

# 2. Collect input files (drag-and-drop args, folders, or interactive prompt)
if (-not $InputPaths -or $InputPaths.Count -eq 0) {
    Write-Host ''
    Write-Host 'No files were dragged onto the script.' -ForegroundColor Yellow
    $manual = Read-Host 'Paste a video file or folder path (or press Enter to exit)'
    if ([string]::IsNullOrWhiteSpace($manual)) {
        exit 0
    }
    $InputPaths = @($manual.Trim('"').Trim())
}

$filesToProcess = New-Object System.Collections.Generic.List[string]
$skippedNotes = New-Object System.Collections.Generic.List[string]
$uniqueFiles = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)

foreach ($raw in $InputPaths) {
    if ([string]::IsNullOrWhiteSpace($raw)) { continue }
    $cleaned = $raw.Trim('"').Trim()

    if (-not (Test-Path -LiteralPath $cleaned)) {
        $skippedNotes.Add("Not found: $cleaned")
        continue
    }

    $item = Get-Item -LiteralPath $cleaned
    if ($item.PSIsContainer) {
        $found = Get-ChildItem -LiteralPath $item.FullName -File -ErrorAction SilentlyContinue |
            Where-Object { $VideoExtensions -contains $_.Extension.ToLowerInvariant() }
        if (-not $found) {
            $skippedNotes.Add("No supported video files in folder: $($item.FullName)")
            continue
        }
        foreach ($f in $found) {
            if ($uniqueFiles.Add($f.FullName)) {
                $filesToProcess.Add($f.FullName)
            }
        }
    } else {
        $ext = $item.Extension.ToLowerInvariant()
        if ($VideoExtensions -notcontains $ext) {
            $skippedNotes.Add("Skipped non-video file: $($item.Name)")
            continue
        }
        if ($uniqueFiles.Add($item.FullName)) {
            $filesToProcess.Add($item.FullName)
        }
    }
}

if ($filesToProcess.Count -eq 0) {
    Write-Host ''
    Write-Host '[ERROR] No valid input videos found to convert.' -ForegroundColor Red
    foreach ($note in $skippedNotes) {
        Write-Host "  - $note" -ForegroundColor DarkYellow
    }
    Wait-Exit 1
}

# 3. Probe NVENC GPU support once
Write-Host 'GPU    : Checking h264_nvenc availability...' -NoNewline -ForegroundColor Gray
$nvencAvailable = Test-NvencSupport -FFmpegPath $ffmpegPath
if ($nvencAvailable) {
    Write-Host "`rGPU    : h264_nvenc available (will try GPU first)   " -ForegroundColor Green
} else {
    Write-Host "`rGPU    : h264_nvenc unavailable (using CPU libx264)   " -ForegroundColor Yellow
}

Write-Host ("Queue  : {0} video(s)" -f $filesToProcess.Count) -ForegroundColor Cyan
Write-Host ''

# 4. Convert batch
$totalTimer = [System.Diagnostics.Stopwatch]::StartNew()
$results = New-Object System.Collections.Generic.List[object]
$index = 0

foreach ($sourceFile in $filesToProcess) {
    $index++
    $fileName = Split-Path -Leaf $sourceFile
    $outputFile = Get-SafeOutputPath -SourcePath $sourceFile
    $outFileName = Split-Path -Leaf $outputFile
    $inSize = (Get-Item -LiteralPath $sourceFile).Length

    Write-Host "[$index/$($filesToProcess.Count)] $fileName" -ForegroundColor White
    Write-Host "  -> Output: $outFileName" -ForegroundColor DarkGray

    $fileTimer = [System.Diagnostics.Stopwatch]::StartNew()

    # Build ordered fallback attempts: GPU (copy -> aac) then CPU (copy -> aac)
    $attempts = @()
    if ($nvencAvailable) {
        $attempts += @{ Video = 'h264_nvenc'; Audio = 'copy' }
        $attempts += @{ Video = 'h264_nvenc'; Audio = 'aac' }
    }
    $attempts += @{ Video = 'libx264'; Audio = 'copy' }
    $attempts += @{ Video = 'libx264'; Audio = 'aac' }

    $finalResult = $null
    $attemptErrors = New-Object System.Collections.Generic.List[string]

    for ($i = 0; $i -lt $attempts.Count; $i++) {
        $attempt = $attempts[$i]
        $label = if ($attempt.Audio -eq 'copy') { "$($attempt.Video) + audio copy" } else { "$($attempt.Video) + AAC 192k" }

        if ($i -eq 0) {
            Write-Host "  Encoding ($label)..." -ForegroundColor Cyan
        } else {
            Write-Host "  Fallback ($label)..." -ForegroundColor Yellow
        }

        $res = Invoke-FFmpegEncode `
            -FFmpegPath $ffmpegPath `
            -InputFile $sourceFile `
            -OutputFile $outputFile `
            -VideoCodec $attempt.Video `
            -AudioMode $attempt.Audio

        if ($res.Success) {
            $finalResult = $res
            break
        } else {
            $shortErr = ($res.Error -replace '\r?\n', ' ').Trim()
            if ($shortErr.Length -gt 220) { $shortErr = $shortErr.Substring(0, 220) + '...' }
            $attemptErrors.Add("[$label] $shortErr")
            $finalResult = $res
        }
    }

    $fileTimer.Stop()

    if ($finalResult -and $finalResult.Success) {
        $outSize = (Get-Item -LiteralPath $outputFile).Length
        $audioLabel = if ($finalResult.AudioMode -eq 'copy') { 'copy' } else { 'aac 192k' }
        Write-Host ("  [OK] {0} | audio: {1} | {2} -> {3} | {4}" -f `
            $finalResult.VideoCodec, $audioLabel, (Format-Bytes $inSize), (Format-Bytes $outSize), (Format-Elapsed $fileTimer.Elapsed)) -ForegroundColor Green

        $results.Add([PSCustomObject]@{
            File = $fileName
            Output = $outFileName
            Success = $true
            Encoder = $finalResult.VideoCodec
            Audio = $audioLabel
            Elapsed = $fileTimer.Elapsed
            Error = ''
        })
    } else {
        Write-Host ("  [FAILED] All attempts failed after {0}" -f (Format-Elapsed $fileTimer.Elapsed)) -ForegroundColor Red
        $results.Add([PSCustomObject]@{
            File = $fileName
            Output = ''
            Success = $false
            Encoder = 'none'
            Audio = 'none'
            Elapsed = $fileTimer.Elapsed
            Error = ($attemptErrors -join ' | ')
        })
    }

    Write-Host ''
}

$totalTimer.Stop()

# 5. Summary
$okCount = @($results | Where-Object { $_.Success }).Count
$failCount = @($results | Where-Object { -not $_.Success }).Count

Write-Host '============================================================' -ForegroundColor Cyan
Write-Host '  SUMMARY' -ForegroundColor White
Write-Host '============================================================' -ForegroundColor Cyan
Write-Host ("  Succeeded : {0}" -f $okCount) -ForegroundColor Green
Write-Host ("  Failed    : {0}" -f $failCount) -ForegroundColor $(if ($failCount -gt 0) { 'Red' } else { 'Gray' })
Write-Host ("  Skipped   : {0}" -f $skippedNotes.Count) -ForegroundColor $(if ($skippedNotes.Count -gt 0) { 'Yellow' } else { 'Gray' })
Write-Host ("  Total Time: {0}" -f (Format-Elapsed $totalTimer.Elapsed)) -ForegroundColor Cyan

if ($skippedNotes.Count -gt 0) {
    Write-Host ''
    Write-Host 'Skipped:' -ForegroundColor Yellow
    foreach ($note in $skippedNotes) {
        Write-Host "  - $note" -ForegroundColor DarkYellow
    }
}

if ($failCount -gt 0) {
    Write-Host ''
    Write-Host 'Errors:' -ForegroundColor Red
    foreach ($item in ($results | Where-Object { -not $_.Success })) {
        Write-Host "  - $($item.File): $($item.Error)" -ForegroundColor Red
    }
}

Wait-Exit $(if ($failCount -gt 0) { 1 } else { 0 })
