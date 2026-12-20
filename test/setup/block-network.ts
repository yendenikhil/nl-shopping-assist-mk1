// Fails any test that tries to reach a host other than localhost, so no test can touch a Store.
import net from 'node:net';

const LOCAL = new Set(['localhost', '127.0.0.1', '::1', '[::1]', '0.0.0.0', '']);

function refuse(host: string): Error {
  return new Error(`Tests may not use the network: blocked a connection to ${host}`);
}

const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (!LOCAL.has(url.hostname)) return Promise.reject(refuse(url.hostname));
  return realFetch(input, init);
};

const realConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (this: net.Socket, ...rawArgs: unknown[]) {
  // net.connect hands over its already-normalized arguments as one array.
  const args = Array.isArray(rawArgs[0]) ? (rawArgs[0] as unknown[]) : rawArgs;
  const first = args[0];
  const options = typeof first === 'object' && first !== null ? (first as { host?: string; path?: string }) : null;
  if (!options?.path && !(typeof first === 'string' && args.length === 1)) {
    const host = options ? options.host : typeof args[1] === 'string' ? args[1] : undefined;
    if (!LOCAL.has(host ?? '')) {
      queueMicrotask(() => this.destroy(refuse(String(host))));
      return this;
    }
  }
  return (realConnect as (...a: unknown[]) => net.Socket).apply(this, rawArgs);
} as typeof net.Socket.prototype.connect;
