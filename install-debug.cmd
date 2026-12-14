@echo off
rem Install the debug APK on a USB-connected device.
setlocal
set "ADB=D:\AI\_engines\android-sdk\platform-tools\adb.exe"
cd /d "%~dp0"
"%ADB%" devices -l
if errorlevel 1 exit /b 1
"%ADB%" install -r -t app\build\outputs\apk\debug\app-debug.apk
exit /b %ERRORLEVEL%
