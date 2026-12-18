// Testes das heurísticas de captura, gerador de senhas e temas Glass da extensão WR Cofre.
import assert from "node:assert/strict";
import test from "node:test";
import {
  classifyPasswordRole,
  cleanHostname,
  extractVisibleIdentifierFromText,
  isLikelyAuthActionButton,
  registrableDomain,
  sameRegistrableSite,
  scoreUsernameCandidate,
  selectCapturedPassword,
} from "../shared/capture-heuristics.js";
import { estimatePasswordStrength, generateStrongPassword } from "../shared/password.js";
import { WR_THEMES, resolveWrThemeVars } from "../shared/themes.js";

test("domínio registrável correlaciona subdomínios legítimos (incluindo .com.br) e barra phishing", () => {
  assert.equal(cleanHostname("https://www.Exemplo.com.br:8443/login?x=1"), "exemplo.com.br");
  assert.equal(registrableDomain("login.mercadolivre.com.br"), "mercadolivre.com.br");
  assert.equal(registrableDomain("www.mercadolivre.com.br"), "mercadolivre.com.br");
  assert.equal(sameRegistrableSite("auth.banco.com.br", "app.banco.com.br"), true);
  assert.equal(sameRegistrableSite("accounts.google.com", "mail.google.com"), true);
  assert.equal(sameRegistrableSite("localhost", "localhost"), true);
  assert.equal(sameRegistrableSite("banco.com", "banco.com.evil.com"), false);
  assert.equal(sameRegistrableSite("banco.com.br", "outrobanco.com.br"), false);
});

test("troca de senha captura SEMPRE a nova senha e nunca a senha antiga", () => {
  const roleOld = classifyPasswordRole({ autocomplete: "current-password", labelText: "Senha atual" });
  const roleNew = classifyPasswordRole({ autocomplete: "new-password", labelText: "Nova senha" });
  const roleConfirm = classifyPasswordRole({ autocomplete: "new-password", labelText: "Confirmar nova senha" });

  assert.equal(roleOld, "current");
  assert.equal(roleNew, "new");
  assert.equal(roleConfirm, "confirm");

  const picked = selectCapturedPassword([
    { value: "SenhaAntiga123", role: roleOld, index: 0 },
    { value: "SenhaNovaForte!99", role: roleNew, index: 1 },
    { value: "SenhaNovaForte!99", role: roleConfirm, index: 2 },
  ]);

  assert.deepEqual(picked, {
    password: "SenhaNovaForte!99",
    captureKind: "update",
  });
});

test("cadastro com dois campos de senha identifica fluxo signup", () => {
  const picked = selectCapturedPassword([
    { value: "MinhaConta#2026", role: "new", index: 0 },
    { value: "MinhaConta#2026", role: "confirm", index: 1 },
  ]);
  assert.deepEqual(picked, {
    password: "MinhaConta#2026",
    captureKind: "signup",
  });
});

test("pontuação de usuário prioriza e-mail/CPF/login e rejeita busca, cupom e código 2FA/OTP", () => {
  const emailScore = scoreUsernameCandidate({
    type: "email",
    autocomplete: "username",
    name: "email",
    sameForm: true,
    precedesPassword: true,
  });
  const cpfScore = scoreUsernameCandidate({
    type: "text",
    placeholder: "Digite seu CPF ou e-mail",
    sameScope: true,
    precedesPassword: true,
  });
  const searchScore = scoreUsernameCandidate({
    type: "search",
    placeholder: "Buscar produtos na loja",
    precedesPassword: true,
  });
  const otpScore = scoreUsernameCandidate({
    type: "text",
    autocomplete: "one-time-code",
    name: "otp",
    maxLength: 6,
    sameForm: true,
  });
  const couponScore = scoreUsernameCandidate({
    type: "text",
    name: "cupom_desconto",
    placeholder: "Cupom promocional",
    sameForm: true,
  });

  assert.ok(emailScore > 100);
  assert.ok(cpfScore > 50);
  assert.ok(searchScore < 0);
  assert.ok(otpScore < 0);
  assert.ok(couponScore < 0);
});

test("botões modernos de SPA (<button type='button'>Entrar</button>) são reconhecidos sem confundir botão de mostrar senha", () => {
  assert.equal(
    isLikelyAuthActionButton({
      tag: "BUTTON",
      type: "button",
      text: "Entrar na conta",
      insideAuthScope: true,
    }),
    true
  );
  assert.equal(
    isLikelyAuthActionButton({
      tag: "BUTTON",
      type: "button",
      text: "Continuar",
      insideAuthScope: true,
    }),
    true
  );
  assert.equal(
    isLikelyAuthActionButton({
      tag: "BUTTON",
      type: "button",
      ariaLabel: "Mostrar senha",
      insideAuthScope: true,
    }),
    false
  );
  assert.equal(
    isLikelyAuthActionButton({
      tag: "BUTTON",
      type: "button",
      text: "Esqueci minha senha",
      insideAuthScope: true,
    }),
    false
  );
});

test("extrai identificador visível na etapa 2 de login em duas telas", () => {
  assert.equal(extractVisibleIdentifierFromText("Conectando como lucas.dev@whalerocket.app"), "lucas.dev@whalerocket.app");
  assert.equal(extractVisibleIdentifierFromText("Digite sua senha abaixo"), "");
});

test("gerador de senhas respeita regras e evita caracteres ambíguos quando ativado", () => {
  const pw = generateStrongPassword({
    length: 24,
    lower: true,
    upper: true,
    digits: true,
    symbols: true,
    avoidAmbiguous: true,
  });
  assert.equal(pw.length, 24);
  assert.equal(/[l1IO0]/.test(pw), false);
  const strength = estimatePasswordStrength(pw);
  assert.equal(strength.level, 4);
  assert.ok(strength.bits >= 95);
});

test("todos os 10 temas oficiais do Whale Rocket geram variáveis Glass válidas", () => {
  assert.equal(WR_THEMES.length, 10);
  for (const t of WR_THEMES) {
    for (const mode of ["high", "balanced", "solid"]) {
      const vars = resolveWrThemeVars(t.id, mode);
      assert.ok(vars["--wr-bg-card"].startsWith("rgba("));
      assert.ok(vars["--wr-blur"].endsWith("px"));
      assert.ok(vars["--wr-text-primary"].startsWith("#"));
    }
  }
});
