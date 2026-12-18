export const DIA_MS = 24 * 60 * 60 * 1000;

export interface NovaVersao {
  versao: string;
  notas: string;
  url: string;
  arquivo: string;
  sha256: string;
  pagina: string;
}

interface PrefsAtualizacao {
  updateCheckEnabled: boolean;
  lastUpdateCheckMs: number;
}

/** Verifica na primeira vez e depois no máximo uma vez a cada 24 horas. */
export function deveVerificar(prefs: PrefsAtualizacao, agora: number): boolean {
  if (!prefs.updateCheckEnabled) return false;
  const ultima = prefs.lastUpdateCheckMs;
  if (!ultima || ultima > agora) return true;
  return agora - ultima > DIA_MS;
}

/** O aviso some só para a versão que a pessoa dispensou; uma versão ainda mais nova avisa de novo. */
export function deveMostrarAviso(versaoNova: string | null, dispensada: string): boolean {
  return Boolean(versaoNova) && versaoNova !== dispensada;
}
