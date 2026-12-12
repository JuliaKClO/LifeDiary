[CmdletBinding()]
param(
    [string] $SdkRoot = $(if ($env:ANDROID_SDK_ROOT) { $env:ANDROID_SDK_ROOT } else { $env:ANDROID_HOME }),
    [string] $JavaHome = $env:JAVA_HOME,
    [string] $Platform = 'android-37.0',
    [string] $BuildTools = '37.0.0'
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

if (!$SdkRoot) { throw 'Set ANDROID_SDK_ROOT or pass -SdkRoot.' }
if (!$JavaHome) { throw 'Set JAVA_HOME or pass -JavaHome.' }

$repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$sdk = (Resolve-Path -LiteralPath $SdkRoot).Path
$jdk = (Resolve-Path -LiteralPath $JavaHome).Path
$androidJar = Join-Path $sdk "platforms/$Platform/android.jar"
$tools = Join-Path $sdk "build-tools/$BuildTools"
$aapt2 = Join-Path $tools 'aapt2.exe'
$d8 = Join-Path $tools 'd8.bat'
$zipalign = Join-Path $tools 'zipalign.exe'
$apksigner = Join-Path $tools 'apksigner.bat'
$javac = Join-Path $jdk 'bin/javac.exe'
$jar = Join-Path $jdk 'bin/jar.exe'
$keytool = Join-Path $jdk 'bin/keytool.exe'
foreach ($required in @($androidJar, $aapt2, $d8, $zipalign, $apksigner, $javac, $jar, $keytool)) {
    if (!(Test-Path -LiteralPath $required -PathType Leaf)) { throw "Required build tool missing: $required" }
}

function Invoke-Tool {
    param([string] $Executable, [string[]] $ToolArgs)
    & $Executable @ToolArgs
    if ($LASTEXITCODE -ne 0) { throw "$(Split-Path -Leaf $Executable) failed with exit code $LASTEXITCODE." }
}

$android = Join-Path $repo 'android'
$local = Join-Path $repo 'local'
$output = Join-Path $repo 'build/android'
New-Item -ItemType Directory -Force -Path $local, $output | Out-Null
$passwordFile = Join-Path $local 'android-dev.pass'
$keystore = Join-Path $local 'android-dev.jks'
$alias = 'life-diary-dev'
$stageName = '.stage-' + [Guid]::NewGuid().ToString('N')
$stage = Join-Path $output $stageName
New-Item -ItemType Directory -Path $stage | Out-Null
$savedJavaHome = $env:JAVA_HOME
try {
    $env:JAVA_HOME = $jdk
    if (!(Test-Path -LiteralPath $keystore)) {
        if (!(Test-Path -LiteralPath $passwordFile)) {
            $random = [byte[]]::new(32)
            $generator = [Security.Cryptography.RandomNumberGenerator]::Create()
            try { $generator.GetBytes($random) } finally { $generator.Dispose() }
            [IO.File]::WriteAllText($passwordFile, [Convert]::ToBase64String($random), [Text.Encoding]::ASCII)
        }
        Invoke-Tool $keytool @('-genkeypair', '-noprompt', '-keystore', $keystore, '-storetype', 'PKCS12',
            '-storepass:file', $passwordFile, '-alias', $alias, '-keyalg', 'RSA', '-keysize', '3072',
            '-validity', '10000', '-dname', 'CN=Life Diary Development')
    }
    if (!(Test-Path -LiteralPath $passwordFile -PathType Leaf)) { throw 'Signing password file is missing.' }

    $assets = Join-Path $stage 'assets'
    $generated = Join-Path $stage 'generated'
    $classes = Join-Path $stage 'classes'
    $dex = Join-Path $stage 'dex'
    New-Item -ItemType Directory -Path $assets, $generated, $classes, $dex | Out-Null
    Copy-Item -LiteralPath (Join-Path $repo 'web') -Destination $assets -Recurse
    Copy-Item -LiteralPath (Join-Path $android 'assets/native-bridge.js') -Destination $assets
    $res = Join-Path $stage 'res.zip'
    $unsigned = Join-Path $stage 'unsigned.apk'
    Invoke-Tool $aapt2 @('compile', '--dir', (Join-Path $android 'res'), '-o', $res)
    Invoke-Tool $aapt2 @('link', '-I', $androidJar, '--manifest', (Join-Path $android 'AndroidManifest.xml'),
        '--java', $generated, '-o', $unsigned, $res)
    $sources = Get-ChildItem -LiteralPath (Join-Path $android 'src'), $generated -Recurse -Filter '*.java' -File |
        Sort-Object FullName | ForEach-Object FullName
    Invoke-Tool $javac (@('--release', '8', '-encoding', 'UTF-8', '-classpath', $androidJar, '-d', $classes) + $sources)
    $classJar = Join-Path $stage 'classes.jar'
    Invoke-Tool $jar @('--create', '--file', $classJar, '--no-manifest', '-C', $classes, '.')
    Invoke-Tool $d8 @('--lib', $androidJar, '--min-api', '26', '--output', $dex, $classJar)
    # aapt2 on Windows can leave backslashes in nested asset names.
    Invoke-Tool $jar @('--update', '--file', $unsigned, '--no-manifest', '-C', $dex, 'classes.dex', '-C', $stage, 'assets')
    $aligned = Join-Path $stage 'aligned.apk'
    $signed = Join-Path $stage 'LifeDiary.apk'
    Invoke-Tool $zipalign @('-f', '4', $unsigned, $aligned)
    Invoke-Tool $apksigner @('sign', '--ks', $keystore, '--ks-pass', "file:$passwordFile", '--ks-key-alias', $alias,
        '--v4-signing-enabled', 'false', '--out', $signed, $aligned)
    Invoke-Tool $apksigner @('verify', '--verbose', '--print-certs', $signed)
    Invoke-Tool $zipalign @('-c', '4', $signed)
    $entries = Invoke-Tool $jar @('tf', $signed)
    $expected = @('AndroidManifest.xml', 'classes.dex', 'assets/native-bridge.js', 'assets/web/index.html')
    $expected += Get-ChildItem -LiteralPath (Join-Path $assets 'web') -Recurse -File |
        ForEach-Object { $_.FullName.Substring($stage.Length + 1).Replace('\', '/') }
    foreach ($entry in $expected) {
        if ($entry -cnotin $entries) { throw "APK is missing $entry." }
    }
    $artifact = Join-Path $output 'LifeDiary.apk'
    Move-Item -LiteralPath $signed -Destination $artifact -Force
    Write-Output $artifact
} finally {
    $env:JAVA_HOME = $savedJavaHome
    $resolvedOutput = (Resolve-Path -LiteralPath $output).Path
    $resolvedStage = (Resolve-Path -LiteralPath $stage).Path
    if ($resolvedStage -eq (Join-Path $resolvedOutput $stageName)) {
        Remove-Item -LiteralPath $resolvedStage -Recurse -Force
    }
}
