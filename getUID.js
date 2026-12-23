const { openChromeSession } = require('./chromeSession');
const fs = require('fs');
const path = require('path');
const os = require('os');
const XLSX = require('xlsx');
require('dotenv').config();
const cron = require('node-cron');

const { loginVantage } = require('./loginVantage');
const { insertCustomerIfNotExists, getAllReplaceAccounts, upsertReplaceAccount } = require('./db');
const { sendMessage } = require('./telegramAPI');

const USER_ID = process.env.TELEGRAM_ID;
const TARGET_URL = 'https://ibportal.vtg-mkt-apac.com/ibaccounts';

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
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

/* ================= CORE ================= */

async function syncVantageCustomers() {
    console.log('🚀 Bắt đầu sync customers Vantage');

    let session;


    try {
        session = await openChromeSession();
        const { page } = session;
        //await sendMessage(USER_ID, '🔄 Bắt đầu đồng bộ tài khoản Vantage');

        /* 1️⃣ LOGIN */
        await loginVantage(page);
        await sleep(3000);

        /* 2️⃣ VÀO TRANG IB ACCOUNTS */
        await page.goto(TARGET_URL, {
            waitUntil: 'networkidle2',
            timeout: 120000
        });

        //Skip guide
        await sleep(3000);
        await skipVantageGuides(page, 3);
        await closeAdPopup(page);
        await closeNoticePopup(page);
        await closeAdPopup(page);

        // Đóng popup bằng ESC
        await sleep(3000);
        try {
            await page.keyboard.press('Escape');
        } catch {}

        // Đóng popup bằng ESC
        await sleep(3000);
        try {
            await page.keyboard.press('Escape');
        } catch {}

        try {
        await page.keyboard.press('Escape');
    } catch {}

    await sleep(3000);


        /* 3️⃣ CLICK DOWNLOAD */
        const downloadDir = path.join(os.homedir(), 'Downloads');
        fs.mkdirSync(downloadDir, { recursive: true });

        const downloadSelector =
            'button[data-testid="download-button"]' +
            ':not(:disabled):not([aria-disabled="true"]):not([aria-busy="true"])';
        
        await page.browserContext().setDownloadBehavior({
            policy: 'allow',
            downloadPath: downloadDir,
        });
        
        await page.waitForSelector(downloadSelector, {
            visible: true,
            timeout: 30_000,
        });
        
        const existingFiles = new Set(
            fs.readdirSync(downloadDir).map(name => name.toLowerCase())
        );
        
        await page.click(downloadSelector);
        console.log('Đã click Downloads, đang chờ file Excel mới...');
        
        const deadline = Date.now() + 60_000;
        let excelPath;
        
        while (Date.now() < deadline) {
            const newFiles = fs.readdirSync(downloadDir, { withFileTypes: true })
                .filter(entry =>
                    entry.isFile() &&
                    /\.xlsx$/i.test(entry.name) &&
                    !existingFiles.has(entry.name.toLowerCase())
                );
        
            if (newFiles.length > 1) {
                throw new Error('Có nhiều file Excel mới trong Downloads, không xác định được file Vantage');
            }
        
            if (newFiles.length === 1) {
                excelPath = path.join(downloadDir, newFiles[0].name);
                break;
            }
        
            await sleep(500);
        }
        
        if (!excelPath) {
            throw new Error(`Đã click Downloads nhưng sau 60 giây chưa có file .xlsx mới trong ${downloadDir}`);
        }
        
        console.log('📄 File tải về:', path.basename(excelPath));
        

        /* 5️⃣ ĐỌC FILE & INSERT DB */
        const wb = XLSX.readFile(excelPath);
        const sheet = wb.Sheets[wb.SheetNames[0]];
        const rows = XLSX.utils.sheet_to_json(sheet, { header: 1 });

        let inserted = 0;
        let skipped = 0;

        for (let i = 1; i < rows.length; i++) {
            const uid = String(rows[i][2] ?? '').trim();
            if (!uid) continue;

            const wasInserted = await insertCustomerIfNotExists(uid, 'Vantage');

            if (wasInserted) {
                inserted++;
                console.log(`✅ INSERT thành công | Vantage | UID: ${uid}`);
            } else {
                skipped++;
            }
        }

        const summary = `Vantage | Thêm mới: ${inserted} | Bỏ qua: ${skipped}`;
        console.log(summary);
        await sendMessage(USER_ID, summary);
        await sendMessage(USER_ID, `✅ Đồng bộ xong ${inserted} tài khoản Vantage`);

    } catch (err) {
        console.error('❌ Lỗi syncVantageCustomers:', err.message);
        await sendMessage(USER_ID, '❌ Lỗi khi đồng bộ tài khoản Vantage');
        throw err;
    } finally {
        await session?.release();
    }
}

async function runCentAccountMapping() {
    console.log('🚀 Bắt đầu scan Cent Account Mapping');

    const DOWNLOAD_DIR = path.join(os.homedir(), 'Downloads');

    // lấy file Excel mới nhất
    const files = fs.readdirSync(DOWNLOAD_DIR)
        .filter(f => f.endsWith('.xlsx') && !f.endsWith('.crdownload'))
        .map(name => ({
            name,
            fullPath: path.join(DOWNLOAD_DIR, name),
            time: fs.statSync(path.join(DOWNLOAD_DIR, name)).mtime.getTime()
        }))
        .sort((a, b) => b.time - a.time);

    if (!files.length) {
        console.log('⚠️ Không có file Excel để scan Cent');
        return 0;
    }

    const excelPath = files[0].fullPath;
    console.log('📄 Dùng file:', files[0].name);

    const wb = XLSX.readFile(excelPath);
    const sheet = wb.Sheets[wb.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1 });

    const totalMapped = await CentAccountMapping(rows);

    await sendMessage(
        USER_ID,
        `✅ Tìm và thay thế được ${totalMapped} tài khoản Standard STP Cent`
    );
    return totalMapped;
}


/* ================= FIND & MAP CENT (USC) ================= */

async function CentAccountMapping(rows) {
    if (rows === undefined) return runCentAccountMapping();
    if (!Array.isArray(rows)) {
        throw new TypeError('CentAccountMapping expects an array of Excel rows');
    }

    const latestUsdByUser = new Map();
    const centAccounts = [];

    for (const row of rows.slice(1)) {
        const userId = String(row[1] ?? '').trim();  // B
        const account = String(row[2] ?? '').trim(); // C
        const currency = String(row[9] ?? '').trim().toUpperCase(); // J
        if (!userId || !account) continue;

        if (currency === 'USC') {
            centAccounts.push({ userId, account });
        }

        if (currency === 'USD') {
            const date = row[0]; // A
            const createdAt = typeof date === 'number'
                ? (date - 25569) * 86400000 // Excel serial date
                : Date.parse(date);
            if (!Number.isFinite(createdAt)) continue;

            const latest = latestUsdByUser.get(userId);
            if (!latest || createdAt > latest.createdAt) {
                latestUsdByUser.set(userId, { account, createdAt });
            }
        }
    }

    if (!centAccounts.length) return 0;
    const existingMappings = await getAllReplaceAccounts();
    let totalMapped = 0;

    for (const { userId, account } of centAccounts) {
        if (existingMappings.has(account)) continue;

        const usd = latestUsdByUser.get(userId);
        if (!usd || usd.account === account) continue;

        await upsertReplaceAccount(account, usd.account);
        existingMappings.set(account, usd.account);
        totalMapped++;
        console.log(`MAP USC -> USD | User ${userId}: ${account} -> ${usd.account}`);
    }

    return totalMapped;
}


cron.schedule(
    '30 9 * * *',
    async () => {
        console.log('⏰ Cron kích hoạt CentAccountMapping (09:15)');
        await runCentAccountMapping();
    },
    { timezone: 'Asia/Ho_Chi_Minh' }
);

/* ================= CRON ================= */

cron.schedule(
    '15 9 * * *',
    async () => {
        console.log('⏰ Cron kích hoạt get UID');
        await syncVantageCustomers();
    },
    { timezone: 'Asia/Ho_Chi_Minh' }
);

/* ================= EXPORT ================= */

module.exports = {
    syncVantageCustomers, CentAccountMapping
};
