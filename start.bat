@rem Pipe Flow Lab의 로컬 서버를 실행하고 기본 브라우저를 연다.
@echo off
setlocal

pushd "%~dp0"
if errorlevel 1 (
    echo Could not open the Pipe Flow Lab folder.
    pause
    exit /b 1
)

where.exe node.exe >nul 2>&1
if errorlevel 1 goto missing_node
where.exe npm.cmd >nul 2>&1
if errorlevel 1 goto missing_node

if not exist "node_modules\.bin\vite.cmd" goto install
if not exist "node_modules\three\package.json" goto install
if not exist "node_modules\three-mesh-bvh\package.json" goto install
if not exist "node_modules\@mermaid-js\mermaid-base\package.json" goto install
if not exist "node_modules\@mermaid-js\diagram-flowchart\package.json" goto install
if not exist "node_modules\katex\package.json" goto install
if not exist "node_modules\chart.js\package.json" goto install
goto launch

:install
echo Installing Pipe Flow Lab dependencies...
call npm.cmd ci --include=dev
if errorlevel 1 goto failed

:launch
echo Starting Pipe Flow Lab. Keep this window open while using the app.
call npm.cmd run dev -- --host 127.0.0.1 --open
if errorlevel 1 goto failed
popd
exit /b 0

:missing_node
echo Node.js and npm are required. Install a supported Node.js version listed in README.md.
goto exit_error

:failed
echo Pipe Flow Lab could not start. See the error above.

:exit_error
popd
pause
exit /b 1
