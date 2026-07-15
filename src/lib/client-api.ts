export async function apiFetch<T>(input: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(input, {
      ...init,
      credentials: "same-origin",
      headers: {
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
        ...init?.headers,
      },
    });
  } catch {
    throw new Error("无法连接服务器，请确认访问地址正确且网络可达");
  }
  const data = (await response.json().catch(() => ({}))) as T & {
    error?: string;
    result?: { message?: string };
  };
  if (!response.ok) throw new Error(data.error ?? data.result?.message ?? `请求失败 (${response.status})`);
  return data;
}
