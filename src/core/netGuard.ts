import net from "node:net";
import dns from "node:dns";

export type MetaErrorCode =
  | "INVALID_URL"
  | "BLOCKED_ADDRESS"
  | "TIMEOUT"
  | "TOO_MANY_REDIRECTS"
  | "NETWORK";

/** Ошибка с кодом: интерфейс может по коду решить, что показать пользователю. */
export class SiteMetaError extends Error {
  constructor(
    public readonly code: MetaErrorCode,
    message: string,
    options?: { cause?: unknown }
  ) {
    super(message, options);
    this.name = "SiteMetaError";
  }
}

// Диапазоны, в которые приложению ходить нельзя (локальные, частные, служебные).
const blocked = new net.BlockList();
const V4: Array<[string, number]> = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
];
const V6: Array<[string, number]> = [
  ["::", 128], ["::1", 128], ["64:ff9b::", 96], ["100::", 64],
  ["2001:db8::", 32], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8],
  // Формы, в которые можно «спрятать» IPv4 (127.0.0.1, 10.x и т.д.) и обойти список выше:
  ["::", 96],        // IPv4-совместимые адреса (::127.0.0.1, ::7f00:1), заодно ::1
  ["2002::", 16],    // 6to4: 2002:7f00:1:: содержит 127.0.0.1
  ["2001::", 32],    // Teredo
  ["fec0::", 10],    // устаревшие site-local адреса
];
for (const [addr, prefix] of V4) blocked.addSubnet(addr, prefix, "ipv4");
for (const [addr, prefix] of V6) blocked.addSubnet(addr, prefix, "ipv6");

/** IPv4-адрес, «спрятанный» в IPv6 (::ffff:127.0.0.1 или ::ffff:7f00:1). */
function mappedV4(ip: string): string | null {
  const lower = ip.toLowerCase();
  if (!lower.startsWith("::ffff:")) return null;
  const rest = lower.slice(7);
  if (rest.includes(".")) return rest;
  const parts = rest.split(":");
  if (parts.length !== 2) return null;
  const hi = parseInt(parts[0], 16);
  const lo = parseInt(parts[1], 16);
  if (Number.isNaN(hi) || Number.isNaN(lo)) return null;
  return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
}

export function isPublicAddress(ip: string): boolean {
  const family = net.isIP(ip);
  if (family === 0) return false;
  if (family === 4) return !blocked.check(ip, "ipv4");
  const v4 = mappedV4(ip);
  if (v4) return !blocked.check(v4, "ipv4");
  return !blocked.check(ip, "ipv6");
}

const blockedMessage = (what: string) =>
  `Адрес ${what} ведёт во внутреннюю сеть или на этот компьютер, данные сайта не загружаются`;

/** Если в ссылке стоит сам IP (а не имя), DNS не вызывается, поэтому проверяем его заранее. */
export function assertPublicHostLiteral(hostname: string): void {
  const host = hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(host) && !isPublicAddress(host)) {
    throw new SiteMetaError("BLOCKED_ADDRESS", blockedMessage(host));
  }
}

type LookupCallback = (err: NodeJS.ErrnoException | null, address: unknown, family?: number) => void;

/**
 * Свой DNS-lookup для http.request: проверяет IP в момент соединения.
 * Это защищает от DNS-rebinding: сайт не сможет подсунуть публичный IP при проверке
 * и внутренний при подключении, потому что подключаемся именно по проверенному адресу.
 */
export function safeLookup(hostname: string, options: dns.LookupOptions, callback: LookupCallback): void {
  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, undefined);
    const list = addresses as dns.LookupAddress[];
    const bad = list.find((a) => !isPublicAddress(a.address));
    if (bad) {
      return callback(new SiteMetaError("BLOCKED_ADDRESS", blockedMessage(hostname)) as NodeJS.ErrnoException, undefined);
    }
    if (options.all) return callback(null, list);
    callback(null, list[0].address, list[0].family);
  });
}
