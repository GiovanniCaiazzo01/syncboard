import { mkdir, writeFile } from 'node:fs/promises';
import { cpus, totalmem } from 'node:os';
import { fileURLToPath } from 'node:url';

export function percentiles(samples: number[]) {
  const sorted = samples.toSorted((a, b) => a - b);
  const at = (p: number) =>
    round(sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? NaN);
  return { samples: sorted.length, p50: at(0.5), p95: at(0.95), p99: at(0.99), max: at(1) };
}

export const round = (value: number) => Math.round(value * 100) / 100;
export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Prints the results and keeps them next to a description of the machine. */
export async function report(name: string, results: unknown): Promise<void> {
  const environment = {
    date: new Date().toISOString().slice(0, 10),
    cpu: cpus()[0]?.model,
    threads: cpus().length,
    memoryGB: Math.round(totalmem() / 2 ** 30),
    platform: process.platform,
    node: process.version,
  };
  const directory = fileURLToPath(new URL('results/', import.meta.url));
  await mkdir(directory, { recursive: true });
  const text = JSON.stringify({ environment, results }, null, 2);
  await writeFile(`${directory}${name}.json`, `${text}\n`);
  console.log(name, text);
}
