@echo off
REM Opcional / legado. El modo directo normal imprime desde Waitress sin este agente.
REM Solo usalo si Waitress corre como servicio SYSTEM y no ve POS-58.
title Agente de impresion Colossus (opcional)
cd /d "%~dp0\.."
if exist ".venv\Scripts\python.exe" (
  ".venv\Scripts\python.exe" "herramientas\colossus_print_agent.py"
) else (
  py -3 "herramientas\colossus_print_agent.py"
)
echo.
pause
