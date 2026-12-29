# Installs Vite+ (vp), the tool that builds NKR WorkGroup, with its official installer.
$ProgressPreference = "SilentlyContinue"
Invoke-RestMethod https://vite.plus/ps1 | Invoke-Expression
