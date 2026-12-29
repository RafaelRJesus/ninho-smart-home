export async function api(path, { method = 'GET', body } = {}) {
  let response;
  try {
    response = await fetch(`/api${path}`, { method, headers: body && { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  } catch {
    throw new Error('Sem contato com o servidor do Ninho.');
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(data.error || 'Algo deu errado.'), { status: response.status });
  return data;
}

export const post = (path, body = {}) => api(path, { method: 'POST', body });
