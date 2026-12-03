const apiBase = import.meta.env.VITE_API_BASE_URL || '/api'

async function prepareCsrf() {
  const root = apiBase.replace(/\/api\/?$/, '')
  await fetch(root + '/sanctum/csrf-cookie', { credentials: 'include', headers: { Accept: 'application/json' } })
}

export async function api<T = any>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers)
  if (options.method && !['GET', 'HEAD'].includes(options.method.toUpperCase())) {
    await prepareCsrf()
    const xsrf = document.cookie.split('; ').find(row => row.startsWith('XSRF-TOKEN='))?.slice('XSRF-TOKEN='.length)
    if (xsrf) headers.set('X-XSRF-TOKEN', decodeURIComponent(xsrf))
  }
  if (options.body && !(options.body instanceof FormData)) headers.set('Content-Type', 'application/json')
  headers.set('Accept', 'application/json')
  const response = await fetch(`${apiBase}${path}`, { ...options, credentials: 'include', headers })
  if (!response.ok) {
    const result = await response.json().catch(() => ({}))
    throw new Error(result.message || `İstek başarısız (${response.status})`)
  }
  if (response.headers.get('content-type')?.includes('application/json')) return response.json()
  return response as T
}

export function downloadUrl(path: string) { return `${apiBase}${path}` }

export async function download(path: string, filename: string) {
  const response = await api<Response>(path)
  const blob = await response.blob()
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}
