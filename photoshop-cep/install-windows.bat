@echo off
rem ID Booth (CEP) - installer for Photoshop on Windows. No admin rights needed.
setlocal
set "DEST=%APPDATA%\Adobe\CEP\extensions\com.idphotobooth.booth.cep"

echo Installing ID Booth to:
echo   %DEST%
if exist "%DEST%" rmdir /s /q "%DEST%"
if exist "%APPDATA%\Adobe\CEP\extensions\com.memorialportrait.idbooth.cep" rmdir /s /q "%APPDATA%\Adobe\CEP\extensions\com.memorialportrait.idbooth.cep"
mkdir "%DEST%"
xcopy "%~dp0CSXS" "%DEST%\CSXS\" /e /i /y /q >nul
xcopy "%~dp0jsx" "%DEST%\jsx\" /e /i /y /q >nul
xcopy "%~dp0js" "%DEST%\js\" /e /i /y /q >nul
xcopy "%~dp0icons" "%DEST%\icons\" /e /i /y /q >nul
copy /y "%~dp0index.html" "%DEST%\" >nul
copy /y "%~dp0styles.css" "%DEST%\" >nul
copy /y "%~dp0camera.html" "%DEST%\" >nul
copy /y "%~dp0camera.css" "%DEST%\" >nul

rem Allow unsigned extensions (CSXS 9 = PS 2019-2020, 10 = PS 2021, 11 = PS 2022-2023, 12 = PS 2024+)
for %%v in (9 10 11 12) do reg add "HKCU\Software\Adobe\CSXS.%%v" /v PlayerDebugMode /t REG_SZ /d 1 /f >nul

if not exist "%DEST%\CSXS\manifest.xml" (
  echo.
  echo ERROR: copy failed. Run this file from inside the extracted photoshop-cep folder.
  pause
  exit /b 1
)
echo.
echo Done. Restart Photoshop, then open: Window ^> Extensions ^(legacy^) ^> ID Booth
pause
