const { openChromeSession } = require('./chromeSession');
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
    console.log('🚀 Bắt đầu chạy lấy thưởng (Chrome profile)');

    let session;

    try {
        session = await openChromeSession();
        const { page } = session;
        await sendMessage(USER_ID, '🔫 Bắt đầu lấy dữ liệu thưởng sàn Vantage');

        await loginVantage(page);
        await sleep(3000);

        await getRebateReport(page);
        await processRebate();

        await sendMessage(USER_ID, '✅ Lấy dữ liệu thưởng thành công');
    } catch (err) {
        console.error('❌ Lỗi runGetRebate:', err.message);
        await sendMessage(USER_ID, `❌ Lỗi khi lấy dữ liệu thưởng`);
        throw err;
    } finally {
        await session?.release();
    }
}
/* ================= CRON ================= */

cron.schedule(
    '59 9 * * *',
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
