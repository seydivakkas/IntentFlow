/**
 * Runtime loopback-only network guard for Node.js.
 * Blocks non-loopback outbound fetch, HTTP/HTTPS request/get, raw TCP sockets, DNS lookup, and WebSocket.
 */
import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

let installed = false;
let blockedCount = 0;

export function isLoopbackHost(host: string | undefined | null): boolean {
  if (!host) return false;
  const clean = host.trim().toLowerCase().replace(/^\[|\]$/g, "");
  return LOOPBACK_HOSTS.has(clean) || LOOPBACK_HOSTS.has(`[${clean}]`);
}

export function blockedAttempts(): number {
  return blockedCount;
}

export function resetBlockedAttemptsForTest(): void {
  blockedCount = 0;
}

function recordBlocked(): Error {
  blockedCount += 1;
  return new Error("EXTERNAL_NETWORK_BLOCKED");
}

function extractHost(input: unknown): string | null {
  if (typeof input === "string") {
    try {
      return new URL(input).hostname;
    } catch {
      return null;
    }
  }
  if (input instanceof URL) {
    return input.hostname;
  }
  if (input && typeof input === "object") {
    const obj = input as Record<string, unknown>;
    if (typeof obj.url === "string") {
      try {
        return new URL(obj.url).hostname;
      } catch {
        return null;
      }
    }
    if (typeof obj.hostname === "string") return obj.hostname;
    if (typeof obj.host === "string") return obj.host.split(":")[0] ?? null;
  }
  return null;
}

function extractSocketHost(args: unknown[]): { isPipe: boolean; host?: string } {
  let first = args[0];
  let second = args[1];

  // Node.js net._normalizeArgs passes [options, cb] as args[0]
  if (Array.isArray(first)) {
    second = first[1];
    first = first[0];
  }

  if (typeof first === "object" && first !== null) {
    const o = first as Record<string, unknown>;
    if (typeof o.path === "string") {
      return { isPipe: true };
    }
    const rawHost =
      typeof o.host === "string"
        ? o.host
        : typeof o.hostname === "string"
          ? o.hostname
          : "127.0.0.1";
    return { isPipe: false, host: rawHost };
  }
  if (typeof first === "number") {
    const rawHost = typeof second === "string" ? second : "127.0.0.1";
    return { isPipe: false, host: rawHost };
  }
  if (typeof first === "string") {
    return { isPipe: true };
  }
  return { isPipe: false, host: "127.0.0.1" };
}

export function installOfflineGuard(): void {
  if (installed) return;
  installed = true;

  // Guard global fetch
  if (typeof globalThis.fetch === "function") {
    const origFetch = globalThis.fetch.bind(globalThis);
    globalThis.fetch = (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      const host = extractHost(input);
      if (!isLoopbackHost(host)) {
        return Promise.reject(recordBlocked());
      }
      return origFetch(input, init);
    };
  }

  // Guard global WebSocket (Node 22+)
  if (typeof globalThis.WebSocket === "function") {
    const OrigWS = globalThis.WebSocket;
    const GuardedWS = class extends OrigWS {
      constructor(url: string | URL, protocols?: string | string[]) {
        const host = extractHost(url);
        if (!isLoopbackHost(host)) {
          throw recordBlocked();
        }
        super(url, protocols);
      }
    };
    (globalThis as unknown as Record<string, unknown>).WebSocket = GuardedWS;
  }

  // Guard http.request & http.get
  const origHttpReq = http.request.bind(http);
  const guardedHttpReq = (urlOrOpts: unknown, optsOrCb?: unknown, cb?: unknown) => {
    const host =
      extractHost(urlOrOpts) ?? (typeof optsOrCb === "object" ? extractHost(optsOrCb) : null) ?? "localhost";
    if (!isLoopbackHost(host)) {
      throw recordBlocked();
    }
    return (origHttpReq as (...args: unknown[]) => http.ClientRequest)(urlOrOpts, optsOrCb, cb);
  };
  (http as unknown as Record<string, unknown>).request = guardedHttpReq;
  (http as unknown as Record<string, unknown>).get = (urlOrOpts: unknown, optsOrCb?: unknown, cb?: unknown) => {
    const req = guardedHttpReq(urlOrOpts, optsOrCb, cb);
    req.end();
    return req;
  };

  // Guard https.request & https.get
  const origHttpsReq = https.request.bind(https);
  const guardedHttpsReq = (urlOrOpts: unknown, optsOrCb?: unknown, cb?: unknown) => {
    const host = extractHost(urlOrOpts) ?? (typeof optsOrCb === "object" ? extractHost(optsOrCb) : null);
    if (!isLoopbackHost(host)) {
      throw recordBlocked();
    }
    return (origHttpsReq as (...args: unknown[]) => http.ClientRequest)(urlOrOpts, optsOrCb, cb);
  };
  (https as unknown as Record<string, unknown>).request = guardedHttpsReq;
  (https as unknown as Record<string, unknown>).get = (urlOrOpts: unknown, optsOrCb?: unknown, cb?: unknown) => {
    const req = guardedHttpsReq(urlOrOpts, optsOrCb, cb);
    req.end();
    return req;
  };

  // Guard dns.lookup & dns.promises.lookup
  const origDnsLookup = dns.lookup.bind(dns);
  (dns as unknown as Record<string, unknown>).lookup = (
    hostname: string,
    optionsOrCb: unknown,
    maybeCb?: unknown,
  ) => {
    if (!isLoopbackHost(hostname)) {
      const err = recordBlocked();
      const cb = typeof optionsOrCb === "function" ? optionsOrCb : maybeCb;
      if (typeof cb === "function") {
        queueMicrotask(() => (cb as (e: Error) => void)(err));
        return;
      }
      throw err;
    }
    return (origDnsLookup as (...a: unknown[]) => unknown)(hostname, optionsOrCb, maybeCb);
  };

  if (dns.promises && typeof dns.promises.lookup === "function") {
    const origPromisesLookup = dns.promises.lookup.bind(dns.promises);
    (dns.promises as unknown as Record<string, unknown>).lookup = (hostname: string, options?: unknown) => {
      if (!isLoopbackHost(hostname)) {
        return Promise.reject(recordBlocked());
      }
      return (origPromisesLookup as (...a: unknown[]) => unknown)(hostname, options);
    };
  }

  // Guard net.Socket.prototype.connect (handling both direct args and normalized [options, cb] arrays)
  const origConnect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function patchedConnect(this: net.Socket, ...args: unknown[]) {
    const target = extractSocketHost(args);
    if (!target.isPipe && target.host && !isLoopbackHost(target.host)) {
      throw recordBlocked();
    }
    return (origConnect as (...a: unknown[]) => net.Socket).apply(this, args);
  } as typeof net.Socket.prototype.connect;
}
