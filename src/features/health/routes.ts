import { Hono } from 'hono';

/** The image's health check calls this: it only shows the server answers. */
export function healthRoutes(): Hono {
  return new Hono().get('/health', (c) => c.text('ok'));
}
