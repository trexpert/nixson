// Browser clients must use the same-origin /api proxy. Host must be preserved by that proxy.
export function validateRequestOrigin(req) {
  const reject = () => {
    throw Object.assign(new Error('Cross-origin API requests are forbidden'), { status: 403 });
  };
  if (req.headers['sec-fetch-site'] === 'cross-site') reject();
  const origin = req.headers.origin;
  if (origin === undefined) return;
  try {
    const url = new URL(origin);
    if (!['http:', 'https:'].includes(url.protocol) || url.origin !== origin || url.host !== req.headers.host)
      reject();
  } catch {
    reject();
  }
}

export function publicError(error) {
  // Child-process errors can contain argv, stderr and credentials. Keep them out of HTTP responses.
  return error.status >= 400 && error.status < 500 ? error.message : 'Internal server error';
}
