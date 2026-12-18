use serde::{Deserialize, Serialize};
use std::os::windows::process::CommandExt;
use std::process::Command;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Debug, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct NetworkOverview {
    pub connected: bool,
    pub connection_type: String, // "Wi-Fi" | "Ethernet" | "Desconectado"
    pub adapter_name: String,
    pub network_name: String,
    pub profile_category: String, // "Privada" | "Pública" | "Domínio"
    pub local_ip: String,
    pub gateway: String,
    pub dns_servers: Vec<String>,
    pub link_speed_mbps: u64,
    pub wifi_signal_percent: Option<u32>,
    pub wifi_auth: Option<String>,
    pub wifi_band: Option<String>,
    pub wifi_channel: Option<String>,
    pub security_status: String, // "Segura" | "Atenção" | "Insegura"
    pub security_reason: String,
    pub public_ip: String,
    pub isp: String,
    pub location: String,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpeedTestResult {
    pub engine_label: String,
    pub server_name: String,
    pub server_location: String,
    pub ping_ms: f64,
    pub download_mbps: f64,
    pub upload_mbps: f64,
    pub tested_at: String,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PingTargetResult {
    pub label: String,
    pub host: String,
    pub avg_ms: Option<f64>,
    pub min_ms: Option<f64>,
    pub max_ms: Option<f64>,
    pub jitter_ms: Option<f64>,
    pub loss_percent: u32,
    pub online: bool,
}

const NETWORK_INFO_SCRIPT: &str = r#"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$ErrorActionPreference = 'SilentlyContinue'

$profile = Get-NetConnectionProfile | Where-Object { $_.IPv4Connectivity -eq 'Internet' } | Select-Object -First 1
if (-not $profile) {
  $profile = Get-NetConnectionProfile | Select-Object -First 1
}

$connected = [bool]$profile
$adapterName = ''
$netName = ''
$cat = 'Pública'
$localIp = '—'
$gateway = '—'
$dnsList = @()
$linkMbps = [uint64]0
$connType = 'Desconectado'

if ($profile) {
  $adapterName = [string]$profile.InterfaceAlias
  $netName = [string]$profile.Name
  $cat = switch ([string]$profile.NetworkCategory) {
    'Private' { 'Privada' }
    'DomainAuthenticated' { 'Domínio' }
    default { 'Pública' }
  }

  $ipCfg = Get-NetIPConfiguration -InterfaceIndex $profile.InterfaceIndex
  if ($ipCfg) {
    if ($ipCfg.IPv4Address) { $localIp = [string]$ipCfg.IPv4Address[0].IPAddress }
    if ($ipCfg.IPv4DefaultGateway) { $gateway = [string]$ipCfg.IPv4DefaultGateway[0].NextHop }
    if ($ipCfg.DNSServer) {
      $dnsList = @($ipCfg.DNSServer | Where-Object { $_.AddressFamily -eq 2 } | ForEach-Object { $_.ServerAddresses } | Select-Object -Unique)
    }
  }

  $nic = Get-NetAdapter -InterfaceIndex $profile.InterfaceIndex
  if ($nic) {
    if ($nic.LinkSpeed) {
      $raw = [string]$nic.LinkSpeed
      if ($raw -match '([\d\.]+)\s*Gbps') { $linkMbps = [uint64]([double]$Matches[1] * 1000) }
      elseif ($raw -match '([\d\.]+)\s*Mbps') { $linkMbps = [uint64]([double]$Matches[1]) }
    }
    if ($nic.PhysicalMediaType -match '802\.11|Wi-Fi|Wireless' -or $adapterName -match 'Wi-Fi|Wireless|WLAN') {
      $connType = 'Wi-Fi'
    } else {
      $connType = 'Ethernet'
    }
  }
}

$wifiSignal = $null
$wifiAuth = $null
$wifiBand = $null
$wifiChannel = $null

if ($connType -eq 'Wi-Fi') {
  $wlan = netsh wlan show interfaces
  foreach ($line in $wlan) {
    if ($line -match '^\s*SSID\s*:\s*(.+)$' -and $line -notmatch 'BSSID') {
      $netName = $Matches[1].Trim()
    } elseif ($line -match '^\s*(Signal|Sinal)\s*:\s*(\d+)%') {
      $wifiSignal = [uint32]$Matches[2]
    } elseif ($line -match '^\s*(Authentication|Autentica.+?)\s*:\s*(.+)$') {
      $wifiAuth = $Matches[2].Trim()
    } elseif ($line -match '^\s*(Channel|Canal)\s*:\s*(\d+)') {
      $ch = [int]$Matches[2]
      $wifiChannel = [string]$ch
      $wifiBand = if ($ch -le 14) { '2.4 GHz' } elseif ($ch -le 177) { '5 GHz' } else { '6 GHz' }
    }
  }
}

$secStatus = 'Segura'
$secReason = 'Conexão cabeada (Ethernet) protegida.'
if (-not $connected) {
  $secStatus = 'Atenção'
  $secReason = 'Sem conexão ativa com a internet.'
} elseif ($connType -eq 'Wi-Fi') {
  $authStr = [string]$wifiAuth
  if ($authStr -match 'WPA3') {
    $secStatus = 'Segura'
    $secReason = "Wi-Fi protegido com criptografia moderna ($authStr)."
  } elseif ($authStr -match 'WPA2') {
    $secStatus = 'Segura'
    $secReason = "Wi-Fi protegido com criptografia forte ($authStr)."
  } elseif ($authStr -match 'Open|Aberta|WEP') {
    $secStatus = 'Insegura'
    $secReason = "Rede Wi-Fi sem criptografia forte ($authStr). Evite dados sensíveis."
  } else {
    $secStatus = 'Atenção'
    $secReason = "Protocolo de segurança: $(if ($authStr) { $authStr } else { 'Desconhecido' })."
  }
  if ($cat -eq 'Pública' -and $secStatus -eq 'Segura') {
    $secReason += ' Perfil do Windows está como Rede Pública.'
  }
}

$pubIp = '—'
$isp = '—'
$loc = '—'
if ($connected) {
  try {
    $geo = Invoke-RestMethod -Uri 'https://ipwho.is/' -TimeoutSec 4
    if ($geo -and $geo.success) {
      $pubIp = [string]$geo.ip
      $isp = [string]$geo.connection.isp
      $parts = @($geo.city, $geo.region_code, $geo.country) | Where-Object { $_ }
      $loc = ($parts -join ', ')
    }
  } catch {}
}

$out = [ordered]@{
  connected = $connected
  connectionType = $connType
  adapterName = $adapterName
  networkName = $netName
  profileCategory = $cat
  localIp = $localIp
  gateway = $gateway
  dnsServers = @($dnsList)
  linkSpeedMbps = $linkMbps
  wifiSignalPercent = $wifiSignal
  wifiAuth = $wifiAuth
  wifiBand = $wifiBand
  wifiChannel = $wifiChannel
  securityStatus = $secStatus
  securityReason = $secReason
  publicIp = $pubIp
  isp = $isp
  location = $loc
}

$out | ConvertTo-Json -Depth 4 -Compress
"#;

#[tauri::command]
pub async fn get_network_overview() -> Result<NetworkOverview, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let output = Command::new("powershell.exe")
            .args([
                "-NoProfile",
                "-ExecutionPolicy",
                "Bypass",
                "-Command",
                NETWORK_INFO_SCRIPT,
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("Falha ao consultar rede: {}", e))?;

        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if stdout.is_empty() {
            return Err("Não foi possível ler os dados da rede.".to_string());
        }

        serde_json::from_str::<NetworkOverview>(&stdout)
            .map_err(|e| format!("Falha ao interpretar informações de rede: {}", e))
    })
    .await
    .map_err(|e| format!("Erro interno de rede: {}", e))?
}

#[tauri::command]
pub async fn run_speed_test(engine: Option<String>) -> Result<SpeedTestResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let eng = engine.unwrap_or_else(|| "speedtest".to_string());
        let (engine_label, ping_host, dl_streams, ul_streams, mode_tag) = match eng.as_str() {
            "cloudflare" => ("Cloudflare Speed", "1.1.1.1", 6u32, 4u32, "cloudflare"),
            "google" => ("Google / M-Lab", "8.8.8.8", 6u32, 4u32, "google"),
            _ => ("Speedtest", "1.1.1.1", 8u32, 6u32, "speedtest"),
        };

        let script = format!(
            r#"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 -bor [Net.SecurityProtocolType]::Tls13
[Net.ServicePointManager]::DefaultConnectionLimit = 64
[Net.ServicePointManager]::Expect100Continue = $false
[Net.ServicePointManager]::UseNagleAlgorithm = $false
$ErrorActionPreference = 'Stop'

$serverName = '{engine_label}'
$serverLoc = 'Servidor Local (Automático)'
$pingTarget = '{ping_host}'

if ('{mode_tag}' -eq 'speedtest') {{
  try {{
    $stServers = Invoke-RestMethod -Uri 'https://www.speedtest.net/api/js/servers?engine=js&limit=3' -TimeoutSec 4 -Headers @{{ 'User-Agent' = 'Mozilla/5.0 WhaleRocket/0.10' }}
    if ($stServers -and $stServers.Count -gt 0) {{
      $top = $stServers[0]
      if ($top.sponsor) {{ $serverName = [string]$top.sponsor }}
      $city = [string]$top.name
      $country = [string]$top.country
      if ($city -or $country) {{ $serverLoc = "$city, $country".Trim(', ') }}
      if ($top.host) {{
        $hOnly = ([string]$top.host).Split(':')[0]
        if ($hOnly) {{ $pingTarget = $hOnly }}
      }}
    }}
  }} catch {{}}
}} elseif ('{mode_tag}' -eq 'google') {{
  try {{
    $mlab = Invoke-RestMethod -Uri 'https://locate.measurementlab.net/v2/nearest/ndt/ndt7' -TimeoutSec 4 -Headers @{{ 'User-Agent' = 'WhaleRocket/0.10' }}
    if ($mlab.results -and $mlab.results.Count -gt 0) {{
      $top = $mlab.results[0]
      $serverName = [string]$top.machine
      $city = [string]$top.location.city
      $country = [string]$top.location.country
      if ($city -or $country) {{ $serverLoc = "$city, $country".Trim(', ') }}
    }}
  }} catch {{}}
}} else {{
  try {{
    $cfMeta = Invoke-RestMethod -Uri 'https://speed.cloudflare.com/meta' -TimeoutSec 4 -Headers @{{ 'User-Agent' = 'WhaleRocket/0.10' }}
    if ($cfMeta) {{
      if ($cfMeta.colo) {{ $serverName = "Cloudflare ($($cfMeta.colo))" }}
      if ($cfMeta.city -or $cfMeta.country) {{ $serverLoc = "$($cfMeta.city), $($cfMeta.country)".Trim(', ') }}
    }}
  }} catch {{}}
}}

$pingMs = 0.0
try {{
  $pings = @(Test-Connection -ComputerName $pingTarget -Count 4 -ErrorAction SilentlyContinue)
  if ($pings.Count -eq 0 -and $pingTarget -ne '1.1.1.1') {{
    $pings = @(Test-Connection -ComputerName '1.1.1.1' -Count 4 -ErrorAction SilentlyContinue)
  }}
  if ($pings.Count -gt 0) {{
    $times = @($pings | ForEach-Object {{ [double]$_.ResponseTime }} | Sort-Object)
    # Use minimum/best RTT like Speedtest.net (filters single jitter spikes)
    $pingMs = [math]::Round($times[0], 1)
  }}
}} catch {{}}

$csCode = @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;

public static class WrSpeedEngine {{
    private static HttpClient CreateClient() {{
        var handler = new HttpClientHandler {{
            AutomaticDecompression = DecompressionMethods.None,
            UseProxy = true,
            MaxConnectionsPerServer = 64
        }};
        var client = new HttpClient(handler);
        client.Timeout = TimeSpan.FromSeconds(15);
        client.DefaultRequestHeaders.TryAddWithoutValidation("User-Agent", "WhaleRocket/0.10");
        client.DefaultRequestHeaders.TryAddWithoutValidation("Cache-Control", "no-cache");
        return client;
    }}

    public static double MeasureDownloadMbps(int streams, int durationMs, int warmupMs) {{
        using (var client = CreateClient())
        using (var cts = new CancellationTokenSource(durationMs + 500)) {{
            long totalBytes = 0;
            var sw = Stopwatch.StartNew();
            var tasks = new List<Task>();

            for (int i = 0; i < streams; i++) {{
                int streamId = i;
                tasks.Add(Task.Run(async () => {{
                    var buf = new byte[262144]; // 256 KB reusable buffer (zero GC pressure)
                    while (!cts.IsCancellationRequested && sw.ElapsedMilliseconds < durationMs) {{
                        try {{
                            var url = "https://speed.cloudflare.com/__down?bytes=50000000&s=" + streamId + "&t=" + Stopwatch.GetTimestamp();
                            using (var resp = await client.GetAsync(url, HttpCompletionOption.ResponseHeadersRead, cts.Token))
                            using (var stream = await resp.Content.ReadAsStreamAsync()) {{
                                while (!cts.IsCancellationRequested && sw.ElapsedMilliseconds < durationMs) {{
                                    int n = await stream.ReadAsync(buf, 0, buf.Length, cts.Token);
                                    if (n <= 0) break;
                                    Interlocked.Add(ref totalBytes, n);
                                }}
                            }}
                        }} catch {{
                            if (cts.IsCancellationRequested) break;
                            Thread.Sleep(50);
                        }}
                    }}
                }}));
            }}

            var windowMbps = new List<double>();
            long prevBytes = 0;
            long prevMs = 0;
            while (sw.ElapsedMilliseconds < durationMs) {{
                Thread.Sleep(250);
                long nowMs = sw.ElapsedMilliseconds;
                long nowBytes = Interlocked.Read(ref totalBytes);
                if (nowMs >= warmupMs && prevMs >= warmupMs && nowMs > prevMs) {{
                    double dt = (nowMs - prevMs) / 1000.0;
                    double mbps = ((nowBytes - prevBytes) * 8.0) / dt / 1000000.0;
                    if (mbps > 0.1) windowMbps.Add(mbps);
                }}
                prevBytes = nowBytes;
                prevMs = nowMs;
            }}

            cts.Cancel();
            try {{ Task.WaitAll(tasks.ToArray(), 1000); }} catch {{}}

            if (windowMbps.Count == 0) {{
                double sec = Math.Max(0.1, sw.Elapsed.TotalSeconds);
                return Math.Round((Interlocked.Read(ref totalBytes) * 8.0) / sec / 1000000.0, 2);
            }}

            // Discard bottom 25% ramp-up/jitter slices (Ookla/Cloudflare sustained throughput method)
            windowMbps.Sort();
            int skip = windowMbps.Count / 4;
            var topSlices = windowMbps.Skip(skip).ToList();
            return Math.Round(topSlices.Average(), 2);
        }}
    }}

    public static double MeasureUploadMbps(int streams, int durationMs, int warmupMs) {{
        using (var client = CreateClient())
        using (var cts = new CancellationTokenSource(durationMs + 1000)) {{
            var payload = new byte[4 * 1024 * 1024]; // 4 MB chunk per request
            new Random(42).NextBytes(payload);
            long totalBytes = 0;
            var sw = Stopwatch.StartNew();
            var tasks = new List<Task>();

            for (int i = 0; i < streams; i++) {{
                tasks.Add(Task.Run(async () => {{
                    while (!cts.IsCancellationRequested && sw.ElapsedMilliseconds < durationMs) {{
                        try {{
                            using (var content = new ByteArrayContent(payload)) {{
                                var resp = await client.PostAsync("https://speed.cloudflare.com/__up", content, cts.Token);
                                resp.Dispose();
                                Interlocked.Add(ref totalBytes, payload.Length);
                            }}
                        }} catch {{
                            if (cts.IsCancellationRequested) break;
                            Thread.Sleep(50);
                        }}
                    }}
                }}));
            }}

            long warmupBytes = 0;
            long warmupActualMs = 0;
            while (sw.ElapsedMilliseconds < durationMs) {{
                Thread.Sleep(200);
                if (warmupActualMs == 0 && sw.ElapsedMilliseconds >= warmupMs) {{
                    warmupActualMs = sw.ElapsedMilliseconds;
                    warmupBytes = Interlocked.Read(ref totalBytes);
                }}
            }}

            long endMs = sw.ElapsedMilliseconds;
            long endBytes = Interlocked.Read(ref totalBytes);
            cts.Cancel();
            try {{ Task.WaitAll(tasks.ToArray(), 1000); }} catch {{}}

            double measuredBytes = (warmupActualMs > 0 && endBytes > warmupBytes) ? (endBytes - warmupBytes) : endBytes;
            double measuredSec = (warmupActualMs > 0 && endBytes > warmupBytes) ? ((endMs - warmupActualMs) / 1000.0) : (endMs / 1000.0);
            if (measuredSec < 0.1) measuredSec = 0.1;
            return Math.Round((measuredBytes * 8.0) / measuredSec / 1000000.0, 2);
        }}
    }}
}}
'@

Add-Type -TypeDefinition $csCode -ReferencedAssemblies @('System.Net.Http', 'System.Core')
$dlMbps = [WrSpeedEngine]::MeasureDownloadMbps({dl_streams}, 6500, 1200)
$ulMbps = [WrSpeedEngine]::MeasureUploadMbps({ul_streams}, 5500, 900)

$res = [ordered]@{{
  engineLabel = '{engine_label}'
  serverName = $serverName
  serverLocation = $serverLoc
  pingMs = $pingMs
  downloadMbps = $dlMbps
  uploadMbps = $ulMbps
  testedAt = (Get-Date).ToString('HH:mm:ss')
}}
$res | ConvertTo-Json -Compress
"#,
            engine_label = engine_label,
            mode_tag = mode_tag,
            ping_host = ping_host,
            dl_streams = dl_streams,
            ul_streams = ul_streams
        );

        let output = Command::new("powershell.exe")
            .args([
                "-NoProfile",
                "-ExecutionPolicy",
                "Bypass",
                "-Command",
                &script,
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("Falha ao iniciar teste de velocidade: {}", e))?;

        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if !output.status.success() || stdout.is_empty() {
            return Err(
                "Não foi possível concluir o teste de velocidade. Verifique sua conexão com a internet."
                    .to_string(),
            );
        }

        serde_json::from_str::<SpeedTestResult>(&stdout)
            .map_err(|e| format!("Falha ao ler resultado do teste: {}", e))
    })
    .await
    .map_err(|e| format!("Erro interno no teste de velocidade: {}", e))?
}

#[tauri::command]
pub async fn run_ping_check() -> Result<Vec<PingTargetResult>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let script = r#"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$targets = @(
  @{ label = 'Google DNS'; host = '8.8.8.8' },
  @{ label = 'Cloudflare'; host = '1.1.1.1' },
  @{ label = 'Google Web'; host = 'google.com' },
  @{ label = 'YouTube'; host = 'youtube.com' },
  @{ label = 'GitHub'; host = 'github.com' }
)
$sent = 4
$out = @()
foreach ($t in $targets) {
  $p = @(Test-Connection -ComputerName $t.host -Count $sent -ErrorAction SilentlyContinue)
  $recv = $p.Count
  $loss = [uint32]([math]::Round((($sent - $recv) / $sent) * 100))
  if ($recv -gt 0) {
    $times = @($p | ForEach-Object { [double]$_.ResponseTime })
    $avg = [math]::Round((($times | Measure-Object -Average).Average), 1)
    $min = [math]::Round((($times | Measure-Object -Minimum).Minimum), 1)
    $max = [math]::Round((($times | Measure-Object -Maximum).Maximum), 1)
    $jitter = 0.0
    if ($times.Count -gt 1) {
      $diffs = @()
      for ($i = 1; $i -lt $times.Count; $i++) {
        $diffs += [math]::Abs($times[$i] - $times[$i - 1])
      }
      $jitter = [math]::Round((($diffs | Measure-Object -Average).Average), 1)
    }
    $out += [ordered]@{
      label = $t.label
      host = $t.host
      avgMs = $avg
      minMs = $min
      maxMs = $max
      jitterMs = $jitter
      lossPercent = $loss
      online = $true
    }
  } else {
    $out += [ordered]@{
      label = $t.label
      host = $t.host
      avgMs = $null
      minMs = $null
      maxMs = $null
      jitterMs = $null
      lossPercent = [uint32]100
      online = $false
    }
  }
}
ConvertTo-Json -InputObject @($out) -Compress
"#;

        let output = Command::new("powershell.exe")
            .args([
                "-NoProfile",
                "-ExecutionPolicy",
                "Bypass",
                "-Command",
                script,
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("Falha ao medir ping: {}", e))?;

        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        serde_json::from_str::<Vec<PingTargetResult>>(&stdout)
            .map_err(|e| format!("Falha ao interpretar latência: {}", e))
    })
    .await
    .map_err(|e| format!("Erro interno ao medir ping: {}", e))?
}

#[tauri::command]
pub async fn set_dns_preset(adapter_name: String, preset: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let escaped = adapter_name.replace('\'', "''");
        let cmd = match preset.as_str() {
            "google" => format!(
                "Set-DnsClientServerAddress -InterfaceAlias '{}' -ServerAddresses ('8.8.8.8','8.8.4.4')",
                escaped
            ),
            "cloudflare" => format!(
                "Set-DnsClientServerAddress -InterfaceAlias '{}' -ServerAddresses ('1.1.1.1','1.0.0.1')",
                escaped
            ),
            "quad9" => format!(
                "Set-DnsClientServerAddress -InterfaceAlias '{}' -ServerAddresses ('9.9.9.9','149.112.112.112')",
                escaped
            ),
            "auto" => format!(
                "Set-DnsClientServerAddress -InterfaceAlias '{}' -ResetServerAddresses",
                escaped
            ),
            _ => return Err("Perfil de DNS inválido.".to_string()),
        };

        let output = Command::new("powershell.exe")
            .args(["-NoProfile", "-Command", &cmd])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("Falha ao aplicar DNS: {}", e))?;

        if output.status.success() {
            let label = match preset.as_str() {
                "google" => "Google DNS (8.8.8.8)",
                "cloudflare" => "Cloudflare DNS (1.1.1.1)",
                "quad9" => "Quad9 Segurança (9.9.9.9)",
                _ => "DNS Automático (ISP)",
            };
            Ok(format!("DNS alterado para {} com sucesso.", label))
        } else {
            Err(
                "Não foi possível alterar o DNS. Feche e abra o Whale Rocket novamente e tente de novo."
                    .to_string(),
            )
        }
    })
    .await
    .map_err(|e| format!("Erro interno ao alterar DNS: {}", e))?
}

#[tauri::command]
pub fn save_report_pdf(filename: String, bytes: Vec<u8>) -> Result<String, String> {
    let safe_name: String = filename
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_' || *c == '.')
        .collect();
    let final_name = if safe_name.ends_with(".pdf") {
        safe_name
    } else {
        format!("{}.pdf", safe_name)
    };

    let downloads = std::env::var_os("USERPROFILE")
        .map(std::path::PathBuf::from)
        .map(|home| home.join("Downloads"))
        .ok_or_else(|| "Pasta Downloads não encontrada.".to_string())?;

    let _ = std::fs::create_dir_all(&downloads);
    let target = downloads.join(&final_name);
    std::fs::write(&target, &bytes)
        .map_err(|e| format!("Não foi possível salvar o PDF: {}", e))?;

    let path_str = target.to_string_lossy().to_string();
    let _ = Command::new("explorer.exe")
        .raw_arg(format!("/select,\"{}\"", path_str))
        .spawn();

    Ok(path_str)
}
