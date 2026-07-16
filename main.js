///Applications/Google\ Chrome.app/Contents/MacOS/Google\ Chrome \
//--remote-debugging-port=9223 \
//--user-data-dir="$HOME/chrome-debug/vantage-profile"

const puppeteer = require('puppeteer-core'); // Dùng puppeteer-core để kết nối trình duyệt ngoài
const cron = require('node-cron');
require('dotenv').config();

const { loginVantage } = require('./loginVantage');
const { getRebateReport } = require('./getDataVantage');
const { processRebate } = require('./processRebate');
const { sendMessage } = require('./telegramAPI');

const USER_ID = process.env.TELEGRAM_ID;

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

/* ================= CORE FUNCTION ================= */
async function runGetRebate() {
    console.log('🚀 Bắt đầu kết nối vào Google Chrome thật (Cổng 9222)...');

    let browser;
    try {
        const browserURL = 'http://127.0.0.1:9222';
        
        // Kết nối vào Chrome đang mở sẵn qua cổng Debug
        browser = await puppeteer.connect({ 
            browserURL, 
            defaultViewport: null 
        });

        const pages = await browser.pages();
        // Ưu tiên dùng tab đang mở sẵn, nếu không có thì tạo tab mới
        const page = pages.length ? pages[0] : await browser.newPage();

        // Ép các thông số ngôn ngữ giống hệt cấu trúc dự án cũ của bạn
        await page.setExtraHTTPHeaders({
            'Accept-Language': 'vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7',
        });
        try { await page.emulateTimezone('Asia/Ho_Chi_Minh'); } catch {}

        await sendMessage(USER_ID, '🔫 Bắt đầu lấy dữ liệu thưởng sàn Vantage bằng Chrome Thật');

        // Thực hiện các tác vụ
        await loginVantage(page);
        await sleep(3000);

        await getRebateReport(page);
        await processRebate();

        await sendMessage(USER_ID, '✅ Lấy dữ liệu thưởng thành công');
    } catch (err) {
        console.error('❌ Lỗi runGetRebate:', err.message);
        await sendMessage(USER_ID, `❌ Lỗi khi lấy dữ liệu thưởng: ${err.message}. Đảm bảo Chrome đã được mở từ trước với cổng 9222.`);
        throw err;
    } finally {
        await sleep(5000);
        // ⚠️ LƯU Ý QUAN TRỌNG: 
        // Dùng browser.disconnect() thay vì browser.close() để tránh tắt mất ứng dụng Chrome thật của bạn.
        if (browser) {
            await browser.disconnect();
            console.log('🔌 Đã ngắt kết nối cổng Debug. Giữ nguyên Chrome.');
        }
    }
}

/* ================= CRON ================= */
cron.schedule(
    '1 10 * * *',
    async () => {
        console.log('⏰ Cron kích hoạt runGetRebate');
        await runGetRebate();
    },
    { timezone: 'Asia/Ho_Chi_Minh' }
);

/* ================= EXPORT ================= */
module.exports = {
    runGetRebate
};