@echo off
rem ID Booth (CEP) - remove the panel.
set "DEST=%APPDATA%\Adobe\CEP\extensions\com.idphotobooth.booth.cep"
if exist "%DEST%" rmdir /s /q "%DEST%"
if exist "%APPDATA%\Adobe\CEP\extensions\com.memorialportrait.idbooth.cep" rmdir /s /q "%APPDATA%\Adobe\CEP\extensions\com.memorialportrait.idbooth.cep"
echo ID Booth removed. Restart Photoshop.
pause
