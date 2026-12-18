import { invoke } from "@tauri-apps/api/core";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import type {
  DiskBenchmarkResult,
  StorageAndBatteryHealth,
} from "../types/diagnostics";
import type { HardwareSpecs } from "../types/hardware";
import { formatBytes, formatUptime, type SystemOverview } from "../types/system";
import type { ThermalSnapshot } from "../types/temperatures";

export interface PcReportInput {
  overview: SystemOverview;
  thermal: ThermalSnapshot | null;
  wrScore: number;
  scoreSummary: string;
  benchmark?: DiskBenchmarkResult | null;
}

export async function exportFullPcReportPdf(
  input: PcReportInput
): Promise<string | null> {
  // Fetch fresh Hardware + SMART/Battery health in parallel for a truly complete report
  const [specsRes, healthRes] = await Promise.allSettled([
    invoke<HardwareSpecs>("get_hardware_specs"),
    invoke<StorageAndBatteryHealth>("get_storage_and_battery_health"),
  ]);

  const specs = specsRes.status === "fulfilled" ? specsRes.value : null;
  const health = healthRes.status === "fulfilled" ? healthRes.value : null;

  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });

  // Brand Header
  doc.setFillColor(44, 14, 58);
  doc.rect(0, 0, 210, 30, "F");
  doc.setFillColor(34, 197, 94);
  doc.rect(0, 30, 210, 2.2, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.text("Whale Rocket Suite — Laudo Rocket", 14, 14);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(216, 180, 254);
  doc.text(
    `${input.overview.hostname} • ${input.overview.osName} ${input.overview.osVersion} • WR Score: ${input.wrScore}/100`,
    14,
    22
  );

  doc.setFontSize(8.5);
  doc.setTextColor(226, 232, 240);
  doc.text(`Gerado em ${new Date().toLocaleString("pt-BR")}`, 196, 14, {
    align: "right",
  });

  // 1. General Summary & WR Score
  const cpuTemp =
    input.thermal?.cpuPackageC ??
    (input.thermal?.cpuCores.length
      ? Math.max(...input.thermal.cpuCores.map((c) => c.valueC))
      : null);
  const gpuThermal =
    input.thermal?.gpus.find((g) => g.coreTempC !== null) ??
    input.thermal?.gpus[0];

  autoTable(doc, {
    startY: 38,
    head: [["Resumo Geral & Diagnóstico", "Valor"]],
    body: [
      ["Nota de Saúde (WR Score)", `${input.wrScore} / 100 — ${input.scoreSummary}`],
      ["Computador / Sistema", `${input.overview.hostname} (${input.overview.osName} ${input.overview.osVersion})`],
      ["Tempo Ligado", formatUptime(input.overview.uptimeSeconds)],
      [
        "Processador (CPU)",
        `${input.overview.cpuBrand} (${input.overview.cpuCores} threads) • Uso ${input.overview.cpuUsagePercent.toFixed(1)}%${
          cpuTemp !== null ? ` • ${cpuTemp.toFixed(0)}°C` : ""
        }`,
      ],
      [
        "Placa de Vídeo (GPU)",
        `${input.overview.gpuName || "Integrada / Padrão"}${
          input.overview.gpuUsagePercent !== null
            ? ` • Uso ${input.overview.gpuUsagePercent.toFixed(0)}%`
            : ""
        }${
          gpuThermal?.coreTempC !== null && gpuThermal?.coreTempC !== undefined
            ? ` • ${gpuThermal.coreTempC.toFixed(0)}°C`
            : ""
        }`,
      ],
      [
        "Memória RAM",
        `${formatBytes(input.overview.usedMemoryBytes)} / ${formatBytes(
          input.overview.totalMemoryBytes
        )} (${input.overview.memoryUsagePercent.toFixed(0)}%)`,
      ],
      ...(input.benchmark
        ? [
            [
              "Velocidade do Disco",
              `${input.benchmark.drive} • Leitura ${input.benchmark.readMbS.toFixed(0)} MB/s • Escrita ${input.benchmark.writeMbS.toFixed(0)} MB/s (${input.benchmark.rating})`,
            ],
          ]
        : []),
      ...(specs?.motherboard
        ? [
            [
              "Placa-Mãe & BIOS",
              `${specs.motherboard.manufacturer} ${specs.motherboard.product} • BIOS ${specs.motherboard.biosVersion}`,
            ],
          ]
        : []),
    ],
    theme: "grid",
    headStyles: { fillColor: [44, 14, 58], textColor: [255, 255, 255], fontSize: 9.5 },
    bodyStyles: { fontSize: 8.5, textColor: [30, 41, 59] },
    columnStyles: { 0: { fontStyle: "bold", cellWidth: 52 } },
  });

  // 2. Storage & SMART Health
  const lastY1 = (doc as unknown as { lastAutoTable?: { finalY: number } })
    .lastAutoTable?.finalY ?? 110;

  if (health && health.disks.length > 0) {
    autoTable(doc, {
      startY: lastY1 + 7,
      head: [["Disco Físico", "Tipo", "Tamanho", "Saúde", "Vida Útil", "Temp."]],
      body: health.disks.map((d) => [
        d.friendlyName,
        d.mediaType,
        `${d.sizeGb.toFixed(0)} GB`,
        d.healthStatus,
        d.lifeRemainingPercent !== null ? `${d.lifeRemainingPercent}%` : "—",
        d.temperatureC !== null ? `${d.temperatureC}°C` : "—",
      ]),
      theme: "striped",
      headStyles: { fillColor: [22, 163, 74], textColor: [255, 255, 255], fontSize: 9 },
      bodyStyles: { fontSize: 8.5 },
    });
  }

  // 3. Battery Health (if notebook)
  const lastY2 = (doc as unknown as { lastAutoTable?: { finalY: number } })
    .lastAutoTable?.finalY ?? lastY1 + 20;

  if (health?.battery) {
    const b = health.battery;
    autoTable(doc, {
      startY: lastY2 + 7,
      head: [["Bateria (Notebook)", "Detalhes"]],
      body: [
        ["Status / Carga", `${b.status} (${b.chargePercent}%)`],
        [
          "Saúde da Bateria",
          b.healthPercent !== null ? `${b.healthPercent}% da capacidade original` : "—",
        ],
        [
          "Capacidade (Atual / Original)",
          b.fullChargeCapacityMwh && b.designCapacityMwh
            ? `${b.fullChargeCapacityMwh} mWh / ${b.designCapacityMwh} mWh`
            : "—",
        ],
        ["Ciclos de Carga", b.cycleCount !== null ? `${b.cycleCount} ciclos` : "—"],
      ],
      theme: "grid",
      headStyles: { fillColor: [44, 14, 58], textColor: [255, 255, 255], fontSize: 9 },
      bodyStyles: { fontSize: 8.5 },
      columnStyles: { 0: { fontStyle: "bold", cellWidth: 55 } },
    });
  }

  // 4. Logical Drives
  const lastY3 = (doc as unknown as { lastAutoTable?: { finalY: number } })
    .lastAutoTable?.finalY ?? lastY2 + 20;

  autoTable(doc, {
    startY: lastY3 + 7,
    head: [["Unidade", "Sistema", "Usado", "Livre", "Total", "Ocupação"]],
    body: input.overview.disks.map((d) => [
      d.mountPoint,
      d.fileSystem || "Local",
      formatBytes(d.usedBytes),
      formatBytes(d.availableBytes),
      formatBytes(d.totalBytes),
      `${d.usagePercent.toFixed(0)}%`,
    ]),
    theme: "striped",
    headStyles: { fillColor: [51, 65, 85], textColor: [255, 255, 255], fontSize: 9 },
    bodyStyles: { fontSize: 8.5 },
  });

  // Footer
  const pageCount = doc.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(148, 163, 184);
    doc.text(
      `Whale Rocket Suite v0.10 Beta • Diagnóstico 100% Local • Página ${i} de ${pageCount}`,
      105,
      290,
      { align: "center" }
    );
  }

  const dataUri = doc.output("datauristring");
  const base64 = dataUri.split(",")[1] ?? "";
  const safeHost = input.overview.hostname.replace(/[^a-zA-Z0-9_-]/g, "_");
  const dateStamp = new Date().toISOString().slice(0, 10);
  const suggestedName = `Laudo-Rocket-${safeHost}-${dateStamp}.pdf`;

  const savedPath = await invoke<string | null>("save_report_pdf", {
    suggestedName,
    base64Data: base64,
  });

  return savedPath;
}
