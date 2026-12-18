import { invoke } from "@tauri-apps/api/core";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import type {
  NetworkOverview,
  PingHistoryEntry,
  SpeedHistoryEntry,
} from "../types/network";

function drawReportHeader(
  doc: jsPDF,
  title: string,
  network?: NetworkOverview | null
) {
  // Deep purple brand banner
  doc.setFillColor(44, 14, 58);
  doc.rect(0, 0, 210, 30, "F");

  // Green accent strip
  doc.setFillColor(34, 197, 94);
  doc.rect(0, 30, 210, 2.2, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.text("Whale Rocket", 14, 14);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.setTextColor(216, 180, 254);
  doc.text(title, 14, 22);

  doc.setFontSize(9);
  doc.setTextColor(226, 232, 240);
  const nowStr = new Date().toLocaleString("pt-BR");
  doc.text(`Gerado em ${nowStr}`, 196, 15, { align: "right" });

  // Network context summary
  doc.setTextColor(51, 65, 85);
  doc.setFontSize(9);
  const netLine = network
    ? `Rede: ${network.networkName || "—"} (${network.connectionType})  •  Provedor: ${
        network.isp
      }  •  Local: ${network.location}`
    : "Relatório gerado localmente pelo Whale Rocket";
  doc.text(netLine, 14, 41);
}

function timestampSlug(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(
    d.getHours()
  )}${pad(d.getMinutes())}`;
}

export async function exportSpeedHistoryPdf(
  records: SpeedHistoryEntry[],
  network?: NetworkOverview | null
): Promise<string> {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  drawReportHeader(doc, "Histórico de Testes de Velocidade (Últimos 10)", network);

  autoTable(doc, {
    startY: 47,
    head: [["Data / Hora", "Motor", "Servidor", "Download", "Upload", "Ping"]],
    body: records.map((r) => [
      r.dateTime,
      r.engineLabel,
      r.serverLocation,
      `${r.downloadMbps.toFixed(1)} Mbps`,
      `${r.uploadMbps.toFixed(1)} Mbps`,
      `${r.pingMs.toFixed(0)} ms`,
    ]),
    styles: {
      fontSize: 9,
      cellPadding: 3,
      textColor: [30, 41, 59],
    },
    headStyles: {
      fillColor: [44, 14, 58],
      textColor: [255, 255, 255],
      fontStyle: "bold",
    },
    alternateRowStyles: {
      fillColor: [246, 248, 252],
    },
  });

  const buffer = doc.output("arraybuffer");
  const bytes = Array.from(new Uint8Array(buffer));
  const filename = `whale-rocket-velocidade-${timestampSlug()}.pdf`;
  return invoke<string>("save_report_pdf", { filename, bytes });
}

export async function exportPingHistoryPdf(
  records: PingHistoryEntry[],
  network?: NetworkOverview | null
): Promise<string> {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  drawReportHeader(doc, "Histórico de Diagnóstico de Ping (Últimos 10)", network);

  const rows: string[][] = [];
  for (const entry of records) {
    for (const t of entry.targets) {
      rows.push([
        entry.dateTime,
        `${t.label} (${t.host})`,
        t.online && t.avgMs !== null ? `${t.avgMs.toFixed(0)} ms` : "Offline",
        t.minMs !== null && t.maxMs !== null ? `${t.minMs} / ${t.maxMs} ms` : "—",
        t.jitterMs !== null ? `${t.jitterMs} ms` : "—",
        `${t.lossPercent}%`,
      ]);
    }
  }

  autoTable(doc, {
    startY: 47,
    head: [["Data / Hora", "Destino", "Média", "Mín / Máx", "Jitter", "Perda"]],
    body: rows,
    styles: {
      fontSize: 8.5,
      cellPadding: 2.6,
      textColor: [30, 41, 59],
    },
    headStyles: {
      fillColor: [44, 14, 58],
      textColor: [255, 255, 255],
      fontStyle: "bold",
    },
    alternateRowStyles: {
      fillColor: [246, 248, 252],
    },
  });

  const buffer = doc.output("arraybuffer");
  const bytes = Array.from(new Uint8Array(buffer));
  const filename = `whale-rocket-ping-${timestampSlug()}.pdf`;
  return invoke<string>("save_report_pdf", { filename, bytes });
}
