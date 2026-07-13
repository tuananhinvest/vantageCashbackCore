// transferController.js
const puppeteer = require('puppeteer-core'); // Chuyển sang puppeteer-core để dùng Chrome thật
const path = require('path');
const fs = require('fs');
const { getBotInstance } = require('./telegramBotInstance');
const bot = getBotInstance();
const { loginVantage } = require('./loginVantage');
const { transferRebate, inputVerificationCode } = require('./transferRebate');
const { sendMessage } = require('./telegramAPI');

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function waitForOTP(chatId, timeoutMs = 120000) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            bot.removeListener('message', onMessage);
            reject(new Error('⏰ Hết thời gian chờ mã code'));
        }, timeoutMs);

        function onMessage(msg) {
            if (msg.chat.id !== chatId) return;

            const code = msg.text?.trim();
            if (!code) return;

            clearTimeout(timer);
            bot.removeListener('message', onMessage);
            resolve(code);
        }

        bot.on('message', onMessage);
    });
}

// Hàm kết nối tới Chrome thật
async function connectToRealChrome() {
    try {
        console.log('🔌 Đang kết nối tới Chrome thật qua cổng 9222...');
        const browser = await puppeteer.connect({
            browserURL: 'http://127.0.0.1:9223',
            defaultViewport: null
        });
        return browser;
    } catch (error) {
        throw new Error('❌ Không thể kết nối tới Chrome thật! Hãy chắc chắn bạn đã mở Chrome bằng lệnh cmd/terminal với `--remote-debugging-port=9222`.');
    }
}

async function startRebateTransferSingle(chatId, csvPath) {
    // Kết nối tới Chrome thật thay vì launch trình duyệt mới
    const browser = await connectToRealChrome();
    const page = await browser.newPage();

    try {
        // ===== LOGIN =====
        await loginVantage(page);

        // ===== UPLOAD FILE =====
        await transferRebate(page, csvPath);

        await sleep(3000);

        try { await page.keyboard.press('Escape'); } catch {}
        await sleep(2000);

        // ===== YÊU CẦU OTP =====
        await sendMessage(
            chatId,
            '📧 *Nhập mã OTP từ email*',
            { parse_mode: 'Markdown' }
        );

        const verificationCode = await waitForOTP(chatId);

        console.log('🔐 OTP:', verificationCode);

        // ===== INPUT OTP =====
        await inputVerificationCode(page, verificationCode);

        await sleep(5000);

        await sleep(2 * 60 * 1000);
        await sendMessage(chatId, '✅ Chuyển tiền thành công', { parse_mode: 'Markdown' });

    } catch (err) {
        throw err;
    } finally {
        // TRÌNH DUYỆT THẬT: Chỉ đóng tab (`page.close`), KHÔNG đóng browser để tránh tắt mất Chrome của bạn
        if (page && !page.isClosed()) {
            await page.close();
            console.log('🔒 Đã đóng tab thao tác tự động.');
        }
        browser.disconnect(); // Ngắt kết nối puppeteer khỏi Chrome
    }
}

async function startRebateTransfer(chatId) {
    const today = new Date().toISOString().slice(0, 10);
    const csvPath = path.join(__dirname, `${today}.csv`);

    // ===== 0. CHECK FILE CSV =====
    if (!fs.existsSync(csvPath)) {
        throw new Error(`Không tìm thấy file CSV hôm nay: ${today}.csv`);
    }

    // Kết nối tới Chrome thật thay vì launch trình duyệt mới
    const browser = await connectToRealChrome();
    const page = await browser.newPage();

    try {
        // ===== 1. LOGIN =====
        await loginVantage(page);

        // ===== 2. UPLOAD CSV + CLICK GỬI MÃ =====
        await transferRebate(page, csvPath);

        await sleep(3000);

        // 4️⃣ Đóng popup bằng ESC
        try {
            await page.keyboard.press('Escape');
        } catch {}
    
        await sleep(3000);

        // ===== 3. YÊU CẦU USER NHẬP CODE =====
        await sendMessage(chatId, '📧 *Vui lòng nhập mã code từ email*', { parse_mode: 'Markdown' });

        // ===== 4. CHỜ USER GỬI CODE =====
        const verificationCode = await waitForOTP(chatId);
        console.log('🔐 Nhận được mã code:', verificationCode);

        // ===== 5. ĐIỀN CODE VÀO WEB =====
        await inputVerificationCode(page, verificationCode);

        // Bước submit cuối 
        await sleep(2 * 60 * 1000);
        await sendMessage(chatId, '✅ Chuyển tiền thành công', { parse_mode: 'Markdown' });

    } catch (err) {
        console.error('❌ Lỗi chuyển tiền:', err.message);
        await sendMessage(chatId, `❌ *Lỗi chuyển tiền*\n${err.message}`, { parse_mode: 'Markdown' });  
        throw err;
    } finally {
        // TRÌNH DUYỆT THẬT: Chỉ đóng tab (`page.close`), KHÔNG đóng browser để tránh tắt mất Chrome của bạn
        if (page && !page.isClosed()) {
            await page.close();
            console.log('🔒 Đã đóng tab thao tác tự động.');
        }
        browser.disconnect(); // Ngắt kết nối puppeteer khỏi Chrome
    }
}

module.exports = {
    startRebateTransfer, startRebateTransferSingle
};