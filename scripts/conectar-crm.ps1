# Conecta el CRM a Claude Code (Windows) con TU clave personal.
# La clave se crea en el CRM: Ajustes -> Claude Code -> Crear clave. Se pega aqui, nunca en el chat.
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)
$Url = 'SIN-PUBLICAR'
Write-Host ''
Write-Host "Conectar el CRM de OSS Consulting a Claude Code"
Write-Host '1. Entra al CRM -> Ajustes -> Claude Code -> Crear clave y copiala.'
Write-Host '2. Pegala aqui (no se ve mientras la pegas) y presiona Enter.'
$seguro = Read-Host 'Clave' -AsSecureString
$Clave = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($seguro)).Trim()
if ($Clave -match 'crmoss_[0-9a-f]{64}') { $Clave = $Matches[0] } else { Write-Host 'Esa no parece la clave del CRM (empieza con crmoss_).'; Read-Host 'Enter para cerrar'; exit 1 }
Write-Host 'Probando la clave...'
try {
  $cuerpo = '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"crm_quien_soy","arguments":{}}}'
  $r = Invoke-WebRequest -Uri $Url -Method Post -Body $cuerpo -ContentType 'application/json' -Headers @{ Authorization = "Bearer $Clave" } -UseBasicParsing -TimeoutSec 30
  if ($r.Content -notmatch 'hoy_lima') { throw 'no' }
} catch { Write-Host 'El CRM no acepto la clave (vencida o revocada). Crea otra y vuelve a intentar.'; Read-Host 'Enter para cerrar'; exit 1 }
function A-Hash($o) {
  if ($o -is [System.Management.Automation.PSCustomObject]) { $h = @{}; foreach ($p in $o.PSObject.Properties) { $h[$p.Name] = A-Hash $p.Value }; return $h }
  elseif ($o -is [System.Collections.IEnumerable] -and -not ($o -is [string])) { return @($o | ForEach-Object { A-Hash $_ }) }
  else { return $o }
}
$ruta = Join-Path (Get-Location) '.mcp.json'
$datos = @{ mcpServers = @{} }
if (Test-Path $ruta) { try { $datos = A-Hash (Get-Content $ruta -Raw | ConvertFrom-Json) } catch { Move-Item $ruta "$ruta.respaldo" -Force; $datos = @{ mcpServers = @{} } } }
if (-not $datos.ContainsKey('mcpServers')) { $datos.mcpServers = @{} }
$datos.mcpServers['crm-oss'] = @{ type = 'http'; url = $Url; headers = @{ Authorization = "Bearer $Clave" } }
[IO.File]::WriteAllText($ruta, ($datos | ConvertTo-Json -Depth 10), (New-Object Text.UTF8Encoding $false))
Remove-Variable Clave
Write-Host ''
Write-Host 'CRM conectado. Abre Claude Code en esta carpeta y acepta el conector crm-oss.'
Write-Host 'No compartas esta carpeta: .mcp.json tiene tu clave.'
Read-Host 'Enter para cerrar'
