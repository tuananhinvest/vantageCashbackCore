const puppeteer = require('puppeteer');

async function openChromeSession() {
    const browserURL = process.env.CHROME_BROWSER_URL || 'http://127.0.0.1:9222';
    let browser;
    try {
        browser = await puppeteer.connect({ browserURL, defaultViewport: null });
    } catch (error) {
        throw new Error(`Không kết nối được Chrome tại ${browserURL}. Hãy mở Chrome profile với cổng debug trước khi chạy bot.`, { cause: error });
    }

    try {
        const page = await browser.newPage();
        return {
            page,
            async release() {
                try {
                    if (!page.isClosed()) await page.close();
                } catch (error) {
                    console.warn('Không đóng được tab Vantage:', error.message);
                } finally {
                    await browser.disconnect();
                }
            }
        };
    } catch (error) {
        await browser.disconnect();
        throw error;
    }
}

module.exports = { openChromeSession };
