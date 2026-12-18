# Como contribuir

Obrigado pelo interesse! O projeto está em Beta e a interface é toda em **português do Brasil**.

## Antes de começar

1. Abra uma **issue** descrevendo o problema ou a ideia, principalmente para telas e módulos novos: combinamos o desenho antes do código.
2. Veja [docs/COMPILAR.md](docs/COMPILAR.md) para preparar o ambiente e [docs/ARQUITETURA.md](docs/ARQUITETURA.md) para se localizar.

## Regras do projeto

- **Textos para o usuário final:** português simples e direto, sem jargão.
- **Tudo o que muda o Windows precisa voltar ao que era.** Use `tweaks::set_reversible` para registro e `power_boost` para energia (veja [docs/ARQUITETURA.md](docs/ARQUITETURA.md)). Nunca grave um valor fixo ao desfazer.
- **Segredos nunca vão para log, evento ou erro.**
- **Chaves liga/desliga** usam o componente `WrToggleSwitch`.
- **Não use `backdrop-filter` em `.wr-glass-card` nem `.wr-rail`:** derruba o desempenho com o efeito de vidro nativo.
- **Widgets não consultam a telemetria por conta própria:** recebem tudo do `TelemetryContext`.
- **Testes não podem mexer no PC de quem roda:** nada de desligar, reiniciar, encerrar programas, esvaziar a Lixeira ou trocar plano de energia de verdade. Teste a lógica pura ou use um executor falso.
- Só teste janelas e o overlay com o app aberto e **sem jogo rodando**.

## Verificações

```powershell
npx tsc --noEmit        # tipos (0 erros)
npm test                # testes da interface e da versão
cd src-tauri; cargo test; cargo check
```

O mesmo roda automaticamente em cada Pull Request.

## Commits e Pull Requests

- Commits em português, no formato `tipo: o que mudou`, com os tipos `feat`, `fix`, `docs`, `refactor`, `test` e `chore`. Exemplo: `fix: Modo Gamer devolve o plano de energia anterior`.
- Um assunto por Pull Request. Descreva o que mudou, por quê e como testou.
- **Não altere a versão** no seu Pull Request: quem mantém o projeto sobe o número ao publicar (veja [docs/VERSIONAMENTO.md](docs/VERSIONAMENTO.md)). Se a mudança aparece para o usuário, acrescente uma linha em "Não lançado" no [CHANGELOG.md](CHANGELOG.md).

## Licença

Ao enviar código você concorda em distribuí-lo sob a [GPL-3.0](LICENSE), a mesma do projeto.
