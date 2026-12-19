@echo off
rem Pasang API key Resend ke server sinkron Integrax.
rem Cara pakai: salin (copy) API key dari resend.com/api-keys, lalu klik dua kali file ini.
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$k = ((Get-Clipboard -Raw) -as [string]); if ($k) { $k = $k.Trim() };" ^
  "if (-not $k -or $k -notmatch '^re_[A-Za-z0-9_]{10,}$') { Write-Host ''; Write-Host 'Isi clipboard bukan API key Resend (harus diawali re_). Salin key-nya dulu lalu jalankan lagi.' -ForegroundColor Red; exit 1 };" ^
  "Write-Host ('Key terbaca: ' + $k.Substring(0,6) + '... (' + $k.Length + ' karakter). Memasang...');" ^
  "$k | npx.cmd wrangler secret put RESEND_API_KEY --name integrax-sync"
echo.
pause
