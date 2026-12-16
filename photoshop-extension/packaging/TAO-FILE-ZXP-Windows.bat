@echo off
rem ==================================================================
rem  (Tuy chon) Tao file MemorialAI.zxp da ky de cai bang
rem  Anastasiy's Extension Manager / ZXPInstaller.
rem  Can Internet lan dau de tai cong cu ZXPSignCmd chinh thuc cua Adobe
rem  (github.com/Adobe-CEP/CEP-Resources).
rem ==================================================================
setlocal
cd /d "%~dp0"
set "TOOL=%~dp0ZXPSignCmd.exe"
set "CERT=%~dp0MemorialAI-cert.p12"
set "PASS=MemorialAI-2026"
set "OUT=%~dp0MemorialAI.zxp"
set "URL=https://raw.githubusercontent.com/Adobe-CEP/CEP-Resources/master/ZXPSignCMD/4.1.103/win64/ZXPSignCmd.exe"

if not exist "%~dp0com.memorialportrait.airestore\CSXS\manifest.xml" (
  echo [LOI] Hay giai nen file .zip truoc.
  pause
  exit /b 1
)

if not exist "%TOOL%" (
  echo Dang tai ZXPSignCmd tu Adobe ...
  powershell -NoProfile -ExecutionPolicy Bypass -Command "[Net.ServicePointManager]::SecurityProtocol='Tls12'; Invoke-WebRequest -UseBasicParsing -Uri '%URL%' -OutFile '%TOOL%'"
  if not exist "%TOOL%" (
    echo [LOI] Khong tai duoc ZXPSignCmd. Tai thu cong tu:
    echo   %URL%
    echo va dat ZXPSignCmd.exe canh file nay.
    pause
    exit /b 1
  )
)

if not exist "%CERT%" (
  echo Tao chung chi tu ky ...
  "%TOOL%" -selfSignedCert VN HCM MemorialPortrait MemorialAI %PASS% "%CERT%" -validityDays 3650
)

if exist "%OUT%" del /q "%OUT%"
echo Dang ky va dong goi ...
"%TOOL%" -sign "%~dp0com.memorialportrait.airestore" "%OUT%" "%CERT%" %PASS% -tsa http://timestamp.digicert.com
if not exist "%OUT%" (
  rem Thu lai khong can may chu timestamp (khi khong co mang)
  "%TOOL%" -sign "%~dp0com.memorialportrait.airestore" "%OUT%" "%CERT%" %PASS%
)

if exist "%OUT%" (
  echo.
  echo Xong: %OUT%
  echo Mo file nay bang Anastasiy's Extension Manager hoac ZXPInstaller de cai.
) else (
  echo [LOI] Khong tao duoc file .zxp.
)
pause
