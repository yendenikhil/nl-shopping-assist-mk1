/**
 * A fake ntfy server on a loopback port: it records what is published to it. Point the app at it
 * with the `ntfyServerUrl` setting, and `close()` it after the test.
 */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface Published {
  method: string;
  path: string;
  title: string;
  message: string;
}

export async function startFakeNtfy() {
  const published: Published[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      if (fake.status === 200) {
        published.push({
          method: req.method ?? '',
          path: req.url ?? '',
          title: String(req.headers.title ?? ''),
          message: Buffer.concat(chunks).toString('utf8'),
        });
      }
      res.writeHead(fake.status, fake.location ? { location: fake.location } : {});
      res.end();
    });
  });
  const fake = {
    url: '',
    /** What was accepted, oldest first. A refused publish is not recorded. */
    published,
    /** The HTTP status to answer with; anything but 200 refuses the publish. */
    status: 200,
    /** Where to redirect to, when `status` is a redirect. */
    location: '',
    close: () =>
      new Promise<void>((resolve) => {
        if (!server.listening) return resolve();
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  fake.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return fake;
}
