@echo off
rem Offline build entry for Windows. settings.gradle forces offline mode.
rem Override JAVA_HOME / ANDROID_HOME / GRADLE_USER_HOME / GRADLE_BIN as needed.
setlocal
if not defined JAVA_HOME set "JAVA_HOME=D:\AI\_engines\jdk-21.0.12.1+1"
if not defined ANDROID_HOME set "ANDROID_HOME=D:\AI\_engines\android-sdk"
if not defined ANDROID_SDK_ROOT set "ANDROID_SDK_ROOT=%ANDROID_HOME%"
if not defined GRADLE_USER_HOME set "GRADLE_USER_HOME=D:\AI\_engines\gradle-home"
set "PATH=%JAVA_HOME%\bin;%PATH%"
cd /d "%~dp0"
if not defined GRADLE_BIN set "GRADLE_BIN=D:\AI\_engines\gradle-8.9\bin\gradle.bat"
if exist "%GRADLE_BIN%" (
  call "%GRADLE_BIN%" --no-daemon %* :app:assembleDebug
) else (
  call gradle.bat --no-daemon %* :app:assembleDebug
)
exit /b %ERRORLEVEL%