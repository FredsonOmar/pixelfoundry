@echo off
rem PixelFoundry for Blender — one-command launcher.
rem   pixelfoundry --model C:\models\fox.glb --views 8 --size 96 --json
rem Uses the Node launcher (clean JSON, Blender auto-detected) when Node exists,
rem and falls back to calling Blender directly.
setlocal
set "HERE=%~dp0"

where node >nul 2>nul
if %errorlevel%==0 (
  node "%HERE%pixelfoundry.mjs" %*
  exit /b %errorlevel%
)

if "%BLENDER%"=="" set "BLENDER=blender"
"%BLENDER%" -b -noaudio -P "%HERE%pixelfoundry_addon.py" -- %*
exit /b %errorlevel%
