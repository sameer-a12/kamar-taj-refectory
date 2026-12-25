const UNREACHABLE = 'Could not reach the server';

const UNREADABLE = 'The server sent a reply that could not be read';

const GATEWAY_STATUSES = [502, 503, 504];

const LOGIN_PATH = '/api/auth/login';

const REQUEST_TIMEOUT_MS = 10_000;

let unauthorizedHandler = null;

export class ApiError extends Error {
  constructor(status, message, reason = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.reason = reason;
  }
}

export function setUnauthorizedHandler(handler) {
  unauthorizedHandler = handler;
}

function textField(value, name) {
  if (value !== null && typeof value === 'object' && typeof value[name] === 'string') {
    return value[name];
  }
  return null;
}

function parseText(text) {
  if (text === '') {
    return { readable: true, data: null };
  }
  try {
    return { readable: true, data: JSON.parse(text) };
  } catch {
    return { readable: false, data: null };
  }
}

export async function apiRequest(method, path, body) {
  const options = { method, headers: {}, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) };
  if (body !== undefined) {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }

  let response;
  let text;
  try {
    response = await fetch(path, options);
    text = await response.text();
  } catch {
    throw new ApiError(0, UNREACHABLE);
  }

  const { status } = response;
  const { readable, data } = parseText(text);

  if (response.ok) {
    if (!readable) {
      throw new ApiError(status, UNREADABLE);
    }
    return data;
  }

  const isLogin = method === 'POST' && path === LOGIN_PATH;
  if (status === 401 && !isLogin && unauthorizedHandler) {
    unauthorizedHandler();
  }

  if (GATEWAY_STATUSES.includes(status) && (!readable || data === null)) {
    throw new ApiError(status, UNREACHABLE);
  }

  throw new ApiError(
    status,
    textField(data, 'error') ?? `Request failed (${status})`,
    textField(data, 'reason'),
  );
}
