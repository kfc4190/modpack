import type { SourceMode } from "./types.ts";

export type EtaSample = {
  id: string;
  at: string;
  source: SourceMode | "dathost";
  bytesDownloaded: number;
  downloadSeconds: number;
  bytesPerSecond: number | null;
  /** Null when the sample timed the transfer only, not the site build. */
  overheadSeconds: number | null;
  modsTouched: number;
  note?: string;
};

export type EtaHistory = { samples: EtaSample[] };

const DEFAULT_SPEED: Record<string, number> = {
  dathost: 2_000_000,
  ssh: 500_000,
  ftp: 400_000,
  local: 80_000_000,
  export: 80_000_000,
};

const DEFAULT_OVERHEAD_SEC = 90;
const PER_MOD_SEC = 0.5;

export function estimateEta(input: {
  source: string;
  bytes: number;
  mods: number;
  history: EtaHistory;
}): { seconds: number; bytesPerSecond: number; basis: string } {
  const samples = input.history.samples.filter(
    (sample) => sample.source === input.source && sample.bytesPerSecond && sample.bytesPerSecond > 0,
  );
  const bytesPerSecond = samples.length
    ? samples.reduce((sum, sample) => sum + (sample.bytesPerSecond ?? 0), 0) / samples.length
    : DEFAULT_SPEED[input.source] ?? 500_000;
  const overheadSamples = samples.filter((sample) => sample.overheadSeconds != null);
  const overhead = overheadSamples.length
    ? overheadSamples.reduce((sum, sample) => sum + (sample.overheadSeconds ?? 0), 0) / overheadSamples.length
    : DEFAULT_OVERHEAD_SEC + PER_MOD_SEC * input.mods;
  const download = input.bytes > 0 ? input.bytes / bytesPerSecond : 0;
  const seconds = download + overhead;
  const basis = samples.length
    ? `Measured ${input.source} speed ${(bytesPerSecond / 1_000_000).toFixed(1)} MB/s from ${samples.length} sample(s), plus ${Math.round(overhead)}s overhead.`
    : `No measurements for ${input.source}. Using a conservative default of ${(bytesPerSecond / 1_000_000).toFixed(1)} MB/s and ${Math.round(overhead)}s overhead.`;
  return { seconds, bytesPerSecond, basis };
}

type DownloadStats = {
  measured_at?: string;
  runs?: Array<{
    run: number;
    total_bytes: number;
    total_seconds: number;
    bytes_per_second: number;
    label?: string;
  }>;
};

export function historyFromDownloadStats(stats: DownloadStats, at = "2026-12-08T10:20:00.000Z"): EtaHistory {
  const samples: EtaSample[] = [];
  for (const run of stats.runs ?? []) {
    samples.push({
      id: `dathost-download-${run.run}`,
      at,
      source: "dathost",
      bytesDownloaded: run.total_bytes,
      downloadSeconds: run.total_seconds,
      bytesPerSecond: run.bytes_per_second,
      overheadSeconds: null,
      modsTouched: 8,
      note: run.label,
    });
  }
  return { samples };
}

export function mergeHistory(existing: EtaHistory, seed: EtaHistory): EtaHistory {
  const ids = new Set(existing.samples.map((sample) => sample.id));
  const samples = [...existing.samples];
  for (const sample of seed.samples) {
    if (!ids.has(sample.id)) samples.push(sample);
  }
  return { samples: samples.slice(-40) };
}
