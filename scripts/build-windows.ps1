param([switch]$SmokeTest)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$source = Join-Path $root 'windows'
$web = Join-Path $root 'web'
$cache = Join-Path $root '.cache/windows'
$build = Join-Path $root 'build'
$output = Join-Path $build 'windows'
$version = '1.0.4370.26'
$sha256 = '1C0DACAC84B70109B3FD42F90C53A0BA942ABC3A87590D7A4E0CCD86E4A06CF4'
$packageName = "microsoft.web.webview2.$version.nupkg"
$package = Join-Path $cache $packageName
$compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'

if (!(Test-Path -LiteralPath $compiler -PathType Leaf)) {
    throw 'The x64 .NET Framework C# compiler is required.'
}
if (!(Test-Path -LiteralPath (Join-Path $web 'index.html') -PathType Leaf)) {
    throw 'web/index.html is required.'
}
New-Item -ItemType Directory -Force $build, $cache | Out-Null

if (!(Test-Path -LiteralPath $package -PathType Leaf) -or (Get-FileHash -LiteralPath $package -Algorithm SHA256).Hash -ne $sha256) {
    $download = "$package.$([guid]::NewGuid().ToString('N')).download"
    try {
        $url = "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$version/$packageName"
        & curl.exe --fail --silent --show-error --retry 2 --connect-timeout 15 --max-time 120 --output $download $url
        if ($LASTEXITCODE -ne 0) { throw 'WebView2 package download failed.' }
        if ((Get-FileHash -LiteralPath $download -Algorithm SHA256).Hash -ne $sha256) {
            throw 'WebView2 package SHA-256 does not match the pinned digest.'
        }
        Move-Item -LiteralPath $download -Destination $package -Force
    } finally {
        if (Test-Path -LiteralPath $download) { Remove-Item -LiteralPath $download }
    }
}

$stage = Join-Path $build ('.windows-stage-' + [guid]::NewGuid().ToString('N'))
$previous = Join-Path $build ('.windows-previous-' + [guid]::NewGuid().ToString('N'))
$buildPrefix = $build.TrimEnd('\') + '\'

function Remove-OwnedBuild([string]$Path) {
    if (!(Test-Path -LiteralPath $Path)) { return }
    $directory = Get-Item -LiteralPath $Path -Force
    if (!$directory.FullName.StartsWith($buildPrefix, [StringComparison]::OrdinalIgnoreCase) -or
        ($directory.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'Unexpected Windows build path.'
    }
    Remove-Item -LiteralPath $directory.FullName -Recurse -Force
}

try {
    New-Item -ItemType Directory $stage, (Join-Path $stage 'web') | Out-Null
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $archive = [IO.Compression.ZipFile]::OpenRead($package)
    try {
        $files = @{
            'lib/net462/Microsoft.Web.WebView2.Core.dll' = 'Microsoft.Web.WebView2.Core.dll'
            'lib/net462/Microsoft.Web.WebView2.WinForms.dll' = 'Microsoft.Web.WebView2.WinForms.dll'
            'runtimes/win-x64/native/WebView2Loader.dll' = 'WebView2Loader.dll'
            'LICENSE.txt' = 'WebView2-LICENSE.txt'
            'NOTICE.txt' = 'WebView2-NOTICE.txt'
        }
        foreach ($entryName in $files.Keys) {
            $entry = $archive.GetEntry($entryName)
            if ($null -eq $entry) { throw "Missing WebView2 package entry $entryName" }
            [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, (Join-Path $stage $files[$entryName]))
        }
    } finally {
        $archive.Dispose()
    }

    $references = @(
        'System.dll', 'System.Core.dll', 'System.Drawing.dll', 'System.Net.Http.dll',
        'System.Security.dll', 'System.Web.Extensions.dll', 'System.Windows.Forms.dll',
        (Join-Path $stage 'Microsoft.Web.WebView2.Core.dll'),
        (Join-Path $stage 'Microsoft.Web.WebView2.WinForms.dll')
    ) | ForEach-Object { "/reference:$_" }
    $sources = Get-ChildItem -LiteralPath $source -Filter '*.cs' -File | Sort-Object Name | ForEach-Object FullName
    $resource = '/resource:' + (Join-Path $source 'Smoke.js') + ',LifeDiary.Smoke.js'
    $executable = Join-Path $stage 'LifeDiary.exe'
    & $compiler /nologo /target:winexe /platform:x64 /langversion:5 /codepage:65001 /optimize+ /warnaserror+ "/out:$executable" $resource $references $sources
    if ($LASTEXITCODE -ne 0) { throw 'Windows compilation failed.' }

    Copy-Item -LiteralPath (Join-Path $source 'LifeDiary.exe.config') -Destination $stage
    Get-ChildItem -LiteralPath $web -File |
        Where-Object { $_.Name -ceq 'index.html' -or $_.Extension -cin '.js', '.css' } |
        Copy-Item -Destination (Join-Path $stage 'web')

    if (Test-Path -LiteralPath $output) {
        $existing = Get-Item -LiteralPath $output -Force
        if ($existing.FullName -ne $output -or !$existing.PSIsContainer -or ($existing.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw 'Unexpected Windows output path.'
        }
        Move-Item -LiteralPath $output -Destination $previous
    }
    try {
        Move-Item -LiteralPath $stage -Destination $output
    } catch {
        if (Test-Path -LiteralPath $previous) {
            Move-Item -LiteralPath $previous -Destination $output
        }
        throw
    }
    Remove-OwnedBuild $previous
} finally {
    Remove-OwnedBuild $stage
}

$app = Join-Path $output 'LifeDiary.exe'
Write-Output "Built $app"
if ($SmokeTest) {
    $process = Start-Process -FilePath $app -ArgumentList '--smoke-test' -WorkingDirectory $output -WindowStyle Hidden -Wait -PassThru
    if ($process.ExitCode -ne 0) {
        throw "Windows smoke test failed with exit code $($process.ExitCode). See windows/README.md."
    }
    Write-Output 'Windows smoke test passed.'
}
