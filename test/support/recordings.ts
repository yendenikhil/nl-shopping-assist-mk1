import { readFileSync } from 'node:fs';

/** Reads a recorded real response from test/recordings/. Tests never touch the network. */
export function readRecording(fileName: string): string {
  return readFileSync(new URL(`../recordings/${fileName}`, import.meta.url), 'utf8');
}
