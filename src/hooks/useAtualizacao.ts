import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { type NovaVersao, deveMostrarAviso, deveVerificar } from "../lib/atualizacao";
import type { AppPreferences } from "../types/settings";

export type FaseAtualizacao = "parado" | "verificando" | "baixando" | "aberto" | "erro";

export interface EstadoAtualizacao {
  nova: NovaVersao | null;
  fase: FaseAtualizacao;
  mensagem: string;
  /** Houve uma consulta que confirmou que já está na versão mais nova. */
  emDia: boolean;
  mostrarAviso: boolean;
  verificar: () => Promise<void>;
  baixar: () => Promise<void>;
  dispensar: () => void;
}

const UMA_HORA_MS = 60 * 60 * 1000;
const ATRASO_INICIAL_MS = 8000;

export function useAtualizacao(
  prefs: AppPreferences,
  onUpdatePrefs: (patch: Partial<AppPreferences>) => void,
): EstadoAtualizacao {
  const [nova, setNova] = useState<NovaVersao | null>(null);
  const [fase, setFase] = useState<FaseAtualizacao>("parado");
  const [mensagem, setMensagem] = useState("");
  const [emDia, setEmDia] = useState(false);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const aplicarRef = useRef(onUpdatePrefs);
  aplicarRef.current = onUpdatePrefs;
  const ocupadoRef = useRef(false);

  const verificar = useCallback(async () => {
    if (ocupadoRef.current) return;
    ocupadoRef.current = true;
    setFase("verificando");
    setMensagem("");
    try {
      const res = await invoke<NovaVersao | null>("update_check");
      aplicarRef.current({ lastUpdateCheckMs: Date.now() });
      setNova(res);
      setEmDia(res === null);
      setFase("parado");
    } catch (e) {
      // Sem internet ou GitHub fora do ar: tenta de novo na próxima abertura, sem incomodar.
      setMensagem(typeof e === "string" ? e : "Não foi possível verificar agora.");
      setFase("erro");
    } finally {
      ocupadoRef.current = false;
    }
  }, []);

  useEffect(() => {
    const tentar = () => {
      const p = prefsRef.current;
      if (deveVerificar(p, Date.now())) void verificar();
    };
    const inicio = window.setTimeout(tentar, ATRASO_INICIAL_MS);
    const ciclo = window.setInterval(tentar, UMA_HORA_MS);
    return () => {
      window.clearTimeout(inicio);
      window.clearInterval(ciclo);
    };
  }, [verificar]);

  const baixar = useCallback(async () => {
    if (!nova || ocupadoRef.current) return;
    ocupadoRef.current = true;
    setFase("baixando");
    setMensagem("");
    try {
      await invoke("update_download_and_open", { url: nova.url, sha256: nova.sha256 });
      setFase("aberto");
      setMensagem("Instalador aberto. Siga as telas dele; o Whale Rocket será fechado para atualizar.");
    } catch (e) {
      setMensagem(typeof e === "string" ? e : "Não foi possível baixar a atualização.");
      setFase("erro");
    } finally {
      ocupadoRef.current = false;
    }
  }, [nova]);

  const dispensar = useCallback(() => {
    if (nova) aplicarRef.current({ dismissedUpdateVersion: nova.versao });
  }, [nova]);

  return {
    nova,
    fase,
    mensagem,
    emDia,
    mostrarAviso: deveMostrarAviso(nova?.versao ?? null, prefs.dismissedUpdateVersion),
    verificar,
    baixar,
    dispensar,
  };
}
