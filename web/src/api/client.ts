/** Typed API client. Errors carry the server's plain-language message. */

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      headers: { "content-type": "application/json" },
      ...init,
    });
  } catch {
    throw new ApiError(0, "Could not reach the undropped server.");
  }
  if (res.status === 401) {
    throw new ApiError(401, "Demo access code required.");
  }
  const text = await res.text();
  let body: { error?: string } & Record<string, unknown> | null = null;
  try {
    body = text ? (JSON.parse(text) as { error?: string }) : null;
  } catch {
    // Non-JSON body · fall through to the status message.
  }
  if (!res.ok) {
    throw new ApiError(
      res.status,
      (body?.error as string | undefined) ?? `Request failed (${res.status}).`,
    );
  }
  return body as T;
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: "POST", body: JSON.stringify(body ?? {}) }),
  patch: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: "PATCH", body: JSON.stringify(body ?? {}) }),
};
