import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';

const ErrnoErrorSchema = z.object({
  code: z.string().optional(),
});

function errorCodeOf(error: Error | string): string | undefined {
  const parsed = ErrnoErrorSchema.safeParse(error);
  return parsed.success ? parsed.data.code : undefined;
}

export function fileExists(filePath: string): boolean {
  try {
    return fs.existsSync(filePath);
  } catch {
    return false;
  }
}

export function directoryExists(dirPath: string): boolean {
  try {
    return fs.statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

export function readTextIfExists(filePath: string): string | null {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch (error) {
    if (error instanceof Error && errorCodeOf(error) === 'ENOENT') {
      return null;
    }
    return null;
  }
}

export function writeFileAtomic(filePath: string, content: string, mode = 0o600): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tempPath = path.join(dir, `.${path.basename(filePath)}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`);
  fs.writeFileSync(tempPath, content, { encoding: 'utf8', mode });

  try {
    fs.renameSync(tempPath, filePath);
  } catch (error) {
    const code = error instanceof Error ? errorCodeOf(error) : undefined;
    if (process.platform === 'win32' && (code === 'EPERM' || code === 'EACCES' || code === 'EBUSY')) {
      try {
        fs.copyFileSync(tempPath, filePath);
      } finally {
        try {
          fs.unlinkSync(tempPath);
        } catch {
          void 0;
        }
      }
      return;
    }
    try {
      fs.unlinkSync(tempPath);
    } catch {
      void 0;
    }
    throw error;
  }

  try {
    if (process.platform !== 'win32') {
      fs.chmodSync(filePath, mode);
    }
  } catch {
    void 0;
  }
}

export function removeFileIfExists(filePath: string): boolean {
  try {
    if (!fs.existsSync(filePath)) return false;
    fs.unlinkSync(filePath);
    return true;
  } catch {
    return false;
  }
}

export function findBinaryOnPath(
  name: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string | null {
  const rawPath = env.PATH ?? env.Path ?? '';
  if (!rawPath) return null;
  const separator = platform === 'win32' ? ';' : ':';
  const extensions = platform === 'win32'
    ? (env.PATHEXT?.split(';').filter((ext) => ext.trim().length > 0) ?? ['.EXE', '.CMD', '.BAT'])
    : [''];

  for (const dir of rawPath.split(separator)) {
    const trimmed = dir.trim();
    if (!trimmed) continue;
    for (const ext of extensions) {
      const candidate = path.join(trimmed, `${name}${ext}`);
      try {
        const stat = fs.statSync(candidate);
        if (stat.isFile()) return candidate;
      } catch {
        continue;
      }
    }
  }
  return null;
}

export function getFileModeOctal(filePath: string): string | null {
  try {
    const stat = fs.statSync(filePath);
    return `0${(stat.mode & 0o777).toString(8)}`;
  } catch {
    return null;
  }
}
