@echo off
setlocal
cd /d "%~dp0"
if not exist "descriptive-review-worker\worker.mjs" goto wrong_folder
if not exist "descriptive-review-worker\review.mjs" goto wrong_folder
where node >nul 2>nul
if errorlevel 1 goto missing_tools
where curl.exe >nul 2>nul
if errorlevel 1 goto missing_tools
set "CAMPUS_UPDATE_PORT=14551"
if defined CAMPUS_REVIEW_PORT set "CAMPUS_UPDATE_PORT=%CAMPUS_REVIEW_PORT%"
curl.exe --silent --noproxy "*" --max-time 2 "http://127.0.0.1:%CAMPUS_UPDATE_PORT%" >nul 2>nul
if not errorlevel 1 (
  echo Stop the existing review program with Ctrl+C, then run this updater again.
  pause
  exit /b 1
)
echo Downloading the updated review program...
curl.exe --fail --location --retry 2 "https://raw.githubusercontent.com/MessiahSastry/Question-Bank/main/descriptive-review-worker/worker.mjs" --output "descriptive-review-worker\.worker-update.mjs"
if errorlevel 1 goto update_failed
curl.exe --fail --location --retry 2 "https://raw.githubusercontent.com/MessiahSastry/Question-Bank/main/descriptive-review-worker/review.mjs" --output "descriptive-review-worker\.review-update.mjs"
if errorlevel 1 goto update_failed
node --check "descriptive-review-worker\.worker-update.mjs"
if errorlevel 1 goto update_failed
node --check "descriptive-review-worker\.review-update.mjs"
if errorlevel 1 goto update_failed
copy /y "descriptive-review-worker\worker.mjs" "descriptive-review-worker\.worker-backup.mjs" >nul
if errorlevel 1 goto update_failed
copy /y "descriptive-review-worker\review.mjs" "descriptive-review-worker\.review-backup.mjs" >nul
if errorlevel 1 goto update_failed
copy /y "descriptive-review-worker\.worker-update.mjs" "descriptive-review-worker\worker.mjs" >nul
if errorlevel 1 goto update_failed
copy /y "descriptive-review-worker\.review-update.mjs" "descriptive-review-worker\review.mjs" >nul
if errorlevel 1 goto update_failed
del /q "descriptive-review-worker\.worker-update.mjs" "descriptive-review-worker\.review-update.mjs" "descriptive-review-worker\.worker-backup.mjs" "descriptive-review-worker\.review-backup.mjs" >nul 2>nul
echo Update complete. Your saved ChatGPT sign-in and school pairing are preserved.
echo Starting the review program. Keep this window open while reviewing.
call npm --prefix descriptive-review-worker start
endlocal
exit /b

:update_failed
if exist "descriptive-review-worker\.worker-backup.mjs" copy /y "descriptive-review-worker\.worker-backup.mjs" "descriptive-review-worker\worker.mjs" >nul
if exist "descriptive-review-worker\.review-backup.mjs" copy /y "descriptive-review-worker\.review-backup.mjs" "descriptive-review-worker\review.mjs" >nul
del /q "descriptive-review-worker\.worker-update.mjs" "descriptive-review-worker\.review-update.mjs" "descriptive-review-worker\.worker-backup.mjs" "descriptive-review-worker\.review-backup.mjs" >nul 2>nul
echo The update could not finish. Your saved sign-in and pairing were not changed.
pause
exit /b 1

:wrong_folder
echo Save this updater in your existing Question-Bank-main folder, then run it again.
pause
exit /b 1

:missing_tools
echo Node.js and Windows curl are needed. Use the laptop where the review program was installed.
pause
exit /b 1
