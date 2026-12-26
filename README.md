<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/marca/logo-escuro.png">
  <img src="docs/marca/logo-claro.png" alt="Whale Rocket Suite" width="480">
</picture>

**Diagnóstico, desempenho e ferramentas para o seu PC com Windows, num só app.**

![Versão](https://img.shields.io/badge/vers%C3%A3o-0.11.23%20Beta-2ea8ff)
![Windows](https://img.shields.io/badge/Windows-10%20%7C%2011-0078d4)
![Licença](https://img.shields.io/badge/licen%C3%A7a-GPL--3.0-green)
![Tauri](https://img.shields.io/badge/Tauri-2-ffc131)

</div>

> **English summary.** Whale Rocket Suite is a free, open-source Windows 10/11 desktop app (Tauri 2, Rust, React) that bundles system monitoring, temperatures, hardware info, safe cleanup, a reversible "Game Mode" with an FPS overlay, desktop widgets and wallpapers, a local encrypted password vault with a browser extension, screen capture and an Android companion app (WR Connect). It is in **Beta**, the interface is in **Brazilian Portuguese**, and installers are published in [Releases](../../releases). Everything runs locally, with no account and no telemetry.

## O que é

O Whale Rocket Suite reúne no mesmo lugar o que normalmente exige vários programas: ver como o PC está, limpar com segurança, preparar o PC para jogar, personalizar a área de trabalho e guardar senhas. Foi feito para usuários comuns: textos simples, nada de configuração técnica obrigatória, e tudo o que o app muda no Windows **volta ao que era** quando você desliga.

## Destaques

| Módulo | O que faz |
|---|---|
| **Painel Geral** | CPU, GPU, memória, disco e rede em tempo real, nota de saúde (WR Score) e laudo do PC em PDF |
| **Temperaturas e Hardware** | Sensores de Intel e AMD, GPU dedicada, saúde de SSD/HD e bateria, teste de velocidade do disco |
| **Rede, Inicialização e Programas** | Tráfego e conexões por programa, o que abre com o Windows, desinstalar e atualizar programas |
| **Limpeza Rocket** | Remove temporários e esvazia a memória com uma lista fixa de itens seguros |
| **WR Gaming** | Modo Gamer reversível (energia, notificações, prioridade), Overlay de FPS, 1% low e frametime sem injetar nada no jogo |
| **WR Skin** | Rocket Widgets (dezenas de widgets, em três estilos), Rocket Wallpaper com imagens, vídeos e cenas leves |
| **WR Live** | Foto, gravação de vídeo e de tela, texto de imagens (OCR) e exportação para GIF |
| **WR Cofre** | Cofre de senhas e notas, criptografado, com extensão para Chrome, Edge e Firefox |
| **WR Connect** | App Android que mostra o PC e envia comandos com aprovação (veja [App do celular](#app-do-celular)) |
| **Rocket Boot** | Animação personalizada na inicialização do PC |

## Telas

<sub>Capturas feitas com dados de exemplo, não do PC de uma pessoa real.</sub>

<table>
  <tr>
    <td width="50%"><img src="docs/imagens/tela-sonar.png" alt="WR Sonar"><br><b>WR Sonar</b>: CPU, GPU, memória e disco ao vivo, com troca rápida de ambiente</td>
    <td width="50%"><img src="docs/imagens/tela-temperaturas.png" alt="Temperaturas"><br><b>Temperaturas</b>: processador, placa de vídeo e discos, com histórico</td>
  </tr>
  <tr>
    <td><img src="docs/imagens/tela-hardware.png" alt="Hardware"><br><b>Hardware</b>: o que há dentro do PC, peça por peça</td>
    <td><img src="docs/imagens/tela-rede.png" alt="Rede"><br><b>Rede</b>: Wi-Fi, segurança, teste de velocidade e tráfego em tempo real</td>
  </tr>
  <tr>
    <td><img src="docs/imagens/tela-gaming.png" alt="WR Gaming"><br><b>WR Gaming</b>: Modo Gamer reversível, perfis e medição de FPS</td>
    <td><img src="docs/imagens/tela-skin.png" alt="WR Skin"><br><b>WR Skin</b>: widgets, wallpapers animados e Rocket Boot</td>
  </tr>
  <tr>
    <td><img src="docs/imagens/tela-cofre.png" alt="WR Cofre"><br><b>WR Cofre</b>: senhas e notas criptografadas, com extensão para o navegador</td>
    <td><img src="docs/imagens/tela-connect.png" alt="WR Connect"><br><b>WR Connect</b>: pareamento e permissões do app do celular</td>
  </tr>
</table>

### Os widgets

<p align="center">
  <img src="docs/imagens/widgets-fume.png" alt="Rocket Widgets no estilo Fumê" width="49%">
  <img src="docs/imagens/widgets-hud-tatico.png" alt="Rocket Widgets no estilo HUD Tático" width="49%">
</p>

<sub>Estilos **Fumê** e **HUD Tático**. Os valores da imagem são de exemplo.</sub>

## Instalação

1. Baixe o instalador `WhaleRocketSuite-<versão>-Beta-Setup.exe` na página de [Releases](../../releases).
2. Execute. Se já houver uma versão instalada, ele **atualiza por cima** e mantém suas configurações.
3. O app pede permissão de administrador ao abrir: ela é necessária para ler os sensores e medir o FPS.

**Requisitos:** Windows 10 ou 11 de 64 bits. Alguns recursos usam o Windows 11 (efeito de vidro e modo de energia "Melhor desempenho") e no Windows 10 funcionam de forma mais simples.

> O Windows pode mostrar o aviso do SmartScreen, porque o instalador ainda não é assinado digitalmente. Confira o SHA256 publicado na Release antes de executar.

## Privacidade e segurança

- Roda **100% no seu PC**: sem conta, sem coleta de uso.
- O app só acessa a internet quando você usa estes recursos: verificação de nova versão no GitHub (desligável em Configurações → Atualizações; só envia o IP e o nome do app), clima (Open-Meteo e localização aproximada por IP), cotações (AwesomeAPI), teste de velocidade (Cloudflare e M-Lab) e os links de drivers dos fabricantes.
- O **WR Cofre** usa Argon2id e XChaCha20-Poly1305. A senha mestra não é guardada e o cofre nunca entra no canal do WR Connect.
- O que o app muda no Windows (energia, notificações, registro, serviços) é guardado para **desfazer** ao desligar, inclusive se o app fechar de repente.
- Para relatar uma falha de segurança, veja [SECURITY.md](SECURITY.md).

## App do celular

O **WR Connect** é um app Android que mostra o estado do PC e, se você permitir, envia comandos (volume, mídia, bloquear, Modo Gamer, desligar com contagem). O PC decide o que aceitar. Fica em outro repositório, **WhaleConnect**, e o instalador do PC já leva o APK.

## Para desenvolvedores

```powershell
npm ci
powershell -ExecutionPolicy Bypass -File scripts\baixar-binarios.ps1   # ffmpeg e PawnIO (não ficam no repositório)
npm test                                                               # testes da interface
npx tauri dev                                                          # app em modo desenvolvimento
```

- Como compilar e montar o instalador: [docs/COMPILAR.md](docs/COMPILAR.md)
- Como o projeto é organizado: [docs/ARQUITETURA.md](docs/ARQUITETURA.md)
- Como as versões funcionam: [docs/VERSIONAMENTO.md](docs/VERSIONAMENTO.md) e [CHANGELOG.md](CHANGELOG.md)
- Quer ajudar? Leia [CONTRIBUTING.md](CONTRIBUTING.md)

## Licença

Distribuído sob a **GNU GPL v3** ([LICENSE](LICENSE)). O instalador inclui programas de terceiros com licenças próprias, listados em [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
