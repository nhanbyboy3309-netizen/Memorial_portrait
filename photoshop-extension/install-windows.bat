@echo off
rem Cai dat extension Memorial AI cho Photoshop (CEP) tren Windows.
setlocal
set "DEST=%APPDATA%\Adobe\CEP\extensions\com.memorialportrait.airestore"
echo Dang cai Memorial AI vao:
echo   %DEST%
rem Cho phep extension chua ky (unsigned) chay trong Photoshop CC 2019 - 2024+
for %%v in (9 10 11 12) do reg add "HKCU\Software\Adobe\CSXS.%%v" /v PlayerDebugMode /t REG_SZ /d 1 /f >nul
if exist "%DEST%" rmdir /s /q "%DEST%"
xcopy "%~dp0*" "%DEST%\" /e /i /y /q >nul
echo.
echo Xong! Khoi dong lai Photoshop, roi mo: Window ^> Extensions (Legacy) ^> Memorial AI
pause
