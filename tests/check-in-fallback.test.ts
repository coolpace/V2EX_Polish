import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { StorageKey } from '../apps/extension/src/constants'
import type { StorageSettings } from '../apps/extension/src/types'

vi.mock('../apps/extension/src/utils', () => ({
  getStorage: vi.fn(),
  setStorage: vi.fn(),
}))

import { checkIn } from '../apps/extension/src/background/daily-check-in'
import { getStorage, setStorage } from '../apps/extension/src/utils'

function setupDailyStorage(): void {
  let dailyInfo: StorageSettings[StorageKey.Daily] = {
    schemaVersion: 3,
    memberName: 'alice',
    rewardDay: '2000-01-01',
    phase: 'scheduled',
    targetAt: 0,
    nextActionAt: 0,
  }

  vi.mocked(getStorage).mockImplementation(async () => ({
    [StorageKey.Options]: { autoCheckIn: { enabled: true } },
    [StorageKey.Daily]: dailyInfo,
  } as StorageSettings))
  vi.mocked(setStorage).mockImplementation(async (key, value) => {
    if (key === StorageKey.Daily) {
      dailyInfo = value as StorageSettings[StorageKey.Daily]
    }
  })
}

function stubExtensionTabs(
  tabs: Array<{ id: number, url: string }>,
  sendMessage: (tabId: number, message: unknown) => Promise<unknown>,
): void {
  vi.stubGlobal('chrome', {
    runtime: { id: 'test-extension' },
    tabs: {
      query: vi.fn(async () => tabs),
      sendMessage: vi.fn(sendMessage),
      get: vi.fn(async () => ({ active: false })),
      remove: vi.fn(),
      create: vi.fn(),
    },
  })
}

function pageOk(text: string, finalUrl: string) {
  return {
    ok: true as const,
    response: {
      status: 200,
      finalUrl,
      text,
      retryAfter: null,
      challenge: false,
    },
  }
}

describe('签到页面通道回退', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('签到页网络失败时回退后台请求，并沿用标签页所在官方域名', async () => {
    setupDailyStorage()
    stubExtensionTabs(
      [{ id: 1, url: 'https://cn.v2ex.com/mission/daily' }],
      async () => ({ ok: false, code: 'network', message: 'TypeError: Failed to fetch' }),
    )
    const fetchMock = vi.fn(async () => new Response(
      '<div>今日登录奖励已领取，已连续登录 42 天</div>',
      { status: 200 },
    ))

    vi.stubGlobal('fetch', fetchMock)

    await expect(checkIn({ force: true, trigger: 'manual' })).resolves.toMatchObject({
      status: 'already',
      checkInDays: 42,
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]

    expect(url).toBe('https://cn.v2ex.com/mission/daily')
    expect(init.headers).toMatchObject({ Referer: 'https://cn.v2ex.com/mission/daily' })
  })

  it('领取请求失败时不回退后台，避免重复提交', async () => {
    setupDailyStorage()
    const dailyUrl = 'https://cn.v2ex.com/mission/daily'
    let messageCount = 0

    stubExtensionTabs(
      [{ id: 1, url: dailyUrl }],
      async () => {
        messageCount += 1

        if (messageCount === 1) {
          return pageOk(
            '<a href="/mission/daily/redeem?once=111">领取每日登录奖励</a>',
            dailyUrl,
          )
        }

        if (messageCount === 2) {
          return { ok: false, code: 'network', message: 'TypeError: Failed to fetch' }
        }

        return pageOk(
          '<a href="/mission/daily/redeem?once=222">领取每日登录奖励</a>',
          dailyUrl,
        )
      },
    )
    const fetchMock = vi.fn(async () => new Response('unexpected', { status: 500 }))

    vi.stubGlobal('fetch', fetchMock)

    await expect(checkIn({ force: true, trigger: 'manual' })).resolves.toMatchObject({
      status: 'failed',
      code: 'network',
      stage: 'redeem',
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
