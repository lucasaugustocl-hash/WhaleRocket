# Arquitetura

Aplicativo desktop **Tauri 2**: interface em **React 19 + TypeScript + Tailwind 4** (Vite) e núcleo em **Rust**. Só Windows (10 e 11, 64 bits).

```
WhaleRocket/
├─ src/                  Interface (React)
│  ├─ pages/             Uma tela por módulo do menu
│  ├─ components/        Componentes, janelas secundárias e widgets
│  ├─ context/           TelemetryContext: única fonte de CPU, GPU, RAM e temperaturas
│  └─ types/ lib/        Tipos e utilitários (PDF, senhas)
├─ src-tauri/            Núcleo em Rust
│  ├─ src/               Módulos (tabela abaixo)
│  └─ resources/         sensors (LibreHardwareMonitor), drivers e video (baixados por script)
├─ setup-wizard/         Instalador e desinstalador (outro app Tauri)
├─ cofre-host/           Ponte das mensagens nativas do navegador para o WR Cofre
├─ extension/            Extensão do WR Cofre (Chromium e Firefox)
├─ connect/              Protocolo do WR Connect (app Android em outro repositório)
├─ scripts/              Versão única e download dos binários de terceiros
└─ tests/                Testes da interface e da regra de versão
```

## Módulos em Rust (`src-tauri/src`)

| Arquivo | Função |
|---|---|
| `system_info.rs`, `temperatures.rs`, `hardware.rs` | Painel, sensores e inventário (sensores via `resources/sensors/worker.ps1` e LibreHardwareMonitor) |
| `network.rs`, `diagnostics.rs` | Tráfego, conexões, SMART, bateria, benchmark de disco, tarefas agendadas |
| `startup.rs`, `programs.rs`, `optimize.rs` | Inicialização, programas instalados, plano de energia, ponto de restauração, SFC e DISM |
| `cleaner.rs` | Limpeza Rocket (`run_safe_cleanup`, lista fixa `SAFE_CLEANUP`) e memória |
| `gaming.rs`, `gaming_extras.rs` | Modo Gamer, Overlay de FPS (ETW, sem injeção), áudio, clipe e sincronização de perfil |
| `power_boost.rs`, `tweaks.rs` | Energia e registro **com volta garantida** (veja abaixo) |
| `suite_pro.rs` | Modos de ambiente (Equilibrado, Gamer, Economia) |
| `widgets.rs`, `wallpaper.rs`, `boot.rs` | Widgets na área de trabalho, wallpaper animado, Rocket Boot |
| `live.rs` | Captura de foto, vídeo e tela, OCR e GIF |
| `cofre.rs`, `cofre_bridge.rs` | Cofre criptografado e ponte com a extensão |
| `connect.rs`, `connect_cmd.rs` | Servidor local do WR Connect e canal de comandos |
| `hotkeys.rs`, `lib.rs` | Atalhos globais, bandeja, janelas e registro dos comandos |

## Princípios que não mudam

- **Reversível:** o que o app altera no Windows é guardado antes (`RestoreSnapshot`, `power_restore.json`) e desfeito ao desligar, ao sair, ao abrir depois de uma queda e na desinstalação. Ao desfazer, volta o valor que existia, nunca um padrão fixo.
- **Um dono por mudança de energia:** `power_boost::begin("jogo" | "auto")` e `end(...)`. Só o último dono a sair restaura.
- **Telemetria única:** widgets e telas leem do `TelemetryContext`. Nada consulta o hardware por conta própria.
- **Sem segredos em log, evento ou erro.**
- **Janelas secundárias** usam sempre `index.html` puro e são roteadas pelo nome da janela.
- **Elevação:** em release, o manifesto exige administrador. Em desenvolvimento não, para não quebrar o Vite.
- **O overlay do jogo fica estacionado:** é criado uma vez e só se move. Mostrar, esconder ou criar janelas por cima de um jogo em tela cheia faz o Windows minimizá-lo.

## WR Connect

O PC abre um servidor local (TLS autoassinado, pareamento por QR) e o celular pede. Níveis de acesso: Só leitura, Básico e Completo. Reiniciar e desligar pedem aprovação e contagem de 30 s. Detalhes em [connect/PROTOCOLO.md](../connect/PROTOCOLO.md).
