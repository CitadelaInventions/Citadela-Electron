$ErrorActionPreference = 'Stop'
$job = Get-Content -LiteralPath $env:CITADELA_UPDATE_JOB -Raw -Encoding UTF8 | ConvertFrom-Json
$failure = Join-Path (Split-Path -LiteralPath $env:CITADELA_UPDATE_JOB) 'failure.txt'
$backup = $null
$replaced = $false

try {
    $current = Get-Process -Id $job.pid
    if ($current.Path -ne $job.processPath) { throw 'The updating process changed.' }
    $stream = [IO.File]::OpenRead($job.payload)
    $hasher = [Security.Cryptography.SHA256]::Create()
    try { $digest = [BitConverter]::ToString($hasher.ComputeHash($stream)).Replace('-', '') }
    finally { $stream.Dispose(); $hasher.Dispose() }
    if ($digest -ne $job.sha256) {
        throw 'The staged update did not pass its final checksum.'
    }
    [IO.File]::WriteAllText($job.ready, '')
    $deadline = (Get-Date).AddSeconds(30)
    while ((Get-Process -Id $job.pid -ErrorAction SilentlyContinue) -and (Get-Date) -lt $deadline) {
        Start-Sleep -Milliseconds 150
    }
    if (Get-Process -Id $job.pid -ErrorAction SilentlyContinue) { throw 'Citadela did not exit for the update.' }

    if ($job.portable) {
        $launcher = Get-Process -Id $job.parentPid -ErrorAction SilentlyContinue
        if ($launcher -and $launcher.Path -eq $job.target -and !$launcher.WaitForExit(30000)) {
            throw 'The portable launcher is still running.'
        }
        $adjacent = $job.target + '.' + $job.token + '.download'
        $backup = $job.target + '.' + $job.token + '.backup'
        [IO.File]::Copy($job.payload, $adjacent, $false)
        try {
            [IO.File]::Replace($adjacent, $job.target, $backup)
            $replaced = $true
        } finally {
            if ([IO.File]::Exists($adjacent)) { [IO.File]::Delete($adjacent) }
        }
    } else {
        $installer = Start-Process -FilePath $job.payload -ArgumentList '/S', '--updated' -WindowStyle Hidden -PassThru
        $installer.WaitForExit()
        if ($installer.ExitCode -ne 0) { throw "The Windows installer returned exit code $($installer.ExitCode)." }
    }
    if ($backup -and [IO.File]::Exists($backup)) {
        # Retain this copy until the replacement has completed its own integrity check.
        [IO.File]::WriteAllText($job.backupRecord, $backup, [Text.UTF8Encoding]::new($false))
    }
    Start-Process -FilePath $job.target | Out-Null
} catch {
    [IO.File]::WriteAllText($failure, $_.Exception.Message, [Text.UTF8Encoding]::new($false))
    if ($replaced -and [IO.File]::Exists($backup)) {
        [IO.File]::Replace($backup, $job.target, ($backup + '.failed'))
    }
    try { [IO.File]::Delete($job.payload) } catch {}
    if ([IO.File]::Exists($job.ready) -and $current.HasExited -and [IO.File]::Exists($job.target)) {
        Start-Process -FilePath $job.target -ArgumentList '--citadela-recover' | Out-Null
    }
    exit 1
}

try {
    [IO.File]::Delete($job.payload)
    [IO.File]::Delete($job.ready)
    [IO.File]::Delete($env:CITADELA_UPDATE_JOB)
} catch {
    # Cleanup can be retried after Windows releases the installer file.
}
