# Versionamento

## Formato

`0.MINOR.PATCH` enquanto o projeto está em **Beta** (ex.: `0.11.15`). Cada versão publicada sobe o último número, inclusive correções rápidas. O `MINOR` sobe quando uma função grande entra (ex.: `0.11.7` trouxe o WR Cofre). Quando sair do Beta, passa a seguir o [SemVer](https://semver.org/lang/pt-BR/) completo.

## Uma versão só, em todos os lugares

O número aparece em 9 arquivos (app, instalador, desinstalador e os dois `Cargo.toml`). Para não esquecer nenhum:

```powershell
node scripts/versao.mjs            # confere se todos mostram a mesma versão
node scripts/versao.mjs 0.11.16    # sobe em todos de uma vez
cd src-tauri; cargo check          # atualiza o Cargo.lock
```

O script recusa versão menor ou igual à atual, formato errado e arquivos fora de sincronia. A regra é testada em `tests/versao.test.ts`.

## Como publicar uma versão

1. `node scripts/versao.mjs <nova>`
2. Mover as linhas de "Não lançado" do [CHANGELOG.md](../CHANGELOG.md) para a nova versão, com a data.
3. Rodar todas as verificações (veja [COMPILAR.md](COMPILAR.md)) e gerar o instalador.
4. Commit `chore: versão <nova>` e tag anotada: `git tag -a v<nova> -m "Whale Rocket Suite <nova> Beta"`.
5. Enviar commit e tag, criar a **Release** no GitHub com o instalador `WhaleRocketSuite-<nova>-Beta-Setup.exe` e o SHA256 dele no texto. O app confere novas versões pela Release mais recente (`releases/latest`): ela precisa ser **definitiva** (não pré-lançamento nem rascunho), ter o instalador `*-Setup.exe` e o SHA256 (o GitHub já publica o `digest` do arquivo; o texto serve de reserva). Sem SHA256, o app recusa baixar.

Instaladores **nunca** entram no código do repositório: ficam só nas Releases.

## Branches

- `main`: sempre funcional, é de onde saem as versões.
- `feat/...`, `fix/...`, `docs/...`: ramos de trabalho, juntados por Pull Request.

## WR Connect (Android)

Tem versão própria (ex.: `0.8.0`), no repositório WhaleConnect. A tabela abaixo diz qual app combina com qual PC.

| Whale Rocket Suite | WR Connect |
|---|---|
| 0.11.13 em diante | 0.8.0 |
