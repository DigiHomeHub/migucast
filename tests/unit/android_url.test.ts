import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../src/config.js", () => ({
  enableHdr: false,
  enableH265: false,
  debug: false,
  logLevel: "info",
  logFile: undefined,
}));

vi.mock("../../src/utils/time.js", () => ({
  getLogDateTime: vi.fn(() => "2026-01-01 00:00:00:000"),
}));

vi.mock("../../src/api/migu_client.js", () => ({
  fetchPlaybackUrl: vi.fn(),
  fetchPlaybackUrl720p: vi.fn(),
}));

vi.mock("../../src/utils/dd_calcu_url.js", () => ({
  getDdCalcuUrl: vi.fn(
    (url: string) => url + "&ddCalcu=mocked&sv=10004&ct=android",
  ),
  getDdCalcuUrl720p: vi.fn(
    (url: string) => url + "&ddCalcu=mocked720p&sv=10004&ct=android",
  ),
}));

vi.mock("../../src/utils/channel_list.js", () => ({
  delay: vi.fn(() => Promise.resolve()),
}));

vi.mock("../../src/logger.js", () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    trace: vi.fn(),
  },
  setLoggerImpl: vi.fn(),
}));

import {
  fetchPlaybackUrl,
  fetchPlaybackUrl720p,
} from "../../src/api/migu_client.js";
import {
  getDdCalcuUrl,
  getDdCalcuUrl720p,
} from "../../src/utils/dd_calcu_url.js";
import {
  getAndroidUrl,
  getAndroidUrl720p,
  resolveRedirectUrl,
  printLoginInfo,
} from "../../src/utils/android_url.js";
import { logger } from "../../src/logger.js";

const mockFetchPlaybackUrl = vi.mocked(fetchPlaybackUrl);
const mockFetchPlaybackUrl720p = vi.mocked(fetchPlaybackUrl720p);
const mockGetDdCalcuUrl = vi.mocked(getDdCalcuUrl);
const mockGetDdCalcuUrl720p = vi.mocked(getDdCalcuUrl720p);
const mockLogger = vi.mocked(logger);

beforeEach(() => {
  vi.clearAllMocks();
});

describe("android_url", () => {
  describe("getAndroidUrl", () => {
    it("returns empty result when rateType <= 1", async () => {
      const result = await getAndroidUrl("user1", "token1", "pid1", 1);
      expect(result).toEqual({ url: "", rateType: 0, content: null });
      expect(mockFetchPlaybackUrl).not.toHaveBeenCalled();
    });

    it("returns encrypted URL on success", async () => {
      mockFetchPlaybackUrl.mockResolvedValueOnce({
        body: {
          urlInfo: {
            url: "http://play.example.com/live?puData=abc",
            rateType: "4",
          },
          content: { contId: "pid1" },
        },
      });

      const result = await getAndroidUrl("user1", "token1", "pid1", 4);

      expect(result.url).toContain("&ddCalcu=mocked");
      expect(result.rateType).toBe(4);
    });

    it("returns empty URL when urlInfo.url is missing", async () => {
      mockFetchPlaybackUrl.mockResolvedValueOnce({
        body: { urlInfo: {} },
      });

      const result = await getAndroidUrl("user1", "token1", "pid1", 4);
      expect(result.url).toBe("");
      expect(result.rateType).toBe(0);
    });

    it("returns empty result when API returns undefined", async () => {
      mockFetchPlaybackUrl.mockResolvedValueOnce(undefined);

      const result = await getAndroidUrl("user1", "token1", "pid1", 4);
      expect(result).toEqual({ url: "", rateType: 0, content: null });
    });

    it("retries with lower quality on TIPS_NEED_MEMBER", async () => {
      mockFetchPlaybackUrl
        .mockResolvedValueOnce({
          rid: "TIPS_NEED_MEMBER",
          body: { urlInfo: { rateType: "5" } },
        })
        .mockResolvedValueOnce({
          body: {
            urlInfo: {
              url: "http://play.example.com/live?puData=abc",
              rateType: "4",
            },
            content: { contId: "pid1" },
          },
        });

      const result = await getAndroidUrl("user1", "token1", "pid1", 8);

      expect(mockFetchPlaybackUrl).toHaveBeenCalledTimes(2);
      expect(result.url).toContain("&ddCalcu=mocked");
    });

    it("retries twice on double TIPS_NEED_MEMBER", async () => {
      mockFetchPlaybackUrl
        .mockResolvedValueOnce({
          rid: "TIPS_NEED_MEMBER",
          body: { urlInfo: { rateType: "5" } },
        })
        .mockResolvedValueOnce({
          rid: "TIPS_NEED_MEMBER",
          body: { urlInfo: {} },
        })
        .mockResolvedValueOnce({
          body: {
            urlInfo: {
              url: "http://play.example.com/live?puData=abc",
              rateType: "3",
            },
            content: { contId: "pid1" },
          },
        });

      const result = await getAndroidUrl("user1", "token1", "pid1", 8);
      expect(mockFetchPlaybackUrl).toHaveBeenCalledTimes(3);
      expect(result.rateType).toBe(3);
    });

    it("logs error and returns empty url on BLACK_APP_OR_TERMINAL rejection", async () => {
      const rejectedResp = {
        rid: "BLACK_APP_OR_TERMINAL",
        message: "client rejected",
        body: {},
      };
      mockFetchPlaybackUrl.mockResolvedValueOnce(rejectedResp);

      const result = await getAndroidUrl("user1", "token1", "pid1", 4);

      expect(result).toEqual({ url: "", rateType: 0, content: rejectedResp });
      expect(mockLogger.error).toHaveBeenCalledWith(
        expect.stringContaining("BLACK_APP_OR_TERMINAL"),
      );
    });

    it("returns signed 4K URL when rateType=9 succeeds", async () => {
      const okResp = {
        rid: "0",
        body: {
          urlInfo: {
            url: "http://play.example.com/live4k?puData=abc",
            rateType: "9",
          },
          content: { contId: "pid4k" },
        },
      };
      mockFetchPlaybackUrl.mockResolvedValueOnce(okResp);

      const result = await getAndroidUrl("user1", "token1", "pid4k", 9);

      expect(mockFetchPlaybackUrl).toHaveBeenCalledWith(
        "pid4k",
        9,
        expect.objectContaining({ userId: "user1", token: "token1" }),
      );
      expect(result.rateType).toBe(9);
      expect(result.url).toContain("&ddCalcu=mocked");
      expect(result.content).toEqual(okResp);
    });

    it("downgrades cleanly from rateType=9 on TIPS_NEED_MEMBER", async () => {
      mockFetchPlaybackUrl
        .mockResolvedValueOnce({
          rid: "TIPS_NEED_MEMBER",
          body: { urlInfo: { rateType: "9" } },
        })
        .mockResolvedValueOnce({
          rid: "0",
          body: {
            urlInfo: {
              url: "http://play.example.com/live1080?puData=abc",
              rateType: "4",
            },
            content: { contId: "pid4k" },
          },
        });

      const result = await getAndroidUrl("user1", "token1", "pid4k", 9);

      expect(mockFetchPlaybackUrl).toHaveBeenNthCalledWith(
        1,
        "pid4k",
        9,
        expect.any(Object),
      );
      expect(mockFetchPlaybackUrl).toHaveBeenNthCalledWith(
        2,
        "pid4k",
        4,
        expect.any(Object),
      );
      expect(result.rateType).toBe(4);
      expect(result.url).toContain("&ddCalcu=mocked");
    });

    it("falls back to input pid when content.contId is an empty string", async () => {
      mockFetchPlaybackUrl.mockResolvedValueOnce({
        body: {
          urlInfo: {
            url: "http://play.example.com/live?puData=abc",
            rateType: "4",
          },
          content: { contId: "" },
        },
      });

      await getAndroidUrl("user1", "token1", "fallbackPid", 4);

      expect(mockGetDdCalcuUrl).toHaveBeenCalledWith(
        "http://play.example.com/live?puData=abc",
        "fallbackPid",
        "android",
        4,
        "user1",
      );
    });
  });

  describe("getAndroidUrl720p", () => {
    it("returns encrypted URL on success", async () => {
      mockFetchPlaybackUrl720p.mockResolvedValueOnce({
        body: {
          urlInfo: {
            url: "http://play.example.com/live?puData=abc",
            rateType: "3",
          },
          content: { contId: "pid1" },
        },
      });

      const result = await getAndroidUrl720p("pid1");

      expect(result.url).toContain("&ddCalcu=mocked720p");
      expect(result.rateType).toBe(3);
    });

    it("returns empty URL when urlInfo is missing", async () => {
      mockFetchPlaybackUrl720p.mockResolvedValueOnce({
        body: { urlInfo: {} },
      });

      const result = await getAndroidUrl720p("pid1");
      expect(result.url).toBe("");
    });

    it("returns empty result when API returns undefined", async () => {
      mockFetchPlaybackUrl720p.mockResolvedValueOnce(undefined);

      const result = await getAndroidUrl720p("pid1");
      expect(result).toEqual({ url: "", rateType: 0, content: null });
    });

    it("logs error and returns empty url on BLACK_APP_OR_TERMINAL rejection", async () => {
      const rejectedResp = {
        rid: "BLACK_APP_OR_TERMINAL",
        message: "client rejected",
        body: {},
      };
      mockFetchPlaybackUrl720p.mockResolvedValueOnce(rejectedResp);

      const result = await getAndroidUrl720p("pid1");

      expect(result).toEqual({ url: "", rateType: 0, content: rejectedResp });
      expect(mockLogger.error).toHaveBeenCalledWith(
        expect.stringContaining("BLACK_APP_OR_TERMINAL"),
      );
    });

    it("falls back to input pid when content.contId is an empty string", async () => {
      mockFetchPlaybackUrl720p.mockResolvedValueOnce({
        body: {
          urlInfo: {
            url: "http://play.example.com/live?puData=abc",
            rateType: "3",
          },
          content: { contId: "" },
        },
      });

      await getAndroidUrl720p("fallbackPid720");

      expect(mockGetDdCalcuUrl720p).toHaveBeenCalledWith(
        "http://play.example.com/live?puData=abc",
        "fallbackPid720",
      );
    });
  });

  describe("resolveRedirectUrl", () => {
    it("follows 302 redirect and returns Location", async () => {
      vi.spyOn(globalThis, "fetch").mockResolvedValueOnce({
        headers: new Headers({
          Location: "http://final.example.com/stream.m3u8",
        }),
      } as Response);

      const result = await resolveRedirectUrl({
        url: "http://redir.example.com",
        rateType: 3,
        content: null,
      });
      expect(result).toBe("http://final.example.com/stream.m3u8");
    });

    it("skips bofang URLs", async () => {
      vi.spyOn(globalThis, "fetch")
        .mockResolvedValueOnce({
          headers: new Headers({
            Location: "http://bofang.example.com/stream",
          }),
        } as Response)
        .mockResolvedValueOnce({
          headers: new Headers({ Location: "http://good.example.com/stream" }),
        } as Response);

      const result = await resolveRedirectUrl({
        url: "http://redir.example.com",
        rateType: 3,
        content: null,
      });
      expect(result).toBe("http://good.example.com/stream");
    });

    it("returns empty string after max retries", async () => {
      vi.spyOn(console, "log").mockImplementation(() => {});
      vi.spyOn(globalThis, "fetch").mockResolvedValue({
        headers: new Headers({}),
      } as Response);

      const result = await resolveRedirectUrl({
        url: "http://redir.example.com",
        rateType: 3,
        content: null,
      });
      expect(result).toBe("");
    });

    it("handles fetch errors gracefully", async () => {
      vi.spyOn(console, "log").mockImplementation(() => {});
      vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("fail"));

      const result = await resolveRedirectUrl({
        url: "http://redir.example.com",
        rateType: 3,
        content: null,
      });
      expect(result).toBe("");
    });

    it("resolves relative Location to absolute URL", async () => {
      vi.spyOn(globalThis, "fetch").mockResolvedValueOnce({
        url: "https://edge.example.com/master.m3u8",
        headers: new Headers({
          Location: "/5106336519_5332747344_56.mp4_0-4.ts?foo=bar",
        }),
      } as Response);

      const result = await resolveRedirectUrl({
        url: "https://edge.example.com/master.m3u8",
        rateType: 3,
        content: null,
      });
      expect(result).toBe(
        "https://edge.example.com/5106336519_5332747344_56.mp4_0-4.ts?foo=bar",
      );
    });

    it("normalizes relative input URL before redirect probing", async () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce({
        headers: new Headers({}),
      } as Response);

      await resolveRedirectUrl({
        url: "/playurl/v1/hls/master.m3u8?foo=bar",
        rateType: 3,
        content: null,
      });
      expect(fetchSpy).toHaveBeenCalledWith(
        "https://play.miguvideo.com/playurl/v1/hls/master.m3u8?foo=bar",
        expect.objectContaining({
          method: "GET",
          redirect: "manual",
        }),
      );
    });
  });

  describe("printLoginInfo", () => {
    it("prints login success when authenticated", () => {
      printLoginInfo({
        url: "",
        rateType: 0,
        content: {
          body: {
            auth: { logined: true, authResult: "OK" },
          },
        },
      });
      expect(mockLogger.info).toHaveBeenCalled();
    });

    it("prints auth failed message", () => {
      printLoginInfo({
        url: "",
        rateType: 0,
        content: {
          body: {
            auth: {
              logined: true,
              authResult: "FAIL",
              resultDesc: "VIP required",
            },
          },
        },
      });
      expect(mockLogger.error).toHaveBeenCalled();
    });

    it("prints not logged in when auth is missing", () => {
      printLoginInfo({
        url: "",
        rateType: 0,
        content: { body: {} },
      });
      expect(mockLogger.warn).toHaveBeenCalled();
    });

    it("handles null content gracefully", () => {
      printLoginInfo({ url: "", rateType: 0, content: null });
      expect(() => {}).not.toThrow();
    });
  });
});
