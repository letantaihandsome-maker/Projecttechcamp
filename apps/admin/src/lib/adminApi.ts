export const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:4000/api';

export async function adminFetch<T>(
  path: string,
  token: string,
  options?: RequestInit,
): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(options?.headers || {}),
    },
    credentials: 'include',
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({ message: res.statusText }));
    throw new Error(Array.isArray(body.message) ? body.message.join(', ') : body.message || 'API Error');
  }
  return res.json() as Promise<T>;
}

export function formatVnd(v: number | string | null | undefined): string {
  return `${Number(v || 0).toLocaleString('vi-VN')}đ`;
}
