/** Rows for the CIDR cheat sheet, worked out by the same functions as the calculator. */
import { AWS_MAX_PREFIX, AWS_MIN_PREFIX, describeCidr, usableFor } from "./cidr";
import { encodeHash } from "./share";
import { toolPath } from "./tools";

export const CIDR_TOOL = "cidr-subnet-calculator";
export const SHEET_PATH = `${toolPath(CIDR_TOOL)}/cheat-sheet`;

export interface SheetRow {
  prefix: number;
  netmask: string;
  wildcard: string;
  total: number;
  usable: number;
  /** Usable addresses in an AWS subnet, or null for sizes AWS does not allow (outside /16 to /28). */
  aws: number | null;
  /** The size next to a /24: "256 × /24", "1 × /24" or "1/4 of a /24". */
  in24s: string;
  /** Opens the calculator on a 10.0.0.0 block of this size. */
  href: string;
}

export const SHEET_PREFIXES = Array.from({ length: 25 }, (_, i) => 32 - i); // /32 down to /8

export function sheetRow(prefix: number): SheetRow {
  const info = describeCidr({ ip: 10 * 2 ** 24, prefix });
  const total = 2 ** (32 - prefix);
  return {
    prefix,
    netmask: info.netmask,
    wildcard: info.wildcard,
    total,
    usable: usableFor(prefix, "standard"),
    aws: prefix >= AWS_MIN_PREFIX && prefix <= AWS_MAX_PREFIX ? usableFor(prefix, "aws") : null,
    in24s: prefix <= 24 ? `${(2 ** (24 - prefix)).toLocaleString("en-US")} × /24` : `1/${2 ** (prefix - 24)} of a /24`,
    href: `${toolPath(CIDR_TOOL)}${encodeHash({ cidr: `10.0.0.0/${prefix}` })}`,
  };
}

export const sheetRows = (): SheetRow[] => SHEET_PREFIXES.map(sheetRow);
