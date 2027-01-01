# Official exxperts one-line installer (Windows PowerShell):
#
#   irm https://raw.githubusercontent.com/EXXETA/exxperts/main/install.ps1 | iex
#
# What it does: downloads the prebuilt release archive for Windows (app +
# vendored Node.js runtime, no Git/Node/npm needed to run it), verifies its
# checksum, starts it once to see that it works here, and only then puts it
# under $env:LOCALAPPDATA\Programs\exxperts. When the archive path
# cannot finish (blocked download, no release yet, ...), it falls back to the
# source install: check prerequisites (Git for Windows with Git
# Bash, Node.js), clone the repo into $HOME\exxperts (override with
# EXXPERTS_DIR), then run `npm install` and `npm run install:global`.
# Re-running the same command updates an existing install either way, and never
# puts an older version over a newer one. The source install takes the newest
# release too, not what main holds since.
#
# Env overrides:
#   EXXPERTS_INSTALL_METHOD  unset: archive first, source fallback.
#                            "source": skip the archive path entirely.
#                            "archive": archive only; fail instead of falling back.
#   EXXPERTS_ARCHIVE_URL     direct archive URL or local file path; skips the
#                            GitHub release lookup.
#   EXXPERTS_SUMS_URL        matching SHA256SUMS.txt URL or local file path
#                            (default: SHA256SUMS.txt next to the archive).
#   EXXPERTS_DIR   source-install directory (default: $HOME\exxperts). Setting
#                  it means "install from this checkout": the archive path is
#                  skipped and the source flow runs as before.
#   EXXPERTS_REPO  clone URL (default: https://github.com/EXXETA/exxperts.git)

$ErrorActionPreference = "Stop"

$script:RepoUrl = if ($env:EXXPERTS_REPO) { $env:EXXPERTS_REPO } else { "https://github.com/EXXETA/exxperts.git" }
$script:ReleasesUrl = "https://github.com/EXXETA/exxperts/releases"
$script:PkgName = "@exxeta/exxperts-app"

# Somebody watching a window sees the steps drawn: one line each, with a sign that
# moves while it lasts and a tick once it is done. Everywhere else (a log, a pipe,
# CI) each step is a plain line that begins with [exxperts]. install.sh does the
# same. No sign is written out below: Windows PowerShell reads a file without a
# byte order mark in the computer's own old encoding.
$script:Drawn = $false
try { $script:Drawn = $Host.Name -eq "ConsoleHost" -and -not [Console]::IsOutputRedirected -and -not $env:CI -and [Console]::WindowWidth -gt 20 } catch {}
$script:Tick = [string][char]0x221A
$script:Cross = "x"
$script:Turns = "-", "\", "|", "/"
if ($env:WT_SESSION) {
    $script:Tick = [string][char]0x2713
    $script:Cross = [string][char]0x2717
    $script:Turns = 0x280B, 0x2819, 0x2839, 0x2838, 0x283C, 0x2834, 0x2826, 0x2827, 0x2807, 0x280F | ForEach-Object { [string][char]$_ }
}
$script:Turn = 0
$script:StepWords = ""
$script:StepWidth = 0
$script:Told = $false

function Write-Part([string]$Text, [string]$Colour = "") {
    if (-not $Colour -or $env:NO_COLOR) { Write-Host $Text -NoNewline }
    elseif ($Colour -eq "Lilac") {
        # The app's lilac where the window has that many colours.
        if ($Host.UI.PSObject.Properties["SupportsVirtualTerminal"] -and $Host.UI.SupportsVirtualTerminal) {
            $escape = [char]27
            Write-Host "$escape[38;2;140;165;255m$Text$escape[0m" -NoNewline
        }
        else { Write-Host $Text -NoNewline -ForegroundColor Cyan }
    }
    else { Write-Host $Text -NoNewline -ForegroundColor $Colour }
}
function Clear-Step {
    if ($script:StepWidth) { Write-Host ("`r" + (" " * $script:StepWidth) + "`r") -NoNewline }
    $script:StepWidth = 0
}
function Write-Step([string]$Sign, [string]$Colour, [string]$Behind = "") {
    # Written over what stands there, not cleared first: that would flicker.
    $width = 4 + $script:StepWords.Length
    Write-Host "`r  " -NoNewline
    Write-Part $Sign $Colour
    Write-Host (" " + $script:StepWords) -NoNewline
    if ($Behind) { Write-Part "  $Behind" "DarkGray"; $width += 2 + $Behind.Length }
    if ($script:StepWidth -gt $width) { Write-Host (" " * ($script:StepWidth - $width)) -NoNewline }
    $script:StepWidth = $width
}
# Under the steps, set in and folded to the window.
function Write-Under([string]$Text, [string]$Sign = "") {
    $wide = [Math]::Max(34, [Math]::Min(94, [Console]::WindowWidth - 6))
    foreach ($line in $Text -split "`r?`n") {
        $rest = $line.TrimEnd()
        do {
            $cut = $rest.Length
            if ($cut -gt $wide) {
                $cut = $rest.LastIndexOf(" ", $wide)
                if ($cut -lt 1 -or -not $rest.Substring(0, $cut).Trim()) { $cut = $wide }
            }
            if ($Sign) { Write-Host "  " -NoNewline; Write-Part $Sign "Red"; Write-Host " " -NoNewline; $Sign = "" }
            else { Write-Host "    " -NoNewline }
            Write-Host $rest.Substring(0, $cut)
            $rest = $rest.Substring($cut)
            if ($cut -lt $wide -or $rest.StartsWith(" ")) { $rest = $rest.TrimStart() }
        } while ($rest)
    }
}

function Say([string]$Message) {
    if (-not $script:Drawn) { Write-Host "[exxperts] $Message"; return }
    Clear-Step
    Write-Under $Message
    if ($script:StepWords) { Write-Step "." "DarkGray" }
}
# A step begins: the words drawn, and the ones a log has.
function Start-Step([string]$Words, [string]$Plain = "") {
    if (-not $script:Drawn) { if ($Plain) { Say $Plain }; return }
    $script:StepWords = $Words
    Write-Step "." "DarkGray"
}
function Complete-Step([string]$Words, [string]$Behind = "", [string]$Plain = "") {
    if (-not $script:Drawn) { if ($Plain) { Say $Plain }; return }
    $script:StepWords = $Words
    Write-Step $script:Tick "Green" $Behind
    Write-Host ""
    $script:StepWords = ""
    $script:StepWidth = 0
}
function Stop-Step {
    if (-not $script:Drawn -or -not $script:StepWords) { return }
    Write-Step $script:Cross "Red"
    Write-Host ""
    $script:StepWords = ""
    $script:StepWidth = 0
}
function Step-Sign([string]$Behind = "") {
    Write-Step $script:Turns[$script:Turn % $script:Turns.Count] "Lilac" $Behind
    $script:Turn++
}
function Show-Cursor([bool]$Shown) { try { [Console]::CursorVisible = $Shown } catch {} }

# Runs a program and returns how it ended. Where the steps are drawn, the sign
# keeps moving meanwhile, and what the program wrote is shown only when it failed.
function Invoke-During([string]$File, [string[]]$Arguments) {
    if (-not $script:Drawn) {
        # Out-Host: whatever it says would else be part of this function's answer.
        & $File @Arguments | Out-Host
        return $LASTEXITCODE
    }
    $start = New-Object System.Diagnostics.ProcessStartInfo
    $start.FileName = $File
    $start.Arguments = ($Arguments | ForEach-Object { '"' + $_ + '"' }) -join " "
    $start.UseShellExecute = $false
    $start.RedirectStandardOutput = $true
    $start.RedirectStandardError = $true
    $start.StandardOutputEncoding = [System.Text.Encoding]::UTF8
    $start.StandardErrorEncoding = [System.Text.Encoding]::UTF8
    $process = [System.Diagnostics.Process]::Start($start)
    try {
        $said = $process.StandardOutput.ReadToEndAsync(), $process.StandardError.ReadToEndAsync()
        Show-Cursor $false
        while (-not $process.WaitForExit(100)) { Step-Sign }
        if ($process.ExitCode -ne 0) {
            Stop-Step
            $text = (($said | ForEach-Object { $_.Result }) -join "`n" -split "`r?`n" | Where-Object { $_ -notlike "?exxperts? still starting*" }) -join "`n"
            if ($text.Trim()) { Write-Under $text.Trim() }
        }
        return $process.ExitCode
    }
    finally {
        Show-Cursor $true
        # Ctrl+C reached it too, and it may still have something to end.
        if (-not $process.HasExited -and -not $process.WaitForExit(12000)) { try { $process.Kill() } catch {} }
        $process.Dispose()
    }
}
# After a failed step, from the clone in $Dir: every check, each failed one
# with its fix.
function Show-WhatsWrong([string]$Dir) {
    Write-Host ""
    try { & node (Join-Path $Dir "scripts/check-install.mjs") | Out-Host } catch { }
    Write-Host ""
}
function Fail([string]$Message) {
    if ($script:Drawn) {
        Clear-Step
        $script:StepWords = ""
        Write-Host ""
        Write-Under $Message $script:Cross
        Write-Host ""
        $script:Told = $true
        throw "exxperts install failed (see the message above)"
    }
    foreach ($line in $Message -split "`n") { Write-Host "[exxperts] $line" -ForegroundColor Red }
    # throw, not exit: under `irm | iex` an exit would close the user's
    # PowerShell window and take the message above with it.
    throw "exxperts install failed (see the message above)"
}

function Test-ExxpertsClone([string]$Dir) {
    $pkg = Join-Path $Dir "package.json"
    if (-not (Test-Path $pkg)) { return $false }
    return (Get-Content $pkg -Raw) -match [regex]::Escape("`"name`": `"$script:PkgName`"")
}

function Test-Prerequisites {
    if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
        # Git is often installed but invisible to PowerShell: Git for Windows
        # set up without the "Git from the command line" option never lands on
        # PATH. Probe the standard install roots (machine-wide and per-user)
        # and use a found git for this session instead of demanding a reinstall.
        $gitCmdDirs = @()
        if ($env:ProgramFiles) { $gitCmdDirs += (Join-Path $env:ProgramFiles "Git\cmd") }
        if (${env:ProgramFiles(x86)}) { $gitCmdDirs += (Join-Path ${env:ProgramFiles(x86)} "Git\cmd") }
        if ($env:LOCALAPPDATA) { $gitCmdDirs += (Join-Path $env:LOCALAPPDATA "Programs\Git\cmd") }
        $foundGitDir = $gitCmdDirs | Where-Object { Test-Path (Join-Path $_ "git.exe") } | Select-Object -First 1
        if ($foundGitDir) {
            Say "git is installed at $foundGitDir but not on your PATH; using it for this install."
            Say "To make git available everywhere, reinstall Git for Windows keeping the default"
            Say "option 'Git from the command line and also from 3rd-party software'."
            $env:PATH = "$foundGitDir;$env:PATH"
        }
        else {
            Fail ("git is not installed. Install Git for Windows 2.40 or newer from https://gitforwindows.org,`n" +
                "then re-run this command. No admin rights? Run its installer anyway: it offers an`n" +
                "install just for your user account.")
        }
    }
    # The agent's shell tool runs commands through Git Bash; Git for Windows
    # provides it. bash.exe is deliberately NOT on PATH under Git's recommended
    # setup, and no-admin (per-user) installs live under AppData, not Program
    # Files - so derive bash from git's own location first, then fall back to
    # PATH and both machine-wide and per-user standard locations.
    $bashNearGit = $false
    $gitCommand = Get-Command git -ErrorAction SilentlyContinue
    if ($gitCommand -and $gitCommand.Source) {
        # <install root>\cmd\git.exe -> <install root>\bin\bash.exe
        $gitRoot = Split-Path -Parent (Split-Path -Parent $gitCommand.Source)
        if ($gitRoot) {
            $bashNearGit = Test-Path (Join-Path $gitRoot "bin\bash.exe")
        }
    }
    $bashOnPath = Get-Command bash.exe -ErrorAction SilentlyContinue
    $bashStandard = Test-Path "C:\Program Files\Git\bin\bash.exe"
    if (-not $bashStandard -and $env:LOCALAPPDATA) {
        $bashStandard = Test-Path (Join-Path $env:LOCALAPPDATA "Programs\Git\bin\bash.exe")
    }
    if (-not $bashNearGit -and -not $bashOnPath -and -not $bashStandard) {
        Fail "Git Bash (bash.exe) was not found. exxperts needs Git for Windows 2.40 or newer, which includes it. Install it from https://gitforwindows.org, then re-run this command."
    }
    if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
        Fail ("Node.js is not installed. Install Node.js 20.19 or newer from https://nodejs.org, then`n" +
            "re-run this command. No admin rights? The ZIP download from nodejs.org needs none:`n" +
            "unpack it into a folder you own and add that folder to your PATH.")
    }
    # npm.cmd, deliberately: plain `npm` resolves to npm's .ps1 shim, which the
    # default Windows execution policy (Restricted) refuses to run. The .cmd
    # shim works under every policy. Same for every npm call below.
    if (-not (Get-Command npm.cmd -ErrorAction SilentlyContinue)) {
        Fail "npm is not installed. It normally ships with Node.js; reinstall Node.js from https://nodejs.org, then re-run this command."
    }

    $nodeVersionRaw = (& node --version).Trim()
    $nodeVersion = [version]($nodeVersionRaw.TrimStart("v"))
    if ($nodeVersion -lt [version]"20.19.0") {
        Fail "Node.js $nodeVersionRaw is too old; exxperts needs Node.js 20.19 or newer. Update it from https://nodejs.org, then re-run this command."
    }

    # npm 12 refuses to run on Node versions outside its own engines range
    # (^22.22.2 || ^24.15.0 || >=26). Catch that mismatch here, before minutes
    # of cloning and building, instead of letting npm hard-fail mid-install.
    $npmVersion = (& npm.cmd --version).Trim()
    $npmMajor = [int]($npmVersion.Split(".")[0])
    if ($npmMajor -ge 12) {
        $nodeOk = ($nodeVersion.Major -ge 26) -or
            ($nodeVersion.Major -eq 24 -and $nodeVersion -ge [version]"24.15.0") -or
            ($nodeVersion.Major -eq 22 -and $nodeVersion -ge [version]"22.22.2")
        if (-not $nodeOk) {
            Fail "You have npm $npmVersion, which requires Node.js 22.22.2+, 24.15.0+ (within 24.x), or 26+, but Node.js $nodeVersionRaw is installed. Update Node.js from https://nodejs.org, then re-run this command."
        }
    }
}

# Fail early, with a plain-language message, when the network cannot reach the
# repo host at all (offline, DNS broken, firewall). Invoke-WebRequest uses the
# system (WinINET) proxy, so a working corporate proxy setup passes this probe;
# an HTTP error status still proves the host is reachable.
function Test-Network {
    $repoHost = ([uri]$script:RepoUrl).Host
    if (-not $repoHost) { return }
    $reachable = $false
    try {
        Invoke-WebRequest -Uri "https://$repoHost" -Method Head -UseBasicParsing -TimeoutSec 20 *> $null
        $reachable = $true
    }
    catch {
        # A response object means the host answered (e.g. 403/405 on HEAD).
        if ($_.Exception.PSObject.Properties["Response"] -and $_.Exception.Response) { $reachable = $true }
    }
    if (-not $reachable) {
        $proxyState = "no proxy variables are set"
        if ($env:HTTPS_PROXY) { $proxyState = "HTTPS_PROXY is set to '$($env:HTTPS_PROXY)'" }
        Fail ("cannot reach https://$repoHost, so the install cannot download anything.`n" +
            "Check your internet connection. If this network needs a proxy, set it first`n" +
            "(currently $proxyState), then re-run this command.")
    }
}

# A fresh install writes roughly 3 GB: the clone with node_modules, the npm
# cache, and a second copy under the global npm prefix. Say so up front
# instead of letting npm die minutes in with a confusing ENOSPC or a locked-
# file error that looks like something else.
function Test-DiskSpace([string]$Dir) {
    try {
        $qualifier = Split-Path -Qualifier $Dir
        if (-not $qualifier) { $qualifier = Split-Path -Qualifier $HOME }
        $free = (Get-PSDrive -Name $qualifier.TrimEnd(":")).Free
    }
    catch { return }
    if ($null -eq $free) { return }
    $freeGB = [math]::Round($free / 1GB, 1)
    if ($free -lt 1GB) {
        Fail ("not enough free disk space: $freeGB GB available where $Dir lives,`n" +
            "but a fresh install needs about 3 GB (clone, build, npm cache, installed copy).`n" +
            "Free up some space, then re-run this command.")
    }
    if ($free -lt 4GB) {
        Say "heads up: only $freeGB GB free where $Dir lives; a fresh install uses about 3 GB."
    }
}

# Runs git purely for its exit code, immune to the two ways PowerShell turns an
# ordinary native-command failure into a TERMINATING error under
# $ErrorActionPreference = "Stop":
#   - stderr that is redirected (anywhere, including $null) comes back as a
#     NativeCommandError record instead of plain text, and
#   - PowerShell 7.3+ rethrows a non-zero exit code when
#     $PSNativeCommandUseErrorActionPreference is enabled.
# Both assignments below are function-scoped: they shadow the script values for
# this call only and vanish when it returns. On Windows PowerShell 5.1 the
# second name simply does not exist, and assigning it is harmless.
# Without this, probing a detached HEAD for an upstream branch killed the
# installer on the very line meant to tolerate it (git says "fatal: HEAD does
# not point to a branch" on stderr) — which is exactly what a CI checkout is.
function Test-GitSucceeds([string[]]$GitArgs) {
    $ErrorActionPreference = "Continue"
    $PSNativeCommandUseErrorActionPreference = $false
    & git @GitArgs 2>&1 | Out-Null
    return $LASTEXITCODE -eq 0
}

# The newest release's tag, for a clone that comes from the public repository: main can be ahead of it with work nobody
# has been given yet. Nothing for a fork or another branch, which is taken as it stands.
function Get-ReleaseTag([string]$Dir) {
    $ErrorActionPreference = "Continue"
    $PSNativeCommandUseErrorActionPreference = $false
    if ("$(& git -C $Dir config --get remote.origin.url)".Trim() -notmatch '[/:]EXXETA/exxperts(\.git)?$') { return "" }
    if ("$(& git -C $Dir symbolic-ref --quiet --short HEAD)".Trim() -ne "main") { return "" }
    Test-GitSucceeds @("-C", $Dir, "fetch", "--quiet", "--tags", "origin") | Out-Null
    try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
        $request = [System.Net.WebRequest]::Create("$($script:ReleasesUrl)/latest")
        $request.Method = "HEAD"
        $request.UserAgent = "exxperts-installer"
        $request.Timeout = 30000
        $response = $request.GetResponse()
        $at = $response.ResponseUri.AbsoluteUri
        $response.Close()
        if ($at -match '/releases/tag/(v[0-9][0-9A-Za-z.]*)$') { return $Matches[1] }
    }
    catch {}
    return "$(@(& git -C $Dir tag --list "v[0-9]*" --sort=-v:refname) | Where-Object { $_ -notlike "*-*" } | Select-Object -First 1)"
}

# Bring an existing clone up to date. Skips quietly when the clone has no
# upstream branch to pull from (e.g. a CI checkout on a detached commit).
function Update-Clone([string]$Dir) {
    if (-not (Test-GitSucceeds @("-C", $Dir, "rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"))) {
        Say "no upstream branch configured in $Dir; skipping the update pull."
        return
    }
    Say "updating existing clone in $Dir ..."
    $tag = Get-ReleaseTag $Dir
    # A clone that is ahead of the release already stays where it is.
    if ($tag) { & git -C $Dir merge --ff-only $tag } else { & git -C $Dir pull --ff-only }
    if ($LASTEXITCODE -ne 0) {
        Fail ("could not update ${Dir}: the clone has local changes or has diverged from the remote.`n" +
            "Either commit/stash your changes and run 'git pull' there yourself,`n" +
            "or install into a fresh directory: set EXXPERTS_DIR to another path and re-run this command.`n" +
            "This installer never overwrites local work.")
    }
}

function Resolve-InstallDir {
    # Running from inside an exxperts clone (e.g. re-running the installer from
    # the install directory) reuses that clone.
    if (Test-ExxpertsClone (Get-Location).Path) { return (Get-Location).Path }
    if ($env:EXXPERTS_DIR) { return $env:EXXPERTS_DIR }
    return (Join-Path $HOME "exxperts")
}

# ---------------------------------------------------------------------------
# Archive install: the fast path. Downloads the prebuilt win-x64 release
# archive (app + vendored Node.js runtime), verifies its sha256 against the
# release's SHA256SUMS.txt, and unpacks it under
# $env:LOCALAPPDATA\Programs\exxperts. Running the app this way needs no Git,
# Node.js, or npm. Anything that stops this path makes the installer fall back
# to the source install below; EXXPERTS_INSTALL_METHOD=archive turns that
# fallback into a hard failure. The install never writes to $HOME\.exxperts:
# that is user state (rooms, memory, logins) and belongs to the app.
# ---------------------------------------------------------------------------

$script:ReleasesApiUrl = "https://api.github.com/repos/EXXETA/exxperts/releases?per_page=15"
$script:ArchiveFailReason = ""

# Turns a user-supplied local path (possibly relative or bare, e.g.
# "exxperts.zip") into an absolute one, or $null when it cannot. Everything is
# guarded: a malformed override must become the contract fallback, never a raw
# terminating error.
function Resolve-LocalArchivePath([string]$RawPath) {
    try {
        $resolved = $RawPath
        if (-not [System.IO.Path]::IsPathRooted($resolved)) {
            $resolved = Join-Path (Get-Location).Path $resolved
        }
        if (-not (Test-Path -LiteralPath $resolved)) { return $null }
        return (Get-Item -LiteralPath $resolved).FullName
    }
    catch { return $null }
}

function Get-ArchiveSource {
    # Returns @{ Archive = <url or path>; Sums = <url or path> }, or $null with
    # $script:ArchiveFailReason set.
    if ($env:EXXPERTS_ARCHIVE_URL) {
        try {
            $archive = $env:EXXPERTS_ARCHIVE_URL
            if ($archive -notmatch '^https?://') {
                $archive = Resolve-LocalArchivePath $archive
                if (-not $archive) {
                    $script:ArchiveFailReason = "EXXPERTS_ARCHIVE_URL points at a local file that does not exist: $($env:EXXPERTS_ARCHIVE_URL)"
                    return $null
                }
            }
            $sums = $env:EXXPERTS_SUMS_URL
            if (-not $sums) {
                if ($archive -match '^https?://') {
                    $sums = $archive -replace '/[^/]+$', '/SHA256SUMS.txt'
                }
                else {
                    $sums = Join-Path (Split-Path -Parent $archive) "SHA256SUMS.txt"
                }
            }
            return @{ Archive = $archive; Sums = $sums }
        }
        catch {
            $script:ArchiveFailReason = "could not resolve EXXPERTS_ARCHIVE_URL ($($env:EXXPERTS_ARCHIVE_URL))"
            return $null
        }
    }
    try {
        $releases = Invoke-RestMethod -Uri $script:ReleasesApiUrl -UseBasicParsing -TimeoutSec 60
    }
    catch {
        $script:ArchiveFailReason = "could not query the GitHub releases API"
        return $null
    }
    # The API returns releases newest first; take the newest one that ships a
    # win-x64 archive (prereleases included, deliberately, while the archive
    # channel is in beta) and derive SHA256SUMS.txt as its sibling, exactly
    # like install.sh. A release missing the sums file surfaces later as the
    # distinct "could not download the checksum file" fallback reason.
    foreach ($release in @($releases)) {
        $asset = @($release.assets) | Where-Object { $_.name -like "exxperts-[0-9]*-win-x64.zip" } | Select-Object -First 1
        if (-not $asset) { continue }
        $sums = $asset.browser_download_url -replace '/[^/]+$', '/SHA256SUMS.txt'
        return @{ Archive = $asset.browser_download_url; Sums = $sums; Size = [long]$asset.size }
    }
    $script:ArchiveFailReason = "no published release has a win-x64 archive yet"
    return $null
}

function Get-Megabytes([long]$Have, [long]$Size = 0) {
    $have = [Math]::Floor($Have / 1000000)
    if ($Size -gt 0) { return "$have of $([Math]::Floor($Size / 1000000)) MB" }
    return "$have MB"
}

# Downloads piece by piece, so that the step can say how far it is.
function Receive-WithProgress([string]$Source, [string]$Dest, [long]$Size) {
    $request = [System.Net.WebRequest]::Create($Source)
    $request.UserAgent = "exxperts-installer"
    $request.Timeout = 60000
    $request.ReadWriteTimeout = 60000
    $response = $request.GetResponse()
    try {
        if ($Size -le 0) { $Size = $response.ContentLength }
        $from = $response.GetResponseStream()
        $to = [System.IO.File]::Create($Dest)
        try {
            $piece = New-Object byte[] 262144
            $have = [long]0
            $since = [System.Diagnostics.Stopwatch]::StartNew()
            Show-Cursor $false
            Step-Sign (Get-Megabytes 0 $Size)
            while (($read = $from.Read($piece, 0, $piece.Length)) -gt 0) {
                $to.Write($piece, 0, $read)
                $have += $read
                if ($since.ElapsedMilliseconds -ge 100) { Step-Sign (Get-Megabytes $have $Size); $since.Restart() }
            }
            if ($response.ContentLength -gt 0 -and $have -ne $response.ContentLength) { throw "the connection ended too early" }
        }
        finally { $to.Dispose(); $from.Dispose(); Show-Cursor $true }
    }
    finally { $response.Close() }
}

# Fetches <Source> (an https URL, or a local file path mostly for CI and
# air-gapped installs via EXXPERTS_ARCHIVE_URL) to <Dest>.
function Get-ArchiveFile([string]$Source, [string]$Dest, [long]$Size = 0) {
    if ($Source -notmatch '^https?://') {
        try {
            if (-not (Test-Path -LiteralPath $Source)) {
                Say "file not found: $Source"
                return $false
            }
            Copy-Item -LiteralPath $Source -Destination $Dest -Force
            return $true
        }
        catch {
            Say "could not copy ${Source}: $($_.Exception.Message)"
            return $false
        }
    }
    # $ProgressPreference: Windows PowerShell 5.1 repaints the progress bar per
    # chunk, slowing large -OutFile downloads by an order of magnitude. Scoped
    # here and restored below.
    $oldProgress = $ProgressPreference
    $ProgressPreference = "SilentlyContinue"
    try {
        try {
            if ($script:Drawn) { Receive-WithProgress $Source $Dest $Size }
            else { Invoke-WebRequest -Uri $Source -OutFile $Dest -UseBasicParsing }
        }
        catch {
            Say "download failed once ($($_.Exception.Message)); retrying ..."
            Invoke-WebRequest -Uri $Source -OutFile $Dest -UseBasicParsing
        }
        return $true
    }
    catch {
        Stop-Step
        Say "download failed: $Source"
        Say ("  " + $_.Exception.Message)
        Say "If the error above mentions an SSL/TLS certificate, your company network inspects"
        Say "TLS: ask IT for the corporate root certificate and import it into the Windows"
        Say "certificate store (certmgr.msc, 'Trusted Root Certification Authorities');"
        Say "Invoke-WebRequest trusts the system store."
        return $false
    }
    finally {
        $ProgressPreference = $oldProgress
    }
}

# sha256 of a file via raw .NET, deliberately NOT Get-FileHash: that cmdlet
# lives in a script module which the default Restricted execution policy
# blocks from autoloading, so it would die raw on exactly the machines this
# installer targets. Assembly and type access are not gated by the policy.
function Get-Sha256([string]$Path) {
    $stream = [System.IO.File]::OpenRead($Path)
    try {
        $sha = [System.Security.Cryptography.SHA256]::Create()
        try {
            return ([System.BitConverter]::ToString($sha.ComputeHash($stream)) -replace "-", "").ToLowerInvariant()
        }
        finally { $sha.Dispose() }
    }
    finally { $stream.Dispose() }
}

# Zip extraction without Expand-Archive (script module, blocked under the
# Restricted policy, same story as Get-FileHash). Prefers the stock
# System32 tar.exe (ships with Windows 10 1803+ and handles zip), falls back
# to .NET's ZipFile. Throws on failure; the caller turns that into the
# contract fallback.
function Expand-ZipArchive([string]$ZipPath, [string]$Dest) {
    $sysDir = [Environment]::GetFolderPath([Environment+SpecialFolder]::System)
    if ($sysDir) {
        $tarExe = Join-Path $sysDir "tar.exe"
        if (Test-Path -LiteralPath $tarExe) {
            if ((Invoke-During $tarExe @("-xf", $ZipPath, "-C", $Dest)) -eq 0) { return }
            Say "tar.exe could not extract the archive; trying the built-in .NET extraction ..."
        }
    }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [System.IO.Compression.ZipFile]::ExtractToDirectory($ZipPath, $Dest)
}

# Prepends $Dir to the USER Path (persisted) and to this session's PATH, both
# only when not already present. Prepend, not append: %APPDATA%\npm usually
# precedes any new entry, and an appended dir would lose to a stale npm
# 'exxperts' shim in every NEW terminal. Returns $true when $Dir is (now) on
# the persisted user Path, $false when persisting failed.
function Add-DirToUserPath([string]$Dir) {
    $normalized = $Dir.TrimEnd("\")
    $persisted = $false
    try {
        # Raw registry access instead of [Environment]::Get/SetEnvironmentVariable:
        # the Environment API expands %VAR% references on read and writes plain
        # REG_SZ back, permanently corrupting entries like %OneDrive%\bin.
        # DoNotExpandEnvironmentNames plus preserving the value kind keeps the
        # user's Path byte-for-byte except for the one prepended entry.
        $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey("Environment", $true)
        if (-not $key) { throw "HKCU\Environment is not available" }
        try {
            $kind = [Microsoft.Win32.RegistryValueKind]::ExpandString
            $userPath = ""
            if ($key.GetValueNames() -contains "Path") {
                $userPath = [string]$key.GetValue("Path", "", [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
                $existingKind = $key.GetValueKind("Path")
                if ($existingKind -eq [Microsoft.Win32.RegistryValueKind]::String -or
                    $existingKind -eq [Microsoft.Win32.RegistryValueKind]::ExpandString) {
                    $kind = $existingKind
                }
            }
            $present = $false
            foreach ($entry in ($userPath -split ";")) {
                if ($entry.Trim().TrimEnd("\") -ieq $normalized) { $present = $true; break }
            }
            if ($present) {
                $persisted = $true
            }
            else {
                $newPath = if ($userPath.Trim()) { $Dir + ";" + $userPath.TrimStart(";") } else { $Dir }
                $key.SetValue("Path", $newPath, $kind)
                $persisted = $true
                if ($script:Drawn) { Complete-Step "Every new terminal knows the exxperts command" }
                else { Say "added $Dir to the front of your user PATH; new terminals pick it up automatically." }
            }
        }
        finally { $key.Dispose() }
    }
    catch {
        Say "warning: could not persist $Dir to your user PATH ($($_.Exception.Message))."
        Say "Add it yourself (Settings > System > About > Advanced system settings >"
        Say "Environment Variables > User > Path), then open a new terminal."
    }
    $sessionPresent = $false
    foreach ($entry in ($env:Path -split ";")) {
        if ($entry.Trim().TrimEnd("\") -ieq $normalized) { $sessionPresent = $true; break }
    }
    # Prepend for this session so the new command wins over any stale npm shim.
    if (-not $sessionPresent) { $env:Path = "$Dir;$env:Path" }
    return $persisted
}

# Deletes leftover npm 'exxperts' shim files from $BinDir, best effort. npm's
# global bin dir on Windows is the prefix dir itself (usually %APPDATA%\npm).
function Remove-StaleNpmShims([string]$BinDir) {
    foreach ($name in @("exxperts.cmd", "exxperts.ps1", "exxperts")) {
        $shim = Join-Path $BinDir $name
        if (Test-Path -LiteralPath $shim) {
            try {
                Remove-Item -LiteralPath $shim -Force
                Say "removed stale npm shim $shim"
            }
            catch {
                Say "warning: could not remove the stale npm shim $shim."
                Say "Delete it yourself, or it will keep shadowing the new 'exxperts' in new terminals."
            }
        }
    }
}

# After a verified install: carry settings (.env) over from the old npm-based
# global install or the old clone, then remove the old install so a stale
# 'exxperts' shim earlier on PATH cannot shadow the new command. Best effort;
# a failure here never fails the install. Every skip prints a warning naming
# the shim dir: a silently kept shim in %APPDATA%\npm would win over the new
# command in every new terminal. With -PathReady:$false (the new bin dir could
# not be persisted to the user Path) the old install is deliberately kept, so
# the user is never left without a resolvable 'exxperts'.
function Remove-OldNpmInstall([string]$NewTree, [bool]$PathReady) {
    $npmBinDir = if ($env:APPDATA) { Join-Path $env:APPDATA "npm" } else { "" }
    if (-not (Get-Command npm.cmd -ErrorAction SilentlyContinue)) {
        if ($npmBinDir -and (Test-Path -LiteralPath (Join-Path $npmBinDir "exxperts.cmd")) -and $PathReady) {
            Say "npm is not available, but old 'exxperts' shims exist in $npmBinDir; removing them."
            Remove-StaleNpmShims $npmBinDir
        }
        return
    }
    $prefix = ""
    # 'npm prefix -g', not 'npm config get prefix': npm 11.11+ refuses to
    # print protected config values that were set via the environment.
    try { $prefix = (& npm.cmd prefix -g | Out-String).Trim() } catch {}
    if (-not $prefix) {
        Say "warning: could not determine npm's global prefix, so an old npm-based 'exxperts'"
        Say "cannot be cleaned up. If new terminals still run an old version, delete the"
        Say "exxperts shims (exxperts.cmd, exxperts.ps1, exxperts) in $npmBinDir yourself."
        if ($npmBinDir -and $PathReady) { Remove-StaleNpmShims $npmBinDir }
        return
    }
    $binDir = $prefix
    $installedRoot = Join-Path $prefix ("node_modules\" + ($script:PkgName -replace "/", "\"))
    $altInstalledRoot = Join-Path $prefix ("lib\node_modules\" + ($script:PkgName -replace "/", "\"))
    $oldRoot = ""
    if (Test-Path -LiteralPath $installedRoot) { $oldRoot = $installedRoot }
    elseif (Test-Path -LiteralPath $altInstalledRoot) { $oldRoot = $altInstalledRoot }

    # Inherit settings BEFORE the uninstall deletes the old copy: prefer the
    # old global install's .env, else the clone's. Never overwrite an existing
    # new app\.env.
    $newEnv = Join-Path $NewTree "app\.env"
    if (-not (Test-Path -LiteralPath $newEnv)) {
        $envSrc = ""
        if ($oldRoot -and (Test-Path -LiteralPath (Join-Path $oldRoot ".env"))) {
            $envSrc = Join-Path $oldRoot ".env"
        }
        elseif ((Test-ExxpertsClone (Join-Path $HOME "exxperts")) -and (Test-Path -LiteralPath (Join-Path $HOME "exxperts\.env"))) {
            $envSrc = Join-Path $HOME "exxperts\.env"
        }
        if ($envSrc) {
            try {
                Copy-Item -LiteralPath $envSrc -Destination $newEnv
                Say "carried your settings forward: copied $envSrc to $newEnv."
            }
            catch {}
        }
    }

    if (-not $oldRoot) {
        # Package dir gone but shim files can survive a broken uninstall and
        # keep shadowing the new command.
        if ((Test-Path -LiteralPath (Join-Path $binDir "exxperts.cmd")) -or
            (Test-Path -LiteralPath (Join-Path $binDir "exxperts.ps1")) -or
            (Test-Path -LiteralPath (Join-Path $binDir "exxperts"))) {
            if ($PathReady) {
                Say "found stale 'exxperts' shims in $binDir without their package; removing them."
                Remove-StaleNpmShims $binDir
            }
            else {
                Say "warning: old 'exxperts' shims exist in $binDir but were kept, because the new"
                Say "install dir could not be added to your user Path. Fix the Path first (see above),"
                Say "then re-run this install command."
            }
        }
        return
    }
    if (-not $PathReady) {
        Say "IMPORTANT: the new install dir could not be added to your user Path, so removing"
        Say "the old npm-based install now would leave you with NO working 'exxperts' command"
        Say "in new terminals. The old install in $binDir was kept for now."
        Say "Add the new dir to your Path (see above), then re-run this install command;"
        Say "it will then remove the old npm-based install."
        return
    }
    Say "removing the old npm-based global install ..."
    & npm.cmd uninstall -g $script:PkgName
    if ($LASTEXITCODE -ne 0) {
        Say "warning: could not remove the old npm global install of $script:PkgName."
        Say "Run 'npm uninstall -g $script:PkgName' yourself when convenient. Its stale shims in"
        Say "$binDir are removed now so they cannot shadow the new 'exxperts' command:"
        Remove-StaleNpmShims $binDir
    }
    else {
        # npm sometimes leaves the shim files behind; make sure they are gone.
        Remove-StaleNpmShims $binDir
    }
}

# The whole archive path. Returns $false (with $script:ArchiveFailReason set)
# to request the source fallback; only user-actionable states (a locked
# install) fail hard, because falling back would not fix them.
# Move-DirWithRetry: directory renames use [System.IO.Directory]::Move, never
# Move-Item. Move-Item silently falls back to copy-then-delete when a rename
# is blocked by open handles, which guts a live tree (field-caught: updating
# while exxperts ran left a partial copy behind). Directory.Move is a pure
# rename that fully succeeds or fully fails. The brief retries cover
# antivirus scanners holding short-lived handles after rename events.
function Move-DirWithRetry {
    param([string]$From, [string]$To, [int]$Attempts = 12)
    for ($i = 1; $i -le $Attempts; $i++) {
        try { [System.IO.Directory]::Move($From, $To); return $true }
        catch { if ($i -lt $Attempts) { Start-Sleep -Milliseconds 500 } }
    }
    return $false
}

# An unpacked version that says its number can still fail to start here, so it
# is started once before anything of the installed one is touched. install.sh
# holds the same words.
$script:TryStart = @'
// Starts the new version once, on a free port and in an empty folder of its own,
// and stops it again. Ends well only when it answered.
const { spawn, spawnSync } = require("node:child_process"), http = require("node:http"), net = require("node:net"), path = require("node:path");
const [app, home] = process.argv.slice(2), win = process.platform === "win32", env = { ...process.env };
// Nothing of the person's may be found: not their data, and no setting that names it.
for (const name of Object.keys(env)) if (/^((EXXPERTS|EXXETA|PI|XDG|NODE)_.*|PORT)$/i.test(name)) delete env[name];
Object.assign(env, win ? { USERPROFILE: home, APPDATA: path.join(home, "AppData", "Roaming"), LOCALAPPDATA: path.join(home, "AppData", "Local") } : { HOME: home });
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const answers = (port) => new Promise((resolve) => {
  const asked = http.get({ host: "127.0.0.1", port, path: "/healthz", timeout: 2000 }, (answer) => { answer.resume(); resolve(answer.statusCode === 200); });
  asked.on("timeout", () => asked.destroy());
  asked.on("error", () => resolve(false));
});
const probe = net.createServer();
probe.on("error", (error) => { console.log(error.message); process.exit(1); });
probe.listen(0, "127.0.0.1", () => {
  const { port } = probe.address();
  probe.close(async () => {
    const child = spawn(process.execPath, [path.join(app, "bin", "exxperts.cjs"), "web", "--no-open", "--port", String(port)], { cwd: home, env, detached: !win, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let said = "", over = false;
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (text) => { said = (said + text).slice(-20000); });
    child.on("error", (error) => { said += error.message; over = true; });
    child.on("exit", () => { over = true; });
    // The server is a child of the command, so both are ended together.
    const end = (signal) => {
      if (win) return void spawnSync(path.join(process.env.SystemRoot || "C:\\Windows", "System32", "taskkill.exe"), ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
      try { process.kill(-child.pid, signal); } catch {}
    };
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.once(signal, () => { end("SIGKILL"); process.kill(process.pid, signal); });
    let good = false;
    const begun = Date.now();
    for (let told = begun; !over && !good && Date.now() - begun < 300000;) {
      good = await answers(port);
      if (!good) await wait(250);
      if (Date.now() - told > 30000) { told = Date.now(); console.log("[exxperts] still starting ..."); }
    }
    good = good && !over;
    if (!good) console.log(said.trim().split("\n").slice(-15).join("\n").replace(/token=[^\s"'&]+/g, "token=..."));
    end("SIGTERM");
    for (let waited = 0; !over && waited < 10000; waited += 100) await wait(100);
    end("SIGKILL");
    process.exit(good ? 0 : 1);
  });
});
'@

# $true when the unpacked version in $NewTree starts, in an empty folder of its own under $Tmp.
function Test-NewVersionStarts([string]$NewTree, [string]$Tmp) {
    try {
        $tryScript = Join-Path $Tmp "try-start.cjs"
        $tryHome = Join-Path $Tmp "first-start"
        New-Item -ItemType Directory -Path $tryHome -Force | Out-Null
        [System.IO.File]::WriteAllText($tryScript, $script:TryStart)
        return (Invoke-During (Join-Path $NewTree "vendor\node\node.exe") @($tryScript, (Join-Path $NewTree "app"), $tryHome)) -eq 0
    }
    catch { return $false }
}

# The last words, where the steps are drawn.
function Write-AllSet([string]$Version, [string]$Where) {
    Write-Host ""
    Write-Part "  exxperts $Version is ready." "White"
    Write-Host "`n"
    foreach ($row in @(@("Start it  ", "exxperts"), @("Update it ", "run this same command again"),
        @("Your rooms", "in $HOME\.exxperts; installing never touches them"), @("The app   ", $Where))) {
        Write-Part "  $($row[0])   " "DarkGray"
        Write-Part $row[1] $(if ($row[1] -eq "exxperts") { "Lilac" } else { "" })
        Write-Host ""
    }
    Write-Host ""
}

function Install-FromArchive {
    if (-not $env:LOCALAPPDATA) {
        $script:ArchiveFailReason = "LOCALAPPDATA is not set"
        return $false
    }
    # GitHub requires TLS 1.2+; Windows PowerShell 5.1 does not enable it by
    # default for .NET web requests.
    try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    }
    catch {}

    $source = Get-ArchiveSource
    if (-not $source) { return $false }

    # The newest release can be older than what is here, when a release was taken back. Rooms that a newer version has
    # changed may not suit an older one, so that is only done for somebody who names the archive (EXXPERTS_ARCHIVE_URL).
    $have = ""
    try { $have = (Get-Content (Join-Path $env:LOCALAPPDATA "Programs\exxperts\exxperts\app\package.json") -Raw -ErrorAction Stop | ConvertFrom-Json).version } catch {}
    if (-not $env:EXXPERTS_ARCHIVE_URL -and $have -match '^\d+\.\d+\.\d+') {
        $haveNumber = [version]$Matches[0]
        if ((Split-Path -Leaf $source.Archive) -match '^exxperts-(\d+\.\d+\.\d+)' -and $haveNumber -gt [version]$Matches[1]) {
            Say "You have exxperts $have. The newest release is $($Matches[1]), which is older."
            Say "Nothing was changed: rooms that a newer version has used may not work in an older one."
            return $true
        }
    }

    $tmp = Join-Path ([System.IO.Path]::GetTempPath()) ("exxperts-install-" + [System.IO.Path]::GetRandomFileName())
    try {
        New-Item -ItemType Directory -Path $tmp -Force | Out-Null
    }
    catch {
        $script:ArchiveFailReason = "could not create a temp directory"
        return $false
    }
    try {
        $archiveName = Split-Path -Leaf $source.Archive
        $archivePath = Join-Path $tmp $archiveName
        $sumsPath = Join-Path $tmp "SHA256SUMS.txt"

        Start-Step "Downloading" "downloading $archiveName ..."
        if (-not (Get-ArchiveFile $source.Archive $archivePath $source.Size)) {
            $script:ArchiveFailReason = "could not download the release archive"
            return $false
        }
        if (-not (Get-ArchiveFile $source.Sums $sumsPath)) {
            $script:ArchiveFailReason = "could not download the checksum file"
            return $false
        }
        Complete-Step "Downloaded" (Get-Megabytes (Get-Item -LiteralPath $archivePath).Length)

        Start-Step "Checking that it is the released file"

        $expected = ""
        foreach ($line in (Get-Content $sumsPath)) {
            $parts = $line.Trim() -split "\s+", 2
            if ($parts.Count -eq 2 -and $parts[1].TrimStart("*") -eq $archiveName) {
                $expected = $parts[0].ToLower()
                break
            }
        }
        if (-not $expected) {
            $script:ArchiveFailReason = "SHA256SUMS.txt has no entry for $archiveName"
            return $false
        }
        $actual = ""
        try {
            $actual = Get-Sha256 $archivePath
        }
        catch {
            $script:ArchiveFailReason = "could not compute the download's checksum ($($_.Exception.Message))"
            return $false
        }
        if ($actual -ne $expected) {
            # Not a case for the source install: whoever changed the download should not get the machine to go on by another way.
            Fail ("checksum mismatch for $archiveName (expected $expected, got $actual).`n" +
                "The download is damaged, or it isn't the one that was released. Nothing was installed.`n" +
                "Re-run this command. If it says the same again, please report it before you install:`n" +
                "  https://github.com/EXXETA/exxperts/issues")
        }
        Complete-Step "Checked: it is the released file" "" "checksum verified."

        $base = Join-Path $env:LOCALAPPDATA "Programs\exxperts"
        $tree = Join-Path $base "exxperts"
        $binDir = Join-Path $base "bin"
        try {
            New-Item -ItemType Directory -Path $base -Force | Out-Null
        }
        catch {
            $script:ArchiveFailReason = "could not create $base"
            return $false
        }

        # One install at a time: a directory is the mutex (creating it without
        # -Force is atomic and throws when it exists). The finally below
        # releases it on every exit, including the hard Fails.
        $lockDir = Join-Path $base ".install-lock"
        try {
            New-Item -ItemType Directory -Path $lockDir -ErrorAction Stop | Out-Null
        }
        catch {
            Fail ("another exxperts install appears to be running (lock: $lockDir).`n" +
                "If it is not, remove that directory and re-run this command.")
        }
        try {
            # Self-heal after an interrupted previous run: if the live tree is
            # gone but a renamed-aside copy survived (a kill window between
            # 'move aside' and 'restore or delete'), restore the newest one
            # before deciding fresh-vs-update. Then sweep remaining orphans so
            # they cannot accumulate or resurface a stale app\.env later.
            if (-not (Test-Path -LiteralPath $tree)) {
                $aside = @(Get-ChildItem -LiteralPath $base -Directory -Force -ErrorAction SilentlyContinue |
                    Where-Object { $_.Name -like ".old-*" -or $_.Name -like "*.update-probe" } |
                    Sort-Object LastWriteTime -Descending)
                if ($aside.Count -gt 0) {
                    Say "restoring the previous install left aside by an interrupted update ($($aside[0].FullName)) ..."
                    Move-DirWithRetry $aside[0].FullName $tree | Out-Null
                }
            }
            # Sweep only when a live tree exists: if the restore above failed,
            # the aside copy is the only surviving install (and app\.env).
            if (Test-Path -LiteralPath $tree) {
                foreach ($orphan in @(Get-ChildItem -LiteralPath $base -Force -ErrorAction SilentlyContinue |
                    Where-Object { $_.Name -like ".staging-*" -or $_.Name -like ".old-*" -or $_.Name -like "*.update-probe" })) {
                    Remove-Item -LiteralPath $orphan.FullName -Recurse -Force -ErrorAction SilentlyContinue
                }
            }

            # Windows locks files a running app holds open, so replacing the
            # install fails with EBUSY halfway through. Probe the exact operation
            # that breaks (a rename round-trip of the installed dir) BEFORE the
            # extract, and name the real fix: close exxperts first.
            $lockedMessage = ("the installed app at $tree is locked, which usually means exxperts is still running.`n" +
                "Close the exxperts app and any terminal running it, then re-run this command.`n" +
                "If it keeps failing with exxperts closed, an antivirus may be scanning that folder;`n" +
                "add an exclusion for $base and re-run.")
            if (Test-Path -LiteralPath $tree) {
                # Detect a running app WITHOUT ever moving the live tree: a
                # running exxperts holds its vendored node.exe open for
                # execution, which denies write access. Rename-based probes
                # are unsafe here (see Move-DirWithRetry above), so this
                # write-open is the whole probe.
                $nodeExe = Join-Path $tree "vendor\node\node.exe"
                if (Test-Path -LiteralPath $nodeExe) {
                    try {
                        $probeStream = [System.IO.File]::Open($nodeExe, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Write, [System.IO.FileShare]::None)
                        $probeStream.Close()
                    }
                    catch { Fail $lockedMessage }
                }
            }

            Start-Step "Unpacking" "unpacking to $tree ..."
            $staging = Join-Path $base (".staging-" + [System.IO.Path]::GetRandomFileName())
            try {
                New-Item -ItemType Directory -Path $staging -Force | Out-Null
                Expand-ZipArchive $archivePath $staging
            }
            catch {
                Remove-Item -LiteralPath $staging -Recurse -Force -ErrorAction SilentlyContinue
                $script:ArchiveFailReason = "could not extract the archive"
                return $false
            }
            $newTree = Join-Path $staging "exxperts"
            if (-not (Test-Path -LiteralPath (Join-Path $newTree "exxperts.cmd"))) {
                Remove-Item -LiteralPath $staging -Recurse -Force -ErrorAction SilentlyContinue
                $script:ArchiveFailReason = "unexpected archive layout (no exxperts\exxperts.cmd inside)"
                return $false
            }

            Complete-Step "Unpacked"

            Start-Step "Starting it once to see that it works here" "starting it once to see that it works here; on a slow computer that takes a minute or two ..."
            if (-not (Test-NewVersionStarts $newTree $tmp)) {
                Remove-Item -LiteralPath $staging -Recurse -Force -ErrorAction SilentlyContinue
                if (Test-Path -LiteralPath $tree) {
                    Fail ("The new version doesn't start on this computer (its last words are above). Your exxperts stays as it was.`n" +
                        "Please report it, with those words: https://github.com/EXXETA/exxperts/issues")
                }
                $script:ArchiveFailReason = "the downloaded app doesn't start on this computer"
                return $false
            }

            Complete-Step "It works on this computer"

            # Update in place: keep the old tree around (renamed aside) until the
            # new one passes its self-check, and carry the user's app\.env forward.
            # A rename that throws here, right after the probe above succeeded,
            # is the same locked-tree condition; falling back to a 3 GB source
            # build would not fix it, so it is the probe's hard failure instead.
            $old = ""
            $before = ""
            if (Test-Path -LiteralPath $tree) {
                try { $before = (Get-Content (Join-Path $tree "app\package.json") -Raw | ConvertFrom-Json).version } catch {}
                Start-Step "Putting it in place of the old one" "updating existing install in $tree ..."
                $old = Join-Path $base (".old-" + [System.IO.Path]::GetRandomFileName())
                if (-not (Move-DirWithRetry $tree $old)) {
                    Remove-Item -LiteralPath $staging -Recurse -Force -ErrorAction SilentlyContinue
                    Fail $lockedMessage
                }
                # Read app\.env from the aside-moved tree itself, not a pre-move
                # snapshot: what a failure would restore is exactly what was read.
                $envFile = Join-Path $old "app\.env"
                if ((Test-Path -LiteralPath $envFile) -and -not (Test-Path -LiteralPath (Join-Path $newTree "app\.env"))) {
                    try { Copy-Item -LiteralPath $envFile -Destination (Join-Path $newTree "app\.env") -ErrorAction Stop }
                    catch {
                        Move-DirWithRetry $old $tree | Out-Null
                        Remove-Item -LiteralPath $staging -Recurse -Force -ErrorAction SilentlyContinue
                        Fail ("Your settings in $tree\app\.env could not be copied. Your exxperts stays as it was.`n" +
                            "Check that the disk has room and that you may read that file, then re-run this command.")
                    }
                }
            }
            if (-not (Move-DirWithRetry $newTree $tree)) {
                if ($old) {
                    Move-DirWithRetry $old $tree | Out-Null
                    Remove-Item -LiteralPath $staging -Recurse -Force -ErrorAction SilentlyContinue
                    Fail $lockedMessage
                }
                Remove-Item -LiteralPath $staging -Recurse -Force -ErrorAction SilentlyContinue
                $script:ArchiveFailReason = "could not move the new install into place"
                return $false
            }
            Remove-Item -LiteralPath $staging -Recurse -Force -ErrorAction SilentlyContinue

            # Only <base>\bin goes on PATH, never the tree root: every .cmd at
            # the tree root would otherwise become a global command. The
            # wrapper is written before the self-check so a failure can still
            # clean up or restore a consistent state.
            $wrapperOk = $true
            try {
                New-Item -ItemType Directory -Path $binDir -Force | Out-Null
                $wrapperBody = "@echo off`r`ncall `"%~dp0..\exxperts\exxperts.cmd`" %*`r`nexit /b %ERRORLEVEL%`r`n"
                [System.IO.File]::WriteAllText((Join-Path $binDir "exxperts.cmd"), $wrapperBody, [System.Text.Encoding]::ASCII)
            }
            catch { $wrapperOk = $false }
            if (-not $wrapperOk) {
                Remove-Item -LiteralPath $tree -Recurse -Force -ErrorAction SilentlyContinue
                if ($old) { Move-DirWithRetry $old $tree | Out-Null }
                else { Remove-Item -LiteralPath $binDir -Recurse -Force -ErrorAction SilentlyContinue }
                $script:ArchiveFailReason = "could not create the launcher in $binDir"
                return $false
            }

            # Self-check: the app started above; now the installed launcher must
            # find it and report the version packed into the archive, before the
            # old tree is deleted.
            $version = ""
            try { $version = (Get-Content (Join-Path $tree "app\package.json") -Raw | ConvertFrom-Json).version } catch {}
            $reported = ""
            try { $reported = (& (Join-Path $tree "exxperts.cmd") --version | Out-String).Trim() } catch {}
            $selfCheckOk = if ($version) { $reported -eq "exxperts $version" } else { $reported -like "exxperts *" }
            if (-not $selfCheckOk) {
                Say "the installed app failed its self-check (expected 'exxperts $version', got '$reported')."
                Remove-Item -LiteralPath $tree -Recurse -Force -ErrorAction SilentlyContinue
                if ($old) { Move-DirWithRetry $old $tree | Out-Null }
                else { Remove-Item -LiteralPath $binDir -Recurse -Force -ErrorAction SilentlyContinue }
                $script:ArchiveFailReason = "the installed app failed its self-check"
                return $false
            }
            if ($old) { Remove-Item -LiteralPath $old -Recurse -Force -ErrorAction SilentlyContinue }
            if ($before -and $before -ne $version) { Complete-Step "Updated from $before" }
            else { Complete-Step "Installed" }
        }
        finally {
            Remove-Item -LiteralPath $lockDir -Force -ErrorAction SilentlyContinue
        }

        $pathReady = Add-DirToUserPath $binDir

        Remove-OldNpmInstall $tree $pathReady
        if (Test-ExxpertsClone (Join-Path $HOME "exxperts")) {
            Say "note: the source clone at $HOME\exxperts is no longer needed to run exxperts."
            Say "Keep it for development, or delete it by hand if you want the space back."
        }

        if ($script:Drawn) {
            Write-AllSet $version $tree
            return $true
        }

        Say ""
        Say "all set. Start exxperts with:"
        Say ""
        Say "  exxperts"
        Say ""
        $versionShown = if ($version) { $version } else { "unknown" }
        Say "Installed version: $versionShown (check anytime with: exxperts --version)"
        Say "To update later, just run this same install command again."
        Say "Installed to: $tree (prebuilt archive)"
        Say "Your rooms, memory, and logins live in $HOME\.exxperts and are untouched."
        return $true
    }
    finally {
        Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
    }
}

# ---------------------------------------------------------------------------
# Source install: the original flow, unchanged. Runs when EXXPERTS_DIR points
# at a checkout, when EXXPERTS_INSTALL_METHOD=source, or as the fallback when
# the archive path cannot finish.
# ---------------------------------------------------------------------------

function Install-FromSource {
    Test-Prerequisites

    $dir = Resolve-InstallDir

    Test-Network
    Test-DiskSpace $dir

    if (Test-ExxpertsClone $dir) {
        Update-Clone $dir
    }
    elseif (Test-Path $dir) {
        Fail ("$dir already exists but is not an exxperts clone. Move it out of the way,`n" +
            "or pick another directory: set EXXPERTS_DIR to another path and re-run this command.")
    }
    else {
        Say "cloning $script:RepoUrl into $dir ..."
        # Repo-local Git settings from the README's Windows quickstart: long
        # paths (node_modules trees exceed MAX_PATH) and no CRLF rewriting
        # (the repo's .gitattributes manages line endings). Scoped to this
        # clone only; your global Git config is not touched.
        & git clone -c core.longpaths=true -c core.autocrlf=false $script:RepoUrl $dir
        if ($LASTEXITCODE -ne 0) {
            Fail ("git clone failed. Check your network connection (and proxy settings, if any), then re-run`n" +
                "this command. If the error above mentions an SSL certificate, your company network inspects`n" +
                "TLS: ask IT for the corporate root certificate (a .pem file) and point git at it with`n" +
                "  git config --global http.sslCAInfo C:\path\to\corp-root.pem")
        }
        $tag = Get-ReleaseTag $dir
        if ($tag) {
            & git -C $dir reset --quiet --hard $tag
            if ($LASTEXITCODE -ne 0) { Fail "could not go to $tag in $dir." }
        }
    }

    Push-Location $dir
    try {
        Say "installing dependencies (npm install) ..."
        & npm.cmd install
        if ($LASTEXITCODE -ne 0) {
            Show-WhatsWrong $dir
            Fail ("npm install failed. The list above says what exxperts found wrong, and the fix.`n" +
                "If npm's own error before it mentions EPERM, EBUSY, or a file in use: close exxperts if`n" +
                "it is running (Windows locks its files while it runs), then re-run this command. If it keeps`n" +
                "failing with exxperts closed, an antivirus may be scanning the install; add an`n" +
                "exclusion for $dir and re-run.`n" +
                "If it mentions a certificate (UNABLE_TO_VERIFY_LEAF_SIGNATURE, SELF_SIGNED_CERT_IN_CHAIN),`n" +
                "your company network inspects TLS: ask IT for the corporate root certificate (a .pem file),`n" +
                "then run this first and re-run the install command in the same window:`n" +
                "  `$env:NODE_EXTRA_CA_CERTS = 'C:\path\to\corp-root.pem'")
        }

        Say "building and installing the exxperts command (npm run install:global) ..."
        Say "this builds the whole app; give it a few minutes."
        & npm.cmd run install:global
        if ($LASTEXITCODE -ne 0) {
            Show-WhatsWrong $dir
            Fail ("the build-and-install step failed. The list above says what exxperts found wrong, and the fix.`n" +
                "If the build's own error before it mentions EPERM, EBUSY, or a file in use: close exxperts if`n" +
                "it is running (Windows locks its files while it runs), then re-run this command. If it keeps`n" +
                "failing with exxperts closed, an antivirus may be scanning the install; add an`n" +
                "exclusion for $dir and re-run.")
        }

        $script:InstalledVersion = ""
        try { $script:InstalledVersion = (& node -p "require('./package.json').version").Trim() } catch {}
    }
    finally {
        Pop-Location
    }

    if (-not (Get-Command exxperts.cmd -ErrorAction SilentlyContinue)) {
        $npmPrefix = (& npm.cmd config get prefix).Trim()
        Say "exxperts installed, but the 'exxperts' command is not on your PATH yet."
        Say "npm's global bin directory is: $npmPrefix"
        Say "Add it to your PATH (Settings > System > About > Advanced system settings > Environment Variables),"
        Say "then open a new terminal."
    }

    # With the default Restricted policy, `exxperts` in PowerShell resolves to
    # npm's .ps1 shim and is refused. One-time, current-user-only fix below;
    # cmd.exe and `exxperts.cmd` work either way. The documented one-liner runs
    # this script under a process-scope Bypass, so the effective policy here
    # says nothing about the user's NEXT session; inspect the persistent
    # scopes instead (both Undefined means the Restricted default applies).
    $userPolicy = Get-ExecutionPolicy -Scope CurrentUser
    $machinePolicy = Get-ExecutionPolicy -Scope LocalMachine
    $policy = if ($userPolicy -ne "Undefined") { $userPolicy } else { $machinePolicy }
    if ($policy -in @("Restricted", "AllSigned", "Undefined")) {
        if ($policy -eq "Undefined") { $policy = "Restricted, the default" }
        Say ""
        Say "One more thing: your PowerShell execution policy ($policy) blocks npm-installed"
        Say "commands like 'exxperts'. Allow them for your user with:"
        Say ""
        Say "  Set-ExecutionPolicy -ExecutionPolicy RemoteSigned -Scope CurrentUser"
        Say ""
        Say "then open a new terminal. (Alternatively, run 'exxperts.cmd' or use cmd.exe.)"
    }

    if ($script:Drawn) {
        Write-AllSet $script:InstalledVersion $dir
        return
    }
    Say ""
    Say "all set. Start exxperts with:"
    Say ""
    Say "  exxperts"
    Say ""
    $versionShown = if ($script:InstalledVersion) { $script:InstalledVersion } else { "unknown" }
    Say "Installed version: $versionShown (check anytime with: exxperts --version)"
    Say "To update later, just run this same install command again."
    Say "Installed from: $dir"
}

function Install-Exxperts {
    if ($script:Drawn) {
        Write-Host ""
        Write-Part "  exxperts" "White"
        Write-Host "`n"
    }
    else { Say "official exxperts installer" }

    # -eq on strings is case-insensitive in PowerShell, matching install.sh's
    # normalized comparison.
    $method = if ($env:EXXPERTS_INSTALL_METHOD) { $env:EXXPERTS_INSTALL_METHOD } else { "" }

    # EXXPERTS_DIR selects the source flow, EXXPERTS_INSTALL_METHOD=archive
    # rules it out: setting both is a contradiction, not a preference.
    if ($env:EXXPERTS_DIR -and $method -eq "archive") {
        Fail ("EXXPERTS_DIR and EXXPERTS_INSTALL_METHOD=archive contradict each other:`n" +
            "EXXPERTS_DIR means 'install from this checkout' (the source flow), while`n" +
            "EXXPERTS_INSTALL_METHOD=archive rules the source flow out.`n" +
            "Unset one of the two variables and re-run this command.")
    }

    # EXXPERTS_DIR set means "install from this checkout" (developers, CI):
    # the source flow runs exactly as before.
    if (-not $env:EXXPERTS_DIR -and $method -ne "source") {
        if (Install-FromArchive) { return }
        $reason = if ($script:ArchiveFailReason) { $script:ArchiveFailReason } else { "unknown reason" }
        if ($method -eq "archive") {
            Fail "archive install failed ($reason), and EXXPERTS_INSTALL_METHOD=archive rules out the source fallback."
        }
        Stop-Step
        Say "archive install unavailable ($reason); falling back to the source install."
    }
    Install-FromSource
}

# $true when the command was typed into a window that stays open.
function Test-TypedHere {
    $with = @([Environment]::GetCommandLineArgs() | Select-Object -Skip 1 | Where-Object { $_ -notmatch "^[-/]no[lp]" })
    return $with.Count -eq 0 -or @($with -match "^[-/]noe").Count -gt 0
}

try { Install-Exxperts }
catch {
    # The words above say it all to whoever typed this. A script that runs it still has to hear of the failure.
    if (-not ($script:Told -and (Test-TypedHere))) { throw }
}
