import { getServiceWorkerRegistration } from '/@/lib/notification/serviceWorker'

vi.mock('/@/router', () => ({ default: {} }))
vi.mock('/@/store/ui/toast', () => ({
  useToastStore: () => ({ addToast: vi.fn() })
}))
vi.mock('/@/lib/notification/updateToast', () => ({
  setupUpdateToast: vi.fn()
}))

describe('getServiceWorkerRegistration', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('初回インストールに失敗した後は再登録し、同時に始まった再試行をまとめる', async () => {
    const first: { installing: object | null } = { installing: {} }
    const second = { active: {} }
    const register = vi
      .fn()
      .mockResolvedValueOnce(first)
      .mockResolvedValue(second)
    vi.stubGlobal('navigator', { serviceWorker: { register } })

    expect(await getServiceWorkerRegistration()).toBe(first)
    expect(await getServiceWorkerRegistration()).toBe(first)
    expect(register).toHaveBeenCalledOnce()

    first.installing = null
    const registrations = await Promise.all([
      getServiceWorkerRegistration(),
      getServiceWorkerRegistration()
    ])

    expect(registrations).toEqual([second, second])
    expect(await getServiceWorkerRegistration()).toBe(second)
    expect(register).toHaveBeenCalledTimes(2)
  })
})
