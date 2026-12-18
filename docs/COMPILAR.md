# Como compilar

## Requisitos

- Windows 10 ou 11 de 64 bits, com o **WebView2** (já vem no Windows 11).
- [Node.js](https://nodejs.org/) 22 ou mais novo (o projeto usa o suporte nativo a TypeScript do Node nos testes).
- [Rust](https://rustup.rs/) estável recente (o projeto usa a edição 2024) e o **Build Tools do Visual Studio** com "Desenvolvimento para desktop com C++".

## Preparar

```powershell
npm ci
powershell -ExecutionPolicy Bypass -File scripts\baixar-binarios.ps1
```

O script baixa e confere o SHA256 de `ffmpeg.exe` (usado pelo WR Live) e `PawnIO_setup.exe` (driver dos sensores). Eles ficam fora do repositório por serem programas de terceiros pesados.

### Chave da extensão

A extensão do navegador tem uma chave fixa, para o identificador não mudar. O arquivo público `extension/keys/extension-id.json` vem no repositório. A chave **privada** (`extension-key.pem`) não vem: só é preciso dela para publicar a extensão numa loja.

## Desenvolver

```powershell
npx tauri dev
```

Em desenvolvimento o app **não** pede administrador, então sensores e FPS podem ficar limitados.

## Verificar (antes de qualquer Pull Request)

```powershell
npx tsc --noEmit
npm test
cd src-tauri
cargo test
cargo check
cd ..\cofre-host
cargo test
```

## Gerar o instalador

> Use sempre `npx tauri build --no-bundle`. Rodar `cargo build --release` direto desliga o `custom-protocol` e o app abre em branco (`ERR_CONNECTION_REFUSED`). Feche o app instalado antes: arquivo aberto trava a compilação.

1. **App principal:** `npx tauri build --no-bundle` na raiz. Saída: `src-tauri\target\release\whalerocket.exe`.
2. **Ponte e extensão:** `cargo build --release` em `cofre-host\` e `node extension/build.mjs`.
3. **Pacote:** monte uma pasta com
   - `Whale Rocket Suite.exe` (o `whalerocket.exe` renomeado)
   - `cofre-host.exe`
   - `extension\chromium\` e `extension\firefox\` (de `extension\dist\`)
   - `resources\sensors\`, `resources\drivers\` e `resources\video\` (de `src-tauri\resources\`)
   - `app-celular\WR-Connect.apk` (o APK do repositório WhaleConnect)

   e compacte com `tar.exe -a -cf setup-wizard\src-tauri\src\payload.zip -C <pasta> .` . Confira com `tar -tf` que o `cofre-host.exe`, a extensão e o APK estão dentro.
4. **Instalador:** `npx tauri build --no-bundle` dentro de `setup-wizard\`.
5. Copie `setup-wizard\src-tauri\target\release\whalerocket_setup.exe` para `dist-installer\WhaleRocketSuite-<versão>-Beta-Setup.exe`.

Sem o passo 3 o instalador leva o pacote antigo.

## Testar o que não tem teste automático

Janelas, overlay e Rocket Boot só se testam com o app **instalado e aberto**, e nunca com um jogo rodando. Veja a lista em [CONTRIBUTING.md](../CONTRIBUTING.md).
