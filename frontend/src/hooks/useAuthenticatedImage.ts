import { useEffect, useState } from 'react';
import api from '../lib/api';

/** Fetches protected images through the JWT-aware API client and manages blob URLs. */
export function useAuthenticatedImage(path?: string | null): string | null {
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    setSrc(null);
    if (!path) return () => { active = false; };

    api.get(path, { responseType: 'blob' }).then(({ data }) => {
      if (!(data instanceof Blob)) return;
      objectUrl = URL.createObjectURL(data);
      if (active) setSrc(objectUrl);
      else URL.revokeObjectURL(objectUrl);
    }).catch(() => {
      if (active) setSrc(null);
    });

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [path]);

  return src;
}
