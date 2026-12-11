param(
  [Parameter(Mandatory = $true)]
  [string]$NodeVersion,
  [switch]$Cleanup
)

$ErrorActionPreference = 'Stop'
$shareName = "archify-$env:GITHUB_RUN_ID-$env:GITHUB_RUN_ATTEMPT-node$NodeVersion"
# 8.3 aliases and per-directory case sensitivity need a local NTFS volume. RUNNER_TEMP is
# tried first; some hosted runners refuse them there, so the system drive is the fallback.
$fixtureParents = @($env:RUNNER_TEMP, (Join-Path $env:SystemDrive 'archify-path-fixtures'))

function Remove-ArchifyWindowsPathFixtures {
  Get-SmbShare -Name $shareName -ErrorAction SilentlyContinue |
    Remove-SmbShare -Force -Confirm:$false -ErrorAction SilentlyContinue
  foreach ($parent in $fixtureParents) {
    $root = Join-Path $parent $shareName
    if (Test-Path -LiteralPath $root) {
      # A volume that refused the fixtures can also refuse a recursive delete; leave that residue.
      Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction Continue
    }
  }
}

if ($Cleanup) {
  Remove-ArchifyWindowsPathFixtures
  exit 0
}

function Initialize-ArchifyNtfsFixtures([string]$Root) {
  $format = ([IO.DriveInfo]::new([IO.Path]::GetPathRoot($Root))).DriveFormat
  Write-Host "Provisioning Windows path fixtures under $Root ($format)."
  $caseRoot = Join-Path $Root 'case-sensitive'
  $eightDotThreeRoot = Join-Path $Root 'controlled-eight-dot-three-root'
  $eightDotThreeShortRoot = Join-Path $Root 'ARCH8D~1'
  New-Item -ItemType Directory -Path $caseRoot, $eightDotThreeRoot | Out-Null

  & fsutil.exe file setshortname $eightDotThreeRoot 'ARCH8D~1'
  if ($LASTEXITCODE -ne 0) {
    throw "Could not assign the controlled 8.3 alias at $eightDotThreeRoot"
  }
  $eightDotThreeProbe = Join-Path $eightDotThreeRoot 'short-name-probe.txt'
  $eightDotThreeAliasProbe = Join-Path $eightDotThreeShortRoot 'short-name-probe.txt'
  [IO.File]::WriteAllText($eightDotThreeProbe, 'controlled-8dot3')
  if (-not [IO.Directory]::Exists($eightDotThreeShortRoot) -or
      [IO.File]::ReadAllText($eightDotThreeAliasProbe) -ne 'controlled-8dot3') {
    throw 'The explicit 8.3 alias did not resolve to the controlled NTFS directory.'
  }
  [IO.File]::Delete($eightDotThreeProbe)

  & fsutil.exe file setCaseSensitiveInfo $caseRoot enable
  if ($LASTEXITCODE -ne 0) {
    throw "Could not enable per-directory case sensitivity at $caseRoot"
  }
  $upperProbe = Join-Path $caseRoot 'ArchifyCaseProbe.txt'
  $lowerProbe = Join-Path $caseRoot 'archifycaseprobe.txt'
  [IO.File]::WriteAllText($upperProbe, 'upper')
  [IO.File]::WriteAllText($lowerProbe, 'lower')
  if ([IO.File]::ReadAllText($upperProbe) -ne 'upper' -or
      [IO.File]::ReadAllText($lowerProbe) -ne 'lower') {
    throw 'The controlled NTFS directory did not preserve case-distinct files.'
  }
  [IO.File]::Delete($upperProbe)
  [IO.File]::Delete($lowerProbe)
}

Remove-ArchifyWindowsPathFixtures
$fixtureRoot = $null
foreach ($parent in $fixtureParents) {
  $candidate = Join-Path $parent $shareName
  try {
    Initialize-ArchifyNtfsFixtures $candidate
    $fixtureRoot = $candidate
    break
  } catch {
    Write-Warning "Windows path fixtures failed under ${candidate}: $($_.Exception.Message)"
    if (Test-Path -LiteralPath $candidate) {
      Remove-Item -LiteralPath $candidate -Recurse -Force -ErrorAction Continue
    }
  }
}
if (-not $fixtureRoot) {
  throw 'No local NTFS location accepted the controlled Windows path fixtures.'
}

$shareRoot = Join-Path $fixtureRoot 'share'
$caseRoot = Join-Path $fixtureRoot 'case-sensitive'
$eightDotThreeRoot = Join-Path $fixtureRoot 'controlled-eight-dot-three-root'
$eightDotThreeShortRoot = Join-Path $fixtureRoot 'ARCH8D~1'
New-Item -ItemType Directory -Path $shareRoot | Out-Null

$identity = [Security.Principal.WindowsIdentity]::GetCurrent().Name
New-SmbShare -Name $shareName -Path $shareRoot -Temporary -ChangeAccess $identity | Out-Null
$uncRoot = "\\localhost\$shareName"
$extendedUncRoot = "\\?\UNC\localhost\$shareName"
$uncProbe = [IO.Path]::Combine($uncRoot, 'ordinary-unc-probe.txt')
$extendedProbe = [IO.Path]::Combine($extendedUncRoot, 'extended-unc-probe.txt')
[IO.File]::WriteAllText($uncProbe, 'ordinary')
[IO.File]::WriteAllText($extendedProbe, 'extended')
if ([IO.File]::ReadAllText($uncProbe) -ne 'ordinary' -or
    [IO.File]::ReadAllText($extendedProbe) -ne 'extended') {
  throw 'The controlled SMB share did not support ordinary and extended UNC access.'
}
[IO.File]::Delete($uncProbe)
[IO.File]::Delete($extendedProbe)

Add-Content -LiteralPath $env:GITHUB_ENV -Value "ARCHIFY_WINDOWS_CASE_SENSITIVE_ROOT=$caseRoot"
Add-Content -LiteralPath $env:GITHUB_ENV -Value "ARCHIFY_WINDOWS_UNC_ROOT=$uncRoot"
Add-Content -LiteralPath $env:GITHUB_ENV -Value "ARCHIFY_WINDOWS_EXTENDED_UNC_ROOT=$extendedUncRoot"
Add-Content -LiteralPath $env:GITHUB_ENV -Value "ARCHIFY_WINDOWS_8DOT3_ROOT=$eightDotThreeRoot"
Add-Content -LiteralPath $env:GITHUB_ENV -Value "ARCHIFY_WINDOWS_8DOT3_SHORT_ROOT=$eightDotThreeShortRoot"
