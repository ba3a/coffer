@echo off
rem Puts the site online. The logic is in `coffer deploy setup`, so that a new release of coffer changes it.
setlocal
pushd "%~dp0"
if errorlevel 1 goto failed

set "missing="
where /q $PATH:node
if errorlevel 1 (
  echo Node.js is missing. Get it from https://nodejs.org.
  set "missing=yes"
)
where /q $PATH:git
if errorlevel 1 (
  echo git is missing. Get it from https://git-scm.com.
  set "missing=yes"
)
if defined missing goto failed

rem coffer cannot decide this before it is installed.
if exist "node_modules\coffer\" goto installed
call npm install
if not "%errorlevel%"=="0" goto end

:installed
call node node_modules\coffer\bin\coffer.js deploy setup %*

:end
set "code=%errorlevel%"
goto report

:failed
set "code=1"

:report
popd
rem A double click gives no arguments: keep the messages on the screen.
if "%~1"=="" pause
exit /b %code%
