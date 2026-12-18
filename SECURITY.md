# Segurança

## Como relatar uma falha

**Não abra uma issue pública** para falhas de segurança. Use o relato privado do GitHub: aba **Security › Report a vulnerability** deste repositório. Descreva o que acontece, como reproduzir e a versão do app.

Respondemos assim que possível. Por ser um projeto mantido por poucas pessoas, não há prazo garantido.

## O que é mais sensível

- **WR Cofre:** senhas e notas, criptografadas com Argon2id e XChaCha20-Poly1305. Falhas que exponham o conteúdo, a senha mestra ou a cópia na área de transferência são tratadas como críticas.
- **Extensão e ponte do navegador** (`extension/`, `cofre-host/`, `cofre_bridge.rs`): pareamento por código e aprovação no app.
- **WR Connect** (`connect.rs`, `connect_cmd.rs`): comandos do celular. O PC decide, o Cofre nunca entra nesse canal e não há arquivos, teclado e mouse remotos, captura de tela nem instalação de programas.
- **Elevação:** o app roda como administrador. Qualquer forma de executar código arbitrário por ele é crítica.

## Versões com correção

Somente a versão mais recente recebe correções (o projeto está em Beta).

## Segredos no repositório

A chave privada da extensão (`extension/keys/*.pem`) e a assinatura do app Android nunca são versionadas. Se você achar algum segredo no histórico, relate pelo canal privado acima.
