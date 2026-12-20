// No test may reach a real host: test/setup/block-network.ts fails any connection that is not to localhost.
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { expect, it } from 'vitest';

it('fails a fetch to a host other than localhost', async () => {
  await expect(fetch('https://www.ah.nl/')).rejects.toThrow(/network.*www\.ah\.nl/i);
});

it('fails a raw socket to a host other than localhost', async () => {
  const socket = connect(443, 'example.com');
  const error = await new Promise<Error>((resolve) => socket.once('error', resolve));
  expect(error.message).toMatch(/network.*example\.com/i);
});

it('still allows a fetch to localhost', async () => {
  const server = createServer((_req, res) => res.end('ok')).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  try {
    const { port } = server.address() as { port: number };
    expect(await (await fetch(`http://localhost:${port}/`)).text()).toBe('ok');
  } finally {
    server.close();
  }
});
