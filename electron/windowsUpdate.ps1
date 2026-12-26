$ErrorActionPreference = 'Stop'
$job = Get-Content -LiteralPath $env:CITADELA_UPDATE_JOB -Raw -Encoding UTF8 | ConvertFrom-Json
$failure = Join-Path (Split-Path -LiteralPath $env:CITADELA_UPDATE_JOB) 'failure.txt'
$backup = $null
$replaced = $false
$form = $null

function Show-InstallProgress($message, $percent = -1) {
    if (!$form) { return }
    $caption.Text = $message
    if ($percent -lt 0) { $bar.Style = 'Marquee' }
    else { $bar.Style = 'Continuous'; $bar.Value = $percent }
    [Windows.Forms.Application]::DoEvents()
}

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

    if ($job.visual) {
        try {
            Add-Type -AssemblyName System.Windows.Forms
            Add-Type -AssemblyName System.Drawing
            $form = New-Object Windows.Forms.Form
            $form.Text = 'Updating Citadela Electron'
            $form.ClientSize = [Drawing.Size]::new(390, 105)
            $form.StartPosition = 'CenterScreen'
            $form.FormBorderStyle = 'FixedDialog'
            $form.ControlBox = $false
            $form.BackColor = [Drawing.Color]::FromArgb(238, 248, 247)
            $caption = New-Object Windows.Forms.Label
            $caption.Location = [Drawing.Point]::new(18, 19)
            $caption.Size = [Drawing.Size]::new(354, 28)
            $bar = New-Object Windows.Forms.ProgressBar
            $bar.Location = [Drawing.Point]::new(18, 57)
            $bar.Size = [Drawing.Size]::new(354, 20)
            $form.Controls.Add($caption)
            $form.Controls.Add($bar)
            $form.Show()
            Show-InstallProgress 'Preparing Citadela update'
        } catch { $form = $null }
    }

    if ($job.portable) {
        $launcher = Get-Process -Id $job.parentPid -ErrorAction SilentlyContinue
        if ($launcher -and $launcher.Path -eq $job.target -and !$launcher.WaitForExit(30000)) {
            throw 'The portable launcher is still running.'
        }
        $adjacent = $job.target + '.' + $job.token + '.download'
        $backup = $job.target + '.' + $job.token + '.backup'
        try {
            if ($form) {
                $source = [IO.File]::OpenRead($job.payload)
                try {
                    $dest = [IO.File]::Open($adjacent, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write)
                    try {
                        $chunk = [byte[]]::new(1MB)
                        while (($count = $source.Read($chunk, 0, $chunk.Length)) -gt 0) {
                            $dest.Write($chunk, 0, $count)
                            Show-InstallProgress 'Replacing the portable application' ([int](100 * $source.Position / $source.Length))
                        }
                    } finally { $dest.Dispose() }
                } finally { $source.Dispose() }
            } else { [IO.File]::Copy($job.payload, $adjacent, $false) }
            [IO.File]::Replace($adjacent, $job.target, $backup)
            $replaced = $true
        } finally {
            if ([IO.File]::Exists($adjacent)) { [IO.File]::Delete($adjacent) }
        }
    } else {
        Show-InstallProgress 'Windows is installing the update'
        $installer = Start-Process -FilePath $job.payload -ArgumentList '/S', '--updated' -WindowStyle Hidden -PassThru
        while (!$installer.WaitForExit(250)) {
            if ($form) { [Windows.Forms.Application]::DoEvents() }
        }
        if ($installer.ExitCode -ne 0) { throw "The Windows installer returned exit code $($installer.ExitCode)." }
    }
    if ($backup -and [IO.File]::Exists($backup)) {
        # Retain this copy until the replacement has completed its own integrity check.
        [IO.File]::WriteAllText($job.backupRecord, $backup, [Text.UTF8Encoding]::new($false))
    }
    Show-InstallProgress 'Opening the updated app' 100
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
finally {
    if ($form) { $form.Dispose() }
}

try {
    [IO.File]::Delete($job.payload)
    [IO.File]::Delete($job.ready)
    [IO.File]::Delete($env:CITADELA_UPDATE_JOB)
} catch {
    # Cleanup can be retried after Windows releases the installer file.
}
