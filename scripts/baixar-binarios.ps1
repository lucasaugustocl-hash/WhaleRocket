# Baixa os dois programas de terceiros que não ficam no repositório e confere o SHA256 de cada um.
#   ffmpeg 6.1.1 (build "essentials" do gyan.dev, GPL v3) -> src-tauri\resources\video\ffmpeg.exe
#   PawnIO 2.2.0 (driver de sensores)                      -> src-tauri\resources\drivers\PawnIO_setup.exe
# Uso: powershell -ExecutionPolicy Bypass -File scripts\baixar-binarios.ps1

$raiz = Split-Path -Parent $PSScriptRoot
$temp = Join-Path ([IO.Path]::GetTempPath()) ("wr-binarios-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $temp | Out-Null

function Conferir($arquivo, $esperado) {
    $real = (Get-FileHash -Algorithm SHA256 -LiteralPath $arquivo).Hash
    if ($real -ne $esperado) {
        throw "SHA256 diferente em $arquivo`n  esperado: $esperado`n  recebido: $real"
    }
}

try {
    $video = Join-Path $raiz 'src-tauri\resources\video'
    $drivers = Join-Path $raiz 'src-tauri\resources\drivers'
    New-Item -ItemType Directory -Force -Path $video, $drivers | Out-Null

    # PawnIO
    $pawn = Join-Path $drivers 'PawnIO_setup.exe'
    Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/namazso/PawnIO.Setup/releases/download/2.2.0/PawnIO_setup.exe' -OutFile $pawn
    Conferir $pawn '1F519A22E47187F70A1379A48CA604981C4FCF694F4E65B734AAA74A9FBA3032'

    # ffmpeg
    $zip = Join-Path $temp 'ffmpeg.zip'
    Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/GyanD/codexffmpeg/releases/download/6.1.1/ffmpeg-6.1.1-essentials_build.zip' -OutFile $zip
    Expand-Archive -LiteralPath $zip -DestinationPath $temp
    $exe = Get-ChildItem -Path $temp -Recurse -Filter ffmpeg.exe | Select-Object -First 1
    if (-not $exe) { throw 'ffmpeg.exe não encontrado dentro do pacote baixado.' }
    Conferir $exe.FullName '04E1307997530F9CF2FE35CBA2CA7E8875CA91DA02F89D6C7243DF819C94AD00'
    Copy-Item -LiteralPath $exe.FullName -Destination (Join-Path $video 'ffmpeg.exe') -Force

    Write-Host 'Pronto: ffmpeg.exe e PawnIO_setup.exe baixados e conferidos.'
}
finally {
    Remove-Item -LiteralPath $temp -Recurse -Force -ErrorAction SilentlyContinue
}
