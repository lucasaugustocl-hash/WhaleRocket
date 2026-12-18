# Programas de terceiros

O Whale Rocket Suite é distribuído sob a GPL-3.0. O instalador e o código usam os projetos abaixo, cada um com a sua licença.

## Incluídos no instalador

| Projeto | Uso | Licença | Onde está |
|---|---|---|---|
| [FFmpeg](https://ffmpeg.org/) 6.1.1, build "essentials" do [gyan.dev](https://www.gyan.dev/ffmpeg/builds/) | Gravação, conversão de vídeo e GIF no WR Live | **GPL v3** (build com `--enable-gpl --enable-version3`) | Baixado por `scripts/baixar-binarios.ps1`. Código-fonte: <https://ffmpeg.org/releases/ffmpeg-6.1.1.tar.xz>. O Whale Rocket o executa como programa separado. |
| [LibreHardwareMonitor](https://github.com/LibreHardwareMonitor/LibreHardwareMonitor) 0.9.6 e dependências | Leitura de sensores | MPL-2.0 | `src-tauri/resources/sensors/` |
| [PawnIO](https://github.com/namazso/PawnIO) 2.2.0 | Driver assinado usado pelo LibreHardwareMonitor | Veja o projeto de origem | Baixado por `scripts/baixar-binarios.ps1`; só é instalado se o serviço não existir. |

As bibliotecas que acompanham o LibreHardwareMonitor (HidSharp, DiskInfoToolkit, RAMSPDToolkit-NDD, BlackSharp.Core e as `System.*`) têm licenças próprias, disponíveis nos projetos de origem.

## Usados na interface (empacotados no app)

| Projeto | Licença |
|---|---|
| React, React DOM | MIT |
| Tauri e plugins | MIT ou Apache-2.0 |
| Tailwind CSS, Vite | MIT |
| lucide-react (ícones) | ISC |
| jsPDF, jspdf-autotable, qrcode | MIT |
| Fontes via [Fontsource](https://fontsource.org/): Inconsolata, JetBrains Mono, Outfit, Plus Jakarta Sans, Roboto Condensed, Saira, Sora | SIL Open Font License 1.1 |

## Bibliotecas Rust

Todas as dependências estão em `src-tauri/Cargo.lock` e `cofre-host/Cargo.lock`. Para listar as licenças: `cargo install cargo-license` e depois `cargo license` em cada pasta.

## Antes de publicar uma Release

Confirme as licenças marcadas como "veja o projeto de origem" e reproduza aqui o texto exigido por cada uma, se houver.
