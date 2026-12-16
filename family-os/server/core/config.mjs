// Family settings that are personal (allergies, notification target) live outside the repo:
// ~/.config/family-os/family.json. Children's names/ids come from Kidsnote, not from here.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const CONFIG_FILE = process.env.FAMILY_OS_CONFIG || join(homedir(), '.config', 'family-os', 'family.json');

export function loadConfig(file = CONFIG_FILE) {
  try { return JSON.parse(readFileSync(file, 'utf8')); }
  catch (failure) {
    if (failure.code === 'ENOENT') return {};
    throw new Error(`설정 파일을 읽지 못했어요: ${file}`);
  }
}
