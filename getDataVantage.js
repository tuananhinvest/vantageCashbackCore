const { closeVantagePopups } = require('./vantagePopups');
const path = require('path');
const fs = require('fs');
const os = require('os');
require('dotenv').config();
const { sendMessage, deleteMessage } = require('./telegramAPI');

const USER_ID = process.env.TELEGRAM_ID;

const TARGET_URL = 'https://ibportal.vtg-mkt-apac.com/rebatereport';

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

// Hàm đợi trang load xong (chờ Spinner biến mất)
async function waitForVantageLoaded(page, maxWaitMs = 180000) {
    console.log('⏳ Đang đợi trang Vantage load xong...');

    const start = Date.now();

    while (true) {
        const loadingVisible = await page.evaluate(() => {
            const spinner = document.querySelector('.el-loading-spinner');
            return spinner && spinner.offsetParent !== null;
        });

        if (!loadingVisible) {
            console.log('✅ Spinner biến mất → trang sẵn sàng');
            return;
        }

        if (Date.now() - start > maxWaitMs) {
            throw new Error('⏰ Timeout chờ spinner (> 3 phút)');
        }

        await sleep(1000);
    }
}

async function gotoVantageWithRetry(
    page,
    url,
    maxRetry = 3,
    waitPerTryMs = 180000
) {
    for (let attempt = 1; attempt <= maxRetry; attempt++) {
        try {
            console.log(`🌐 Load trang Vantage (lần ${attempt}/${maxRetry})`);

            await page.goto(url, {
                waitUntil: 'domcontentloaded',
                timeout: 120000
            });

            await skipVantageGuides(page, 3);
            await waitForVantageLoaded(page, waitPerTryMs);

            console.log('🎯 Trang load thành công');
            return;
        } catch (err) {
            console.warn(`⚠️ Load thất bại lần ${attempt}: ${err.message}`);

            if (attempt === maxRetry) {
                throw new Error(
                    '❌ Trang Vantage load thất bại sau 3 lần thử'
                );
            }

            console.log('🔄 Reload lại trang sau 5 giây...');
            await sleep(5000);
        }
    }
}

function getLatestValidFile(dir, startedAt) {
    const files = fs.readdirSync(dir)
        .map(name => {
            const fullPath = path.join(dir, name);
            const stat = fs.statSync(fullPath);
            return {
                name,
                fullPath,
                isFile: stat.isFile(),
                time: stat.mtime.getTime()
            };
        })
        .filter(f =>
            f.isFile && f.time >= startedAt &&
            !f.name.endsWith('.crdownload') &&
            (f.name.endsWith('.xlsx') || f.name.endsWith('.csv'))
        )
        .sort((a, b) => b.time - a.time);

    return files.length ? files[0] : null;
}

/* ================= GUIDE ================= */

async function skipVantageGuides(page, maxSteps = 3) {
    console.log('🧭 Kiểm tra và xử lý gợi ý hướng dẫn Vantage...');

    for (let i = 0; i < maxSteps; i++) {
        try {
            const popoverSelector = '#driver-popover-content';
            await page.waitForSelector(popoverSelector, {
                timeout: 3000,
                visible: true
            });

            await sleep(300);

            const clickResult = await page.evaluate((popoverId) => {
                const popover = document.querySelector(popoverId);
                if (!popover) return { success: false, reason: 'Không tìm thấy popover' };

                const buttons = popover.querySelectorAll('.driver-popover-navigation-btns button');
                
                for (let btn of buttons) {
                    const btnText = btn.textContent.trim();
                    
                    if (btnText === 'Bỏ qua' && !btn.disabled) {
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

            await sleep(1200);
            
        } catch (error) {
            console.log('ℹ️ Hoàn thành: Không còn popover hướng dẫn nào xuất hiện nữa.');
            break;
        }
    }
}

/* ================= CORE INTERNAL LOGIC ================= */

async function executeGetRebateReport(page) {
    await gotoVantageWithRetry(page, TARGET_URL, 3, 180000);

    await skipVantageGuides(page, 3);
    await closeVantagePopups(page);

    try {
        await page.keyboard.press('Escape');
        console.log('⌨️ Đã gửi ESC để đóng popup');
    } catch {}

    await sleep(2000);

    /* ===== 1. CHỌN THỜI GIAN ===== */
    console.log('📅 Đang chọn thời gian: Hôm Qua...');

const shortcutSelector = 'div[data-testid="shortcut"]';
const optionSelector =
    '.zeus-ht-ui-select__portal-content .zeus-ht-ui-select__option';
const optionLabel = 'Hôm Qua';

await page.waitForSelector(shortcutSelector, {
    timeout: 60_000,
    visible: true,
});
await page.click(shortcutSelector);

const optionHandle = await page.waitForFunction(
    (selector, label) => {
        return Array.from(document.querySelectorAll(selector)).find((option) => {
            const text = option
                .querySelector('.zeus-ht-ui-menu-item__label')
                ?.textContent.trim();

            return text === label &&
                option.getClientRects().length > 0 &&
                getComputedStyle(option).visibility === 'visible';
        });
    },
    { timeout: 30_000 },
    optionSelector,
    optionLabel,
);

try {
    await optionHandle.asElement().click();
} finally {
    await optionHandle.dispose();
}

await sleep(3000);

    /* ===== 2. CLICK CẬP NHẬT ===== */
    const updateBtn = await page.waitForSelector(
        'button[data-testid="loading-button"]',
        { timeout: 15000, visible: true }
    );

    const box = await updateBtn.boundingBox();
    if (!box) throw new Error('Không lấy được bounding box nút CẬP NHẬT');

    await page.mouse.click(
        box.x + box.width / 2,
        box.y + box.height / 2
    );

    console.log('🔄 Đã click nút CẬP NHẬT');
    await waitForVantageLoaded(page, 60000);

    /* ===== 3. CHUYỂN TAB TÀI KHOẢN ===== */
    /* ===== 3. CHUYỂN TAB TÀI KHOẢN ===== */
const accountTabSelector =
    '[data-testid="rebate-report-group-type-switcher"] button[role="radio"]';
const accountLabels = ['Tài Khoản', 'Account'];

const accountTab = await page.waitForFunction(
    (selector, labels) =>
        Array.from(document.querySelectorAll(selector)).find((button) => {
            const label = button
                .querySelector('.zeus-ht-ui-segmented__label')
                ?.textContent.trim();

            return labels.includes(label) &&
                !button.disabled &&
                button.getClientRects().length > 0 &&
                getComputedStyle(button).visibility === 'visible';
        }),
    { timeout: 60_000 },
    accountTabSelector,
    accountLabels,
);

try {
    await accountTab.asElement().click();
} finally {
    await accountTab.dispose();
}

await page.waitForFunction(
    (selector, labels) =>
        Array.from(document.querySelectorAll(selector)).some((button) => {
            const label = button
                .querySelector('.zeus-ht-ui-segmented__label')
                ?.textContent.trim();

            return labels.includes(label) &&
                button.getAttribute('aria-checked') === 'true';
        }),
    { timeout: 30_000 },
    accountTabSelector,
    accountLabels,
);

console.log('📂 Đã chuyển sang tab Tài Khoản');
await waitForVantageLoaded(page, 60_000);

    /* ===== 4. TẢI FILE ===== */
    const DOWNLOAD_DIR = path.join(os.homedir(), 'Downloads');
    const TARGET_DIR = path.join(__dirname, 'vantage_data');

    if (!fs.existsSync(TARGET_DIR)) {
        fs.mkdirSync(TARGET_DIR, { recursive: true });
    }

    fs.mkdirSync(DOWNLOAD_DIR, { recursive: true });
    await page.browserContext().setDownloadBehavior({
        policy: 'allow',
        downloadPath: DOWNLOAD_DIR
    });

    console.log('⬇️ Bắt đầu tải file rebate...');

    const downloadSelector =
    '.download_container button[data-testid="download-button"]' +
    ':not(:disabled):not([aria-disabled="true"]):not([aria-busy="true"])';

const downloadButton = await page.waitForSelector(downloadSelector, {
    visible: true,
    timeout: 30_000,
});

const downloadStartedAt = Date.now();
try {
    await downloadButton.click();
    console.log('⬇️ Đã click nút tải file');
} finally {
    await downloadButton.dispose();
}

    console.log('⏳ Đợi 15 giây để Chrome tải file...');
    await sleep(15000);

    /* 👉 CHỜ FILE XUẤT HIỆN */
    let downloadedFile = null;
    let retry = 0;

    while (!downloadedFile && retry < 20) {
        downloadedFile = getLatestValidFile(DOWNLOAD_DIR, downloadStartedAt);
        await sleep(1000);
        retry++;
    }

    if (!downloadedFile) {
        throw new Error('❌ Không tìm thấy file rebate trong Downloads');
    }

    const targetPath = path.join(TARGET_DIR, downloadedFile.name);
    fs.copyFileSync(downloadedFile.fullPath, targetPath);

    await sleep(15000);

    console.log('✅ Đã copy file về:', targetPath);
    await sendMessage(USER_ID, 'Lấy dữ liệu thành công', {
        parse_mode: 'Markdown',
    });
    console.log('🎯 Hoàn tất bước lấy Rebate Report');
}

/* ================= MAIN FUNCTION WITH RETRY ================= */

async function getRebateReport(page, maxAttempts = 3) {
    console.log('📊 Bắt đầu quy trình lấy Rebate Report');

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
            console.log(`\n-----------------------------------------`);
            console.log(`🔄 Thử thực thi getRebateReport (Lần ${attempt}/${maxAttempts})`);
            console.log(`-----------------------------------------`);

            // Chạy toàn bộ logic chính
            await executeGetRebateReport(page);

            // Nếu chạy tới đây thành công thì thoát hàm
            return;

        } catch (err) {
            console.error(`❌ Lỗi ở lần thử ${attempt}: ${err.message}`);

            if (attempt === maxAttempts) {
                console.error(`💥 Đã thử lại tối đa ${maxAttempts} lần nhưng vẫn thất bại!`);
                throw err; // Quăng lỗi lên cho hàm gọi ngoài xử lý
            }

            console.log(`⚠️ Đang tải lại (reload) trang để thử lại sau 5 giây...`);
            await sleep(5000);

            try {
                // Tải lại trang hiện tại hoặc nhảy lại vào URL
                await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
            } catch (reloadErr) {
                console.warn(`⚠️ Reload thất bại, sẽ dùng goto lại trang ở lần thử tiếp theo: ${reloadErr.message}`);
            }
        }
    }
}

module.exports = {
    getRebateReport
};