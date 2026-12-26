/**
 * File downloads for the tools: file names, and a .tgz builder for multi-file output such as a
 * Helm chart. Pure, so it can be tested without a browser; the gzip step lives in the component.
 */

/**
 * The file name to save a code block as, from its title: "chart/values.yaml" → "values.yaml".
 * Returns undefined for titles that are not file names, such as "Apply it with the AWS CLI".
 */
export function downloadName(title: string | undefined): string | undefined {
  if (!title) return undefined;
  const base = title.trim().split("/").pop() ?? "";
  return /^[A-Za-z0-9][\w.-]*\.(ya?ml|json|tf|hcl|txt|toml|conf)$/.test(base) ? base : undefined;
}

/** MIME type for a downloaded text file. */
export function mimeFor(fileName: string): string {
  if (fileName.endsWith(".json")) return "application/json";
  if (/\.ya?ml$/.test(fileName)) return "application/yaml";
  // As text/plain, some browsers save "Dockerfile" as "Dockerfile.txt"
  return fileName.includes(".") ? "text/plain" : "application/octet-stream";
}

export interface ArchiveFile {
  path: string;
  content: string;
}

const BLOCK = 512;

function writeString(header: Uint8Array, offset: number, length: number, value: string) {
  const bytes = new TextEncoder().encode(value);
  if (bytes.length > length) throw new Error(`Tar field too long: ${value}`);
  header.set(bytes, offset);
}

/** Octal number, zero padded, followed by a NUL, filling `length` bytes. */
function writeOctal(header: Uint8Array, offset: number, length: number, value: number) {
  writeString(header, offset, length, value.toString(8).padStart(length - 1, "0") + "\0");
}

/** Splits a long path into the ustar prefix (up to 155 bytes) and name (up to 100 bytes). */
function splitPath(path: string): { prefix: string; name: string } {
  const size = (s: string) => new TextEncoder().encode(s).length;
  if (size(path) <= 100) return { prefix: "", name: path };
  for (let i = path.lastIndexOf("/"); i > 0; i = path.lastIndexOf("/", i - 1)) {
    const prefix = path.slice(0, i);
    const name = path.slice(i + 1);
    if (size(prefix) <= 155 && size(name) <= 100) return { prefix, name };
  }
  throw new Error(`Path too long for a tar archive: ${path}`);
}

/**
 * A POSIX ustar archive of plain files, uncompressed. Gzip it to get a .tgz that tar and
 * `helm install` read. `mtime` is in seconds; pass a fixed value for repeatable output.
 */
export function createTar(files: ArchiveFile[], mtime = Math.floor(Date.now() / 1000)): Uint8Array<ArrayBuffer> {
  const parts: Uint8Array[] = [];
  for (const file of files) {
    if (file.path.startsWith("/") || file.path.split("/").includes("..")) throw new Error(`Unsafe path: ${file.path}`);
    const data = new TextEncoder().encode(file.content);
    const header = new Uint8Array(BLOCK);
    const { prefix, name } = splitPath(file.path);
    writeString(header, 0, 100, name);
    writeOctal(header, 100, 8, 0o644);
    writeOctal(header, 108, 8, 0);
    writeOctal(header, 116, 8, 0);
    writeOctal(header, 124, 12, data.length);
    writeOctal(header, 136, 12, mtime);
    header.fill(0x20, 148, 156); // checksum is computed with its own field as spaces
    header[156] = 0x30; // "0": regular file
    writeString(header, 257, 6, "ustar\0");
    writeString(header, 263, 2, "00");
    writeString(header, 345, 155, prefix);
    const sum = header.reduce((total, byte) => total + byte, 0);
    writeString(header, 148, 8, sum.toString(8).padStart(6, "0") + "\0 ");
    parts.push(header, data);
    const pad = (BLOCK - (data.length % BLOCK)) % BLOCK;
    if (pad) parts.push(new Uint8Array(pad));
  }
  parts.push(new Uint8Array(BLOCK * 2)); // end of archive

  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}
