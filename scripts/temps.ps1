# Gibt alle 3 s eine JSON-Zeile mit CPU- und GPU-Temperatur aus (wird von der App gestartet).
# GPU: nvidia-smi. CPU: LibreHardwareMonitor, falls es läuft (echte Kerntemperatur), sonst die ACPI-Thermalzone.
$ErrorActionPreference = 'SilentlyContinue'
$smi = Get-Command nvidia-smi
while ($true) {
  $o = @{}
  if ($smi) {
    $g = & nvidia-smi --query-gpu=name,temperature.gpu,utilization.gpu,fan.speed,power.draw --format=csv,noheader,nounits 2>$null | Select-Object -First 1
    if ($g) { $o.gpu = [string]$g }
  }
  $l = Get-CimInstance -Namespace root/LibreHardwareMonitor -ClassName Sensor -Filter "SensorType='Temperature'" |
    Where-Object { $_.Identifier -match 'cpu' }
  if ($l) {
    $p = $l | Where-Object { $_.Name -match 'Package' } | Select-Object -First 1
    if (-not $p) { $p = $l | Where-Object { $_.Name -match 'Core Max' } | Select-Object -First 1 }
    if (-not $p) { $p = $l | Sort-Object Value -Descending | Select-Object -First 1 }
    $o.cpu = [double]$p.Value
    $o.cpuSource = 'lhm'
  } else {
    $z = Get-CimInstance Win32_PerfFormattedData_Counters_ThermalZoneInformation
    if ($z) {
      $o.cpu = [double](($z | Measure-Object -Property HighPrecisionTemperature -Maximum).Maximum / 10 - 273.15)
      $o.cpuSource = 'acpi'
    }
  }
  [Console]::Out.WriteLine(($o | ConvertTo-Json -Compress))
  Start-Sleep -Seconds 3
}
