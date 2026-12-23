const fs = require('fs');
require('dotenv').config();
const { sendMessage } = require('./telegramAPI');

const TARGET_URL = 'https://ibportal.vtg-mkt-apac.com/';
const LOGIN_KEYWORD = '/login';
const USER_ID = process.env.TELEGRAM_ID;

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

async function switchToVietnamese(page) {
    try {
        console.log('🌐 Đang mở menu ngôn ngữ...');

        // 1️⃣ Click icon quả cầu ngôn ngữ
        const opened = await page.evaluate(() => {
            const btn = document.querySelector('div.lang[role="button"]');
            if (btn) {
                btn.scrollIntoView({ block: 'center' });
                btn.click();
                return true;
            }
            return false;
        });

        if (!opened) {
            throw new Error('Không tìm thấy nút chuyển ngôn ngữ');
        }

        await sleep(1000);

        // 2️⃣ Chọn "Tiếng Việt" hoặc "Vietnamese"
        const selected = await page.evaluate(() => {
            const keywords = ['tiếng việt', 'vietnamese'];

            const items = Array.from(document.querySelectorAll('span'));
            const lang = items.find(el => {
                const text = (el.innerText || '').toLowerCase().trim();
                return keywords.includes(text);
            });

            if (lang) {
                lang.scrollIntoView({ block: 'center' });
                lang.click();
                return true;
            }
            return false;
        });

        if (!selected) {
            throw new Error('Không tìm thấy tùy chọn Tiếng Việt');
        }

        console.log('🇻🇳 Đã chuyển sang Tiếng Việt');
        await sleep(2000);
        return true;

    } catch (err) {
        console.error('❌ Lỗi switchToVietnamese:', err.message);
        return false;
    }
}

/* ================= GUIDE ================= */
async function skipVantageGuides(page, maxSteps = 3) {
    console.log('🧭 Kiểm tra và xử lý gợi ý hướng dẫn Vantage...');

    for (let i = 0; i < maxSteps; i++) {
        try {
            const popoverSelector = '#driver-popover-content';
            
            // Hạ timeout xuống 5s tránh bị treo lâu nếu không có popover
            await page.waitForSelector(popoverSelector, {
                timeout: 5000,
                visible: true
            });

            await sleep(1500);

            const clickResult = await page.evaluate((popoverId) => {
                const popover = document.querySelector(popoverId);
                if (!popover) return { success: false, reason: 'Không tìm thấy popover' };

                const buttons = popover.querySelectorAll('.driver-popover-navigation-btns button');
                
                for (let btn of buttons) {
                    const btnText = btn.textContent.trim();
                    if ((btnText === 'Bỏ qua' || btnText.toLowerCase().includes('skip')) && !btn.disabled) {
                        btn.click();
                        return { success: true, text: btnText, className: btn.className };
                    }
                }
                
                return { success: false, reason: 'Không tìm thấy nút "Bỏ qua" khả dụng' };
            }, popoverSelector);

            if (clickResult.success) {
                console.log(`⏭️ Đã click nút "${clickResult.text}" ở lần quét thứ ${i + 1}`);
            } else {
                console.log(`⚠️ ${clickResult.reason}`);
                break;
            }

            await sleep(2000);
            
        } catch (error) {
            console.log('ℹ️ Hoàn thành: Không còn popover hướng dẫn nào xuất hiện nữa.');
            break;
        }
    }
}

async function closeAdPopup(page) {
    const closeSelector = '.bannerContainer [data-testid="closeImg"]';

    try {
        await page.waitForSelector(closeSelector, {
            visible: true,
            timeout: 5000,
        });
    } catch (error) {
        if (error.name === 'TimeoutError') {
            console.log('ℹ️ Không có popup quảng cáo xuất hiện trong 5 giây');
            return;
        }

        throw error;
    }

    await page.click(closeSelector);

    await page.waitForSelector(closeSelector, {
        hidden: true,
        timeout: 5000,
    });

    console.log('✅ Đã đóng popup quảng cáo');
}

async function closeNoticePopup(page) {
    const popupSelector = '.notice-dialog';
    const closeSelector = '.notice-dialog button[aria-label="Close"]';

    try {
        await page.waitForSelector(closeSelector, {
            visible: true,
            timeout: 5000,
        });
    } catch (error) {
        if (error.name === 'TimeoutError') {
            console.log('ℹ️ Không có popup thông báo xuất hiện trong 5 giây');
            return;
        }

        throw error;
    }

    await page.click(closeSelector);

    await page.waitForSelector(popupSelector, {
        hidden: true,
        timeout: 5000,
    });

    console.log('✅ Đã đóng popup thông báo Vantage');
}


async function loginVantage(page) {
    await page.setExtraHTTPHeaders({
        'Accept-Language': 'vi-VN,vi;q=0.9'
    });
    for (let attempt = 1; attempt <= 3; attempt++) {
        try {
            await page.goto(TARGET_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
            break;
        } catch (error) {
            if (!error.message.includes('net::ERR_NAME_NOT_RESOLVED')) throw error;
            if (attempt === 3) {
                throw new Error(`Chrome không phân giải được ${new URL(TARGET_URL).hostname} sau 3 lần thử. Hãy mở địa chỉ portal trong cùng cửa sổ Chrome và thử lại.`, { cause: error });
            }
            console.warn(`Lỗi DNS khi mở Vantage, thử lại (${attempt}/3).`);
            await sleep(2000 * attempt);
        }
    }

    const loginSelector = 'div[data-testid="userName_login"] input';
    const dashboardSelector = '[data-testid="applyRebate"]';
    console.log('Đang chờ trang Vantage. Nếu Chrome yêu cầu xác minh, hãy hoàn tất trong tab Vantage.');

    const ready = await page.waitForFunction(
        (login, dashboard) => {
            if (document.querySelector(dashboard)) return 'dashboard';
            if (document.querySelector(login)) return 'login';
            return false;
        },
        { timeout: 120000 },
        loginSelector,
        dashboardSelector
    );
    const state = await ready.jsonValue();
    await ready.dispose();

    if (state === 'login') {
        const email = process.env.VANTAGE_EMAIL;
        const password = process.env.VANTAGE_PASSWORD;
        if (email && password && page.url().includes(LOGIN_KEYWORD)) {
            const userInput = await page.waitForSelector(loginSelector, { visible: true });
            await userInput.click({ clickCount: 3 });
            await userInput.type(email, { delay: 50 });

            const passInput = await page.waitForSelector('div[data-testid="password_login"] input', { visible: true });
            await passInput.click({ clickCount: 3 });
            await passInput.type(password, { delay: 50 });
            await page.click('button[data-testid="login"]');
        }
        await page.waitForSelector(dashboardSelector, { timeout: 120000 });
    }

    await sleep(4000);

    // 3️⃣ Skip guide
    await skipVantageGuides(page, 3);

    // 4️⃣ Đóng popup bằng ESC
    try {
        await page.keyboard.press('Escape');
    } catch {}

    await sleep(3000);

    // 4️⃣ Đóng popup bằng ESC
    try {
        await page.keyboard.press('Escape');
    } catch {}

    await sleep(2000);

    // 5️⃣ Click vào vùng trống để đóng popup còn sót
    await page.evaluate(() => {
        const points = [
            [12, 12],
            [window.innerWidth - 13, 12],
            [12, window.innerHeight - 13],
            [window.innerWidth - 13, window.innerHeight - 13],
        ];
    
        for (const [x, y] of points) {
            const target = document.elementFromPoint(x, y);
    
            // Chỉ click khi điểm đó thực sự nằm trên nền trang.
            if (target === document.body || target === document.documentElement) {
                return { x, y };
            }
        }
    
        return null;
    }).then(async (point) => {
        if (point) await page.mouse.click(point.x, point.y);
        if (point) await page.mouse.click(point.x, point.y);
        if (point) await page.mouse.click(point.x, point.y);
    });

    await closeNoticePopup(page);

    await closeAdPopup(page);
    
    await switchToVietnamese(page);

    // 5️⃣ Click "Yêu cầu chiết khấu"
    try {
        const applyBtn = await page.waitForSelector(
            '[data-testid="applyRebate"]',
            { visible: true, timeout: 10000 }
        );

        await applyBtn.evaluate(el => el.scrollIntoView({ block: 'center' }));
        await sleep(1000);

        await applyBtn.click();
        console.log('✅ Đã click "Yêu cầu chiết khấu"');
    } catch (err) {
        console.error('❌ Không click được "Yêu cầu chiết khấu":', err.message);
    }

    await sleep(3000);
    return true;
}

module.exports = { loginVantage };