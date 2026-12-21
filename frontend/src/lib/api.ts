export class ApiError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

type FastApiDetail = string | { msg: string; loc?: (string | number)[] }[]

function messageFrom(detail: FastApiDetail | undefined, status: number): string {
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail) && detail.length > 0) {
    // Pydantic messages come as "Value error, <our message>".
    return detail.map((d) => d.msg.replace(/^Value error, /, '')).join(' ')
  }
  if (status === 0) return 'No hay conexión con el servidor. Comprueba que el portátil de EREBOR está encendido.'
  return 'Algo ha fallado. Vuelve a intentarlo en unos segundos.'
}

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  // Files travel as they are, with their own content type.
  const file = init.body instanceof Blob ? init.body : null
  let response: Response
  try {
    response = await fetch(path, {
      method: init.method ?? 'GET',
      credentials: 'same-origin',
      headers: init.body === undefined || file ? undefined : { 'Content-Type': 'application/json' },
      body: init.body === undefined ? undefined : file ?? JSON.stringify(init.body),
    })
  } catch {
    throw new ApiError(0, messageFrom(undefined, 0))
  }
  if (response.status === 401) {
    window.dispatchEvent(new Event('erebor:unauthorized'))
  }
  if (!response.ok) {
    let detail: FastApiDetail | undefined
    try {
      detail = ((await response.json()) as { detail?: FastApiDetail }).detail
    } catch {
      detail = undefined
    }
    throw new ApiError(response.status, messageFrom(detail, response.status))
  }
  if (response.status === 204) return undefined as T
  return (await response.json()) as T
}

export const fetcher = <T>(path: string) => api<T>(path)
