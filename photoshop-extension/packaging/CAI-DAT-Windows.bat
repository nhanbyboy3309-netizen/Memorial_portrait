@echo off
rem ============================================================
rem  Cai dat extension "Memorial AI" cho Photoshop (2019 - 2025+)
rem  Nhap dup file nay. Khong can quyen Administrator.
rem ============================================================
setlocal
set "SRC=%~dp0com.memorialportrait.airestore"
set "DEST=%APPDATA%\Adobe\CEP\extensions\com.memorialportrait.airestore"

if not exist "%SRC%\CSXS\manifest.xml" (
  echo [LOI] Khong tim thay thu muc com.memorialportrait.airestore canh file nay.
  echo       Hay GIAI NEN file .zip truoc roi moi chay CAI-DAT-Windows.bat.
  pause
  exit /b 1
)

echo Dang cai Memorial AI vao:
echo   %DEST%
echo.

rem Cho phep extension chua ky chay (CSXS.9 = PS 2019 ... CSXS.12 = PS 2025)
for %%v in (9 10 11 12) do reg add "HKCU\Software\Adobe\CSXS.%%v" /v PlayerDebugMode /t REG_SZ /d 1 /f >nul

if exist "%DEST%" rmdir /s /q "%DEST%"
xcopy "%SRC%" "%DEST%\" /e /i /y /q >nul
if errorlevel 1 (
  echo [LOI] Khong chep duoc file. Hay dong Photoshop roi chay lai.
  pause
  exit /b 1
)

echo Xong!
echo  1. Tat han Photoshop (neu dang mo) roi mo lai.
echo  2. Vao menu: Window ^> Extensions (Legacy) ^> Memorial AI
echo.
pause
