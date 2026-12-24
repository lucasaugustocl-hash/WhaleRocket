# Histórico de versões

Formato baseado em [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/). Cada versão tem um instalador nas [Releases](../../releases). Veja como numeramos em [docs/VERSIONAMENTO.md](docs/VERSIONAMENTO.md).

## Não lançado

## 0.11.23 — 2026-12-24

### Corrigido
- **Atualizador automático (`atualizacao.rs`):** remove BOM UTF-8 (`\u{feff}`) da saída do PowerShell antes de interpretar o JSON do GitHub e exibe mensagem clara quando o IP atinge o limite temporário de consultas da API do GitHub (*rate limit*).

## 0.11.22 — 2026-12-24

### Adicionado
- **Prévia ao vivo dos temas** em *Configurações → Aparência*, reagindo em tempo real ao tema e ao nível de transparência escolhidos.

### Alterado
- **Menu da Barra de Tarefas (V3):** grade 2×2 de telemetria (CPU, GPU, RAM e Disco) com mini-barras coloridas e faixa compacta de rede.
- **Notificações Flutuantes (Toasts):** sincronizadas com os **9 temas escuros atuais** (removendo os temas antigos) e linha de destaque sutil no rodapé.

### Corrigido
- **Barra de Ambiente** sem rolagem horizontal (`flex-wrap` responsivo).
- **Proporção dos previews de estilos de widgets** em *WR Skin* (`aspect-[16/10]` centralizado, sem cortes).

## 0.11.21 — 2026-12-23

### Adicionado
- **Resumo Inteligente acionável no Painel:** detecta RAM alta (com botão *Liberar RAM*), temperatura elevada, disco cheio e inicialização pesada, além de atalho direto para criar *Ponto de Restauração*.
- **Command Bar no WR Palette:** faixa de ações rápidas (`Gamer`, `Equilibrado`, `Economia`, `Liberar RAM`, `Awake 1h`, `Ponto Rest.`) + **snippets dinâmicos** (`{{data}}`, `{{data_iso}}`, `{{hora}}`, `{{dia}}`).
- **Localizador de Arquivos Duplicados (`SHA256`)** na aba *Limpeza* do **WR Health** (Downloads, Documentos e Imagens).
- **Painel de Privacidade do Windows** em *Configurações* com atalhos diretos para Câmera, Microfone, Localização, Geral & Anúncios, Diagnóstico e Apps em 2º plano.
- **4 novos temas escuros modernos:** **Nordic Frost**, **Mocha Veludo**, **Obsidian Ruby** e **Pine Studio** (total de 9 temas escuros curados).

### Alterado
- **Configurações reorganizadas em 4 abas V3 com ícones** (*Aparência*, *Geral*, *Alertas & Automação* e *Atalhos*) e remoção dos blocos redundantes (*Motor Nativo* e texto repetitivo de privacidade).
- Removidos os temas *Claro Gelo*, *Esmeralda Noturno*, *Carbono & Ouro*, *Azul Ocean* e *Holográfico HUD* (migração automática para *Preto Fosco*).
- Helpers duplicados centralizados (`formatDatePtBr`, `formatDateTimePtBr`, `formatDuration`, `now_ms`) e remoção de `truncate` em nomes reais em *Temperaturas*, *Rede*, *WR UpApps* e *Painel*.

### Corrigido
- **Segurança & Configuração Tauri:** CSP ativada, servidor local de mídia do *WR Live* protegido com token aleatório por sessão (`getrandom::fill`) sem `CORS *`, bloqueio de `%` em `uninstall_program`, remoção da janela fantasma `rocket-boot`, `opener:default` restrito à janela `main`, eliminação do warning conflitante de `SendInput` (**0 warnings**) e logs de falha em `persist_gaming_config` e `catch` do frontend.
- **Modos de Ambiente & Awake:** sincronização do wallpaper com a janela `main` e retomada correta na transição *Economia → Gamer*, propagação de erros reais ao ativar Modo Gamer e seleção exata do botão *Awake* ativo.

## 0.11.20 — 2026-12-23

### Alterado
- **Layout V3 — Menos elementos, tela mais completa e com ícones:**
  - **WR Health:** faixa única de 4 indicadores com ícones + tela principal em 2 colunas reunindo ações rápidas de limpeza/otimização (*Modo Rocket* incluso) e saúde SMART dos discos ao vivo com atalhos para estabilidade e benchmark.
  - **WR UpApps:** faixa única de 4 indicadores com ícones + painel central reunindo verificação de atualizações, prévia dos apps pendentes e acesso direto a *Instalados* e *Drivers*.
  - **Hardware & Componentes:** 4 cards principais com caixas de ícone em destaque e faixa do sistema (SO, Placa-Mãe, Rede e Monitores) com ícones em cada item, mantendo nomes completos sem corte.
  - **Abas com ícones unificadas** em *WR Health*, *WR UpApps* e *Inicialização* (seguindo o padrão de *WR Gaming* e *WR Skin*).

## 0.11.19 — 2026-12-22

### Alterado
- **Revisão Visual V2 dos módulos:** cards mais compactos e limpos, cabeçalhos com abas sublinhadas minimalistas e remoção de cortes (`truncate`) em títulos e nomes de itens em *Hardware*, *WR Health*, *WR UpApps*, *Inicialização*, *WR Gaming*, *WR Skin* e painéis auxiliares (*Saúde do Cofre*, *Editor do Deck* e *Regras Automáticas*).

### Removido
- **Rocket Boot** removido completamente do aplicativo, do backend e da tela de instalação (arquivos, comandos, aba e janela).

### Corrigido
- **Rocket Wallpaper no modo Duplicar (multi-monitor):** corrigido o acoplamento Win32 das janelas de papel de parede em setups com múltiplos monitores e DPI misto (`WS_CHILD` no lugar de `WS_POPUP`, remoção de `SWP_NOSENDCHANGING` para redimensionamento correto do WebView2 e posicionamento de `direct_worker` em `HWND_BOTTOM`).

## 0.11.18 — 2026-12-21

### Adicionado
- **WR Palette renovado como Área de Transferência completa:** acompanha os 10 temas e a transparência real do app, abre no monitor do cursor, suporta **colar direto** na janela anterior (`Enter` / `Ctrl+1..9`), botão **Copiar** explícito, **histórico de imagens**, edição inline de snippets, filtros por tipo (*Fixados, Imagens, Links, Cores, Código*) e **exportar/importar snippets fixados**.
- **Rocket Wallpaper multi-monitor completo:** além de *Estender*, agora inclui **Duplicar** (uma janela por monitor, sem eco de áudio e com sync de loop), **Personalizar por Monitor** e **pausa automática por monitor** em tela cheia.
- **WR Cofre:** **Saúde do Cofre** (auditoria offline de senhas fracas, reutilizadas, antigas e vazias) e **backup automático local versionado** (últimas 5 cópias criptografadas).
- **WR Health:** reorganizado em 4 abas ao lado do título (**Visão Geral**, **Limpeza**, **Discos & Bateria**, **Estabilidade**) com relatório de quedas/erros do Windows, linha do tempo de saúde (30 dias), espaço em disco visual e alertas proativos (SSD < 10%, RAM > 92%).
- **Regras Automáticas** (*Quando X acontecer, faça Y*), **Sobras após desinstalar** em *Programas* e **Editor do Deck** no *WR Connect*.
- **Atalhos Globais:** aviso discreto de conflito ao abrir o app, badge ao vivo (*Livre / Conflito*) e botão **Testar atalhos**.

### Alterado
- **WR UpApps:** título corrigido (de *WR Update*) e reorganizado em 4 abas ao lado do título (**Visão Geral**, **Atualizações**, **Instalados**, **Drivers**).
- **Hardware & Componentes:** 4 cards de resumo no topo (*CPU, GPU, RAM, Armazenamento*) + faixa rápida do sistema.
- **Inicialização** e **WR Gaming:** cabeçalhos unificados com seletor de abas em pílulas ao lado do título e descrições dinâmicas.
- Removidas as opções de substituir atalhos do Windows (`Print Screen` / `Win + V`), mantendo apenas os atalhos próprios e estáveis do aplicativo.

### Corrigido
- `WR Palette`: corrigida a chamada `copy_clipboard_entry` (que enviava `id` em vez de `text`) e a leitura do campo `createdAtEpochMs`.

## 0.11.17 — 2026-12-20

### Adicionado
- Desbloqueio do **WR Cofre** por biometria (**Windows Hello**) com proteção DPAPI, sem armazenar a senha mestra.
- Opção reversível em *Configurações → Atalhos Globais* e no instalador para usar o **WR Live** no lugar da Ferramenta de Captura do Windows (`Print Screen`).
- Opção reversível em *Configurações → Atalhos Globais* e no instalador para usar o **WR Palette / WR Clipe** no lugar da Área de Transferência do Windows (`Win + V`), com fallback automático se o Windows reservar o atalho.

### Alterado
- **WR Connect** passa a iniciar automaticamente junto com o aplicativo.
- Barra lateral exibe apenas o selo **BETA** ao lado de `SUITE`; a versão completa passa a aparecer de forma dinâmica em *Configurações*.
- Janela do instalador ajustada para exibir todos os complementos opcionais sem cortes.

### Corrigido
- Wallpaper animado em setups com múltiplos monitores agora usa **todos os monitores** por padrão (`EnumDisplayMonitors` + origem exata do desktop virtual e canvas até `5120px`).

## 0.11.16 — 2026-12-17

### Adicionado
- Verificação automática de novas versões no GitHub: ao abrir e depois uma vez por dia, o app avisa numa faixa discreta no topo. Você escolhe quando baixar; o instalador é conferido pelo SHA256 publicado antes de abrir, nunca é baixado com jogo em tela cheia e só é aceito se vier do repositório oficial. Pode ser desligada em Configurações → Atualizações.

## 0.11.15 — 2026-12-13

### Adicionado
- Instalador da extensão do navegador na primeira tela do WR Cofre e do app Android na primeira tela do WR Connect. O instalador do PC agora leva o APK.
- Aviso quando o monitor roda abaixo da taxa máxima de atualização, com atalho para as configurações de tela.
- Opção "Jogos na placa de vídeo mais forte" (desligada por padrão; nunca sobrescreve uma escolha sua no Windows).
- Botão "Medir FPS" para comparar o jogo com e sem o Modo Gamer.
- Estilos de widgets **Fumê** e **HUD Tático**.

### Alterado
- O Modo Gamer usa o modo de energia "Melhor desempenho" do Windows quando o PC não tem plano de Alto Desempenho, e devolve o anterior ao sair.
- O perfil Extremo deixa os programas escolhidos em **modo de eficiência** em vez de fechá-los.
- Os modos deixaram de limpar a memória e o cache de DNS ao abrir o jogo.
- Rocket Boot revisado: prazo máximo da animação, mídia com falha cai para um fundo simples, só desfaz o Boot Silencioso se foi o app que ligou.
- Funções duplicadas unificadas (limpeza, memória e Lixeira têm uma implementação só).

### Corrigido
- Ativar o Modo Gamer duas vezes perdia o estado anterior.
- Ao sair do Modo Gamer, as notificações voltavam mesmo que você as tivesse desligado; Game Bar e prioridade de GPU não voltavam.
- O Modo Rocket automático voltava sempre para "Equilibrado".
- O modo "Equilibrado" religava o wallpaper que você tinha pausado.

### Removido
- WR Replay.

## 0.11.14 — 2026-12-13
- Três estilos de widgets com seletor no WR Skin.
- Correções: Lixeira com confirmação, Limpeza Rápida com o valor real, Clima e Cotações sem valores inventados, Checklist com apagar, desligamento agendado com escolha de tempo, nota real do WR Sonar, Timers editáveis e persistentes, calendário com troca de mês, capa e progresso na mídia.

## 0.11.13 — 2026-12-13
- Novo instalador em vidro escuro, com abertura direta para o WR Connect e registro automático do conector do WR Cofre.
- App Android padronizado como **WR Connect 0.8.0**.

## 0.11.12 — 2026-12-13
- WR Cofre e extensão v0.2.0: interface sincronizada com os 10 temas, abas *Neste site*, *Gerador* e *Ajustes*, cópia protegida da senha (20 s), captura em páginas de 2 etapas e troca de senha, atalho nos campos.

## 0.11.11 — 2026-12-08
- Fim do intervalo de 1 s entre comandos do WR Connect (teto de 300 por minuto).

## 0.11.10 — 2026-12-08
- Canal de comandos do WR Connect: volume, mídia, bloquear, Modo Gamer, plano de energia, suspender, reiniciar, desligar, Limpeza Rocket e encerrar programa, com níveis de acesso, aprovação e contagem de 30 s.
- Corrigido o instalador, que voltou a incluir `cofre-host.exe` e a extensão.

## 0.11.9 — 2026-12-02
- Temperatura da CPU compatível com mais PCs (LibreHardwareMonitor 0.9.6, driver PawnIO e avisos na tela explicando a falta de leitura).
- Observação: esta versão saiu sem o `cofre-host.exe` e a extensão.

## 0.11.7 — 2026-12-01
- **WR Cofre** (senhas e notas criptografadas) e extensão de navegador com pareamento por código.

## 0.11.5 — 2026-11-27
- Corrigido travamento da abertura em 100% com o overlay ligado.

## 0.11.0 — 2026-11-26
- Janela e splash sem moldura nativa duplicada, overlay que não minimiza mais o jogo, overlay preso à tela do jogo e gráfico de frametime contínuo.

## 0.10.x
- Novos widgets, WR Clipe, atalhos globais configuráveis, inicialização com o Windows pelo Agendador de Tarefas e perfis de layout no WR Skin.
