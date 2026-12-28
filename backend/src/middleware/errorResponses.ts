import { NextFunction, Request, Response } from 'express';
import { randomUUID } from 'crypto';

// Route handlers may receive database errors containing queries or connection details.
export function protectErrorResponses(req: Request, res: Response, next: NextFunction) {
  const requestId = randomUUID();
  res.setHeader('X-Request-ID', requestId);
  const json = res.json.bind(res);
  res.json = ((body: unknown) => {
    if (res.statusCode >= 500) {
      console.error('API request failed', { requestId, method: req.method, route: req.route?.path || 'unmatched', status: res.statusCode });
      return json({ error: res.statusCode === 503 ? 'Service unavailable' : 'Internal server error' });
    }
    if (res.statusCode === 409 && body && typeof body === 'object' &&
        'error' in body && typeof body.error === 'string' && /roster is locked/i.test(body.error)) {
      return json({ error: 'Event roster is locked' });
    }
    return json(body);
  }) as Response['json'];
  next();
}
