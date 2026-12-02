@echo off
title Agente de impresion Colossus
cd /d "%~dp0\.."
if exist ".venv\Scripts\python.exe" (
  ".venv\Scripts\python.exe" "herramientas\colossus_print_agent.py"
) else (
  py -3 "herramientas\colossus_print_agent.py"
)
echo.
pause
