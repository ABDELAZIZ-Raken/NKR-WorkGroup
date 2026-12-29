@echo off
rem Double-clique ce fichier pour reconstruire et reinstaller NKR WorkGroup.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0nkr\scripts\update-app.ps1"
if errorlevel 1 (
  echo.
  echo La mise a jour a echoue. Copie les messages ci-dessus a Claude.
)
echo.
pause
