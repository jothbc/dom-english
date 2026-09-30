# Registers the Chrome native host that starts whisper-server with the voice page.
param(
  [Parameter(Mandatory = $true)]
  [string]$ExtensionId
)

$ErrorActionPreference = "Stop"
if ($ExtensionId -notmatch "^[a-p]{32}$") {
  throw "ExtensionId must be the 32-letter id from chrome://extensions (a-p only)."
}

$repo = Split-Path $PSScriptRoot -Parent
$nativeDir = Join-Path $repo "native"
$source = Join-Path $nativeDir "WhisperHost.cs"
$exe = Join-Path $nativeDir "whisper-host.exe"
$manifestPath = Join-Path $nativeDir "com.domenglish.whisper.json"

$csc = @(
  "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe",
  "$env:WINDIR\Microsoft.NET\Framework\v4.0.30319\csc.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1

if (-not $csc) {
  throw "csc.exe was not found. Install the .NET Framework developer pack or build tools."
}

& $csc /nologo /optimize /platform:x64 "/out:$exe" $source
if ($LASTEXITCODE -ne 0) {
  throw "Failed to compile whisper-host.exe"
}

$hostManifest = @{
  name = "com.domenglish.whisper"
  description = "Starts local whisper-server while Dom English voice practice is open"
  path = $exe
  type = "stdio"
  allowed_origins = @("chrome-extension://$ExtensionId/")
}
$json = $hostManifest | ConvertTo-Json -Depth 4
[System.IO.File]::WriteAllText($manifestPath, $json)

$regPath = "HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.domenglish.whisper"
New-Item -Path $regPath -Force | Out-Null
Set-ItemProperty -Path $regPath -Name "(default)" -Value $manifestPath

Write-Output "Registered com.domenglish.whisper"
Write-Output "Host: $exe"
Write-Output "Manifest: $manifestPath"
Write-Output "Reload the extension in chrome://extensions, then open Praticar por voz."
