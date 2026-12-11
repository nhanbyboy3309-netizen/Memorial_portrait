@echo off
rem ID Booth (CEP) - remove the panel.
set "DEST=%APPDATA%\Adobe\CEP\extensions\com.memorialportrait.idbooth.cep"
if exist "%DEST%" rmdir /s /q "%DEST%"
echo ID Booth removed. Restart Photoshop.
pause
