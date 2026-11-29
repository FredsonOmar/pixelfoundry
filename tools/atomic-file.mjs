import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';

/** Write beside the destination, then publish the complete file with one rename. */
export function writeFileAtomicSync(file, data) {
  const destination = path.resolve(file);
  const directory = path.dirname(destination);
  fs.mkdirSync(directory, { recursive: true });
  const temporary = path.join(directory, `.${path.basename(destination)}.${process.pid}.${randomBytes(8).toString('hex')}.tmp`);
  try {
    fs.writeFileSync(temporary, data, { flag: 'wx' });
    fs.renameSync(temporary, destination);
  } catch (error) {
    try { fs.unlinkSync(temporary); } catch {}
    throw error;
  }
}
