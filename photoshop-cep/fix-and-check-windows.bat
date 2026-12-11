@echo off
rem ID Booth - install into BOTH extension folders (needs admin) and write a check report.
rem Run it, restart Photoshop. If Window > Extensions (legacy) is still grey,
rem restart Photoshop once more, run this again and send the report that opens in Notepad.

net session >nul 2>&1
if %errorlevel% neq 0 (
  echo Asking for administrator rights...
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)

setlocal EnableDelayedExpansion
set "SRC=%~dp0"
set "NAME=com.idphotobooth.booth.cep"
set "USERDEST=%APPDATA%\Adobe\CEP\extensions\%NAME%"
set "COMMONDEST=%CommonProgramFiles(x86)%\Adobe\CEP\extensions\%NAME%"
if not defined CommonProgramFiles(x86) set "COMMONDEST=%CommonProgramFiles%\Adobe\CEP\extensions\%NAME%"
set "REPORT=%TEMP%\idbooth-check.txt"

if not exist "%SRC%CSXS\manifest.xml" (
  echo ERROR: CSXS\manifest.xml not found next to this file.
  echo Extract the zip first ^(right click ^> Extract All^), then run this file from the photoshop-cep folder.
  pause
  exit /b 1
)

call :install "%USERDEST%"
call :install "%COMMONDEST%"
rmdir /s /q "%APPDATA%\Adobe\CEP\extensions\com.memorialportrait.idbooth.cep" 2>nul

rem Allow unsigned panels for every CEP version, and turn on CEP logs.
for %%v in (8 9 10 11 12 13) do (
  reg add "HKCU\Software\Adobe\CSXS.%%v" /v PlayerDebugMode /t REG_SZ /d 1 /f >nul
  reg add "HKCU\Software\Adobe\CSXS.%%v" /v LogLevel /t REG_SZ /d 4 /f >nul
)

(
  echo ===== ID Booth check  %DATE% %TIME% =====
  echo.
  echo --- Panel folders ---
  if exist "%USERDEST%\CSXS\manifest.xml" (echo OK   !USERDEST!) else (echo MISS !USERDEST!)
  if exist "%COMMONDEST%\CSXS\manifest.xml" (echo OK   !COMMONDEST!) else (echo MISS !COMMONDEST!)
  echo.
  echo --- Contents of extension folders ---
  dir /b "%APPDATA%\Adobe\CEP\extensions" 2>&1
  dir /b "%COMMONDEST%\.." 2>&1
  echo.
  echo --- PlayerDebugMode ---
  for %%v in (9 10 11 12) do reg query "HKCU\Software\Adobe\CSXS.%%v" /v PlayerDebugMode 2>&1
  echo.
  echo --- Photoshop installs ---
  dir /b "%ProgramFiles%\Adobe" 2>&1
  echo.
  echo --- CEP runtime ---
  dir /b "%CommonProgramFiles(x86)%\Adobe\CEP" 2>&1
  dir /b "%CommonProgramFiles%\Adobe\CEP" 2>&1
  echo.
  echo --- CEP logs ^(written after Photoshop restarts^) ---
  powershell -NoProfile -Command "Get-ChildItem $env:TEMP -Filter 'C*PHXS*.log' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 3 | ForEach-Object { '### ' + $_.Name; Get-Content $_.FullName -Tail 25 }"
) > "%REPORT%" 2>&1

echo.
echo Done. Restart Photoshop, then open: Window ^> Extensions ^(legacy^) ^> ID Booth
start "" notepad "%REPORT%"
pause
exit /b 0

:install
if exist "%~1" rmdir /s /q "%~1"
mkdir "%~1" 2>nul
xcopy "%SRC%CSXS" "%~1\CSXS\" /e /i /y /q >nul
xcopy "%SRC%jsx" "%~1\jsx\" /e /i /y /q >nul
xcopy "%SRC%js" "%~1\js\" /e /i /y /q >nul
xcopy "%SRC%icons" "%~1\icons\" /e /i /y /q >nul
copy /y "%SRC%index.html" "%~1\" >nul
copy /y "%SRC%styles.css" "%~1\" >nul
copy /y "%SRC%camera.html" "%~1\" >nul
copy /y "%SRC%camera.css" "%~1\" >nul
exit /b 0
