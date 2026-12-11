$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

Write-Host "=== Sistema de Farmacia MSP - Centro de Salud ===" -ForegroundColor Cyan

if (-not (Test-Path ".\dist\index.html")) {
  Write-Host "Compilando aplicacion web..." -ForegroundColor Yellow
  npm run build
}

$ips = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
  Where-Object { $_.IPAddress -ne '127.0.0.1' -and $_.PrefixOrigin -ne 'WellKnown' } |
  Select-Object -ExpandProperty IPAddress

Write-Host ""
Write-Host "Acceso local en este equipo:   http://localhost:3001" -ForegroundColor Green
foreach ($ip in $ips) {
  Write-Host "Acceso en red del centro (LAN): http://$($ip):3001" -ForegroundColor Green
}
Write-Host ""

$cloudflared = Get-Command cloudflared -ErrorAction SilentlyContinue
if ($cloudflared) {
  Write-Host "Iniciando tunel HTTPS remoto (para abrir desde cualquier lugar)..." -ForegroundColor Cyan
  Start-Process -FilePath $cloudflared.Source -ArgumentList "tunnel --url http://localhost:3001" -NoNewWindow
} else {
  Write-Host "Nota: cloudflared no encontrado; el acceso queda disponible por red local (LAN)." -ForegroundColor Yellow
}

Write-Host "Iniciando servidor unificado en puerto 3001 (Ctrl+C para detener)..." -ForegroundColor Cyan
node server/index.js
