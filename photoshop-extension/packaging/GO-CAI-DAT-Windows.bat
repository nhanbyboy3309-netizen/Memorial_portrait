@echo off
rem Go bo extension "Memorial AI" khoi Photoshop.
setlocal
set "DEST=%APPDATA%\Adobe\CEP\extensions\com.memorialportrait.airestore"
if exist "%DEST%" (
  rmdir /s /q "%DEST%"
  echo Da go Memorial AI. Khoi dong lai Photoshop.
) else (
  echo Memorial AI chua duoc cai.
)
pause
