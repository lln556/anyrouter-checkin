import { chromium, type Browser, type BrowserContext } from "playwright";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "Chrome/132.0.0.0 Safari/537.36";

const globalForBrowser = globalThis as unknown as {
  anyrouterBrowser?: Browser;
  anyrouterBrowserPromise?: Promise<Browser>;
};

async function launchBrowser() {
  const { createAdminSettingsRepository, resolveProxyUrl } = await import("./admin-settings");
  const { getManagedProxyUrl } = await import("./mihomo");
  const proxyUrl = getManagedProxyUrl() ??
    resolveProxyUrl(await createAdminSettingsRepository().getProxyUrl(), process.env.PROXY_URL);
  const args = ["--no-sandbox", "--disable-setuid-sandbox"];
  if (proxyUrl) {
    args.push(`--proxy-server=${proxyUrl}`);
  }

  return chromium.launch({
    headless: true,
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
    args,
  });
}

export async function getBrowser() {
  if (globalForBrowser.anyrouterBrowser?.isConnected()) {
    return globalForBrowser.anyrouterBrowser;
  }

  if (!globalForBrowser.anyrouterBrowserPromise) {
    globalForBrowser.anyrouterBrowserPromise = launchBrowser()
      .then((browser) => {
        globalForBrowser.anyrouterBrowser = browser;
        browser.once("disconnected", () => {
          globalForBrowser.anyrouterBrowser = undefined;
          globalForBrowser.anyrouterBrowserPromise = undefined;
        });
        return browser;
      })
      .catch((error) => {
        globalForBrowser.anyrouterBrowserPromise = undefined;
        throw error;
      });
  }

  return globalForBrowser.anyrouterBrowserPromise;
}

export async function createBrowserContext(): Promise<BrowserContext> {
  const browser = await getBrowser();
  return browser.newContext({ userAgent: USER_AGENT });
}

export async function closeBrowser() {
  const browser = globalForBrowser.anyrouterBrowser;
  globalForBrowser.anyrouterBrowser = undefined;
  globalForBrowser.anyrouterBrowserPromise = undefined;
  if (browser?.isConnected()) await browser.close();
}
