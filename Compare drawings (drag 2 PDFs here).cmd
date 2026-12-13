@echo off
rem Drag BOTH revisions of a drawing onto this file to compare them.
setlocal
node "%~dp0tools\drop.js" %*
if errorlevel 1 pause
