@echo off
title Colossus Enterprise
cd /d "%~dp0\.."
if not exist ".venv\Scripts\waitress-serve.exe" (
  echo No se encontro el entorno .venv. Instala dependencias antes.
  pause
  exit /b 1
)
echo Iniciando Colossus en esta sesion de Windows (impresoras del usuario disponibles)...
".venv\Scripts\waitress-serve.exe" --listen=127.0.0.1:8081 app:app
pause
