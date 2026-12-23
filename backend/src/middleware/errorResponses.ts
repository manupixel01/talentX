import { NextFunction, Request, Response } from 'express';

// Route handlers may receive database errors containing queries or connection details.
export function protectErrorResponses(_req: Request, res: Response, next: NextFunction) {
  const json = res.json.bind(res);
  res.json = ((body: unknown) => {
    if (res.statusCode >= 500) {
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
