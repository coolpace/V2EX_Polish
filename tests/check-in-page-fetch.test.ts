import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { openCheckInPageSession } from '../apps/extension/src/background/check-in-page-fetch'
import type { CheckInPageFetchResponse } from '../apps/extension/src/types'

const pageResponse: CheckInPageFetchResponse = {
  ok: true,
  response: {
    status: 200,
    finalUrl: 'https://cn.v2ex.com/mission/daily',
    text: '<div>每日登录奖励已领取</div>',
    retryAfter: null,
    challenge: false,
  },
}

function stubTabs(
  tabs: Array<{ id: number, url: string, discarded?: boolean }>,
  sendMessage: (tabId: number, message: unknown) => Promise<unknown>,
) {
  const query = vi.fn(async () => tabs)
  const send = vi.fn(sendMessage)

  vi.stubGlobal('chrome', {
    tabs: {
      query,
      sendMessage: send,
      get: vi.fn(async (tabId: number) => tabs.find((tab) => tab.id === tabId)),
      remove: vi.fn(),
    },
  })

  return { query, send }
}

describe('签到页面会话', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('优先借用签到页，并跟随标签页所在官方域名', async () => {
    const { send } = stubTabs(
      [
        { id: 1, url: 'https://v2ex.com/' },
        { id: 2, url: 'https://cn.v2ex.com/mission/daily' },
      ],
      async () => pageResponse,
    )

    const session = await openCheckInPageSession()

    expect(session?.origin).toBe('https://cn.v2ex.com')

    await expect(session?.fetch('/mission/daily')).resolves.toEqual(pageResponse)
    expect(send).toHaveBeenCalledWith(2, expect.anything())
  })

  it('跟随其他官方镜像域名', async () => {
    stubTabs(
      [{ id: 1, url: 'https://jp.v2ex.com/t/123' }],
      async () => pageResponse,
    )

    const session = await openCheckInPageSession()

    expect(session?.origin).toBe('https://jp.v2ex.com')
  })

  it('跳过短链与测试环境标签页', async () => {
    stubTabs(
      [
        { id: 1, url: 'https://s.v2ex.com/mission/daily' },
        { id: 2, url: 'https://staging.v2ex.com/mission/daily' },
      ],
      async () => pageResponse,
    )

    await expect(openCheckInPageSession()).resolves.toBeUndefined()
  })

  it('首个标签页未送达时改用实际响应标签页的域名', async () => {
    const { send } = stubTabs(
      [
        { id: 1, url: 'https://cn.v2ex.com/t/1' },
        { id: 2, url: 'https://jp.v2ex.com/t/1' },
      ],
      async (tabId) => {
        if (tabId === 1) {
          throw new Error('Could not establish connection. Receiving end does not exist.')
        }

        return pageResponse
      },
    )

    const session = await openCheckInPageSession()

    expect(session?.origin).toBe('https://cn.v2ex.com')

    await expect(session?.fetch('/mission/daily')).resolves.toEqual(pageResponse)
    expect(session?.origin).toBe('https://jp.v2ex.com')
    expect(send).toHaveBeenCalledTimes(2)
  })
})
