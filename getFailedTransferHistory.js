// checkFailedTransferHistory.js
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
require('dotenv').config();
const cron = require('node-cron');

const { loginVantage } = require('./loginVantage');

const TARGET_URL = 'https://ibportal.vtg-mkt-apac.com/rebatePaymentHistory';

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function getTodayVN() {
    const d = new Date();
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const yyyy = d.getFullYear();
    return `${dd}/${mm}/${yyyy}`;
}

async function checkFailedTransferHistory() {
    let browser;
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

    const today = getTodayVN();

    const rejectedRows = [];
    const pendingRows = [];
    const processingRows = [];
    const pending2Rows = [];

    // 🔑 SET DÙNG ĐỂ CHỐNG TRÙNG
    const uniqueKeys = new Set();

    let csvPath = null;

    try {
        /* ================= LOGIN ================= */
        await loginVantage(page);

        /* ================= OPEN PAGE ================= */
        await page.goto(TARGET_URL, {
            waitUntil: 'networkidle2',
            timeout: 120000
        });

        try { await page.keyboard.press('Escape'); } catch {}
        await sleep(3000);

        /* ================= CLICK TAB ================= */
        await page.waitForSelector('#tab-transferHistory', { timeout: 60000 });

        await page.evaluate(() => {
            const tab = document.querySelector('#tab-transferHistory');
            tab.scrollIntoView({ block: 'center' });
            tab.click();
        });

        await sleep(3000);

        /* ================= READ TABLE ================= */
        let stopAll = false;

        while (!stopAll) {
            await page.waitForSelector('tr.el-table__row', { timeout: 20000 });

            const visibleRows = await page.$$eval('tr.el-table__row', rows =>
                rows.map(row => {
                    const cells = row.querySelectorAll('td .cell');
                    return {
                        date: (cells[0]?.innerText || '').trim(),
                        targetAccount: (cells[2]?.innerText || '')
                            .replace(/\(.*?\)/g, '')
                            .trim(),
                        amount: (cells[3]?.innerText || '')
                            .replace(/[$\s]/g, '')
                            .trim(),
                        status: (cells[4]?.innerText || '').trim()
                    };
                })
            );

            for (const row of visibleRows) {
                if (!row.date || !row.status) continue;

                // ❌ qua ngày khác thì dừng
                if (row.date !== today) {
                    stopAll = true;
                    break;
                }

                // 🔑 TẠO KEY CHỐNG TRÙNG
                const key = `${row.date}|${row.targetAccount}|${row.amount}|${row.status}`;
                if (uniqueKeys.has(key)) continue;
                uniqueKeys.add(key);

                if (row.status.includes('Từ Chối')) {
                    rejectedRows.push(row);
                }

                if (row.status.includes('Chưa thanh toán')) {
                    pendingRows.push(row);
                }

                if (row.status.includes('Đang Xử Lý')) {
                    processingRows.push(row);
                }

                if (row.status.includes('Bị từ chối')) {
                    pending2Rows.push(row);
                }
            }

            if (stopAll) break;

            const hasNext = await page.$('button.btn-next:not([disabled])');
            if (!hasNext) break;

            await page.evaluate(() => {
                document
                    .querySelector('button.btn-next:not([disabled])')
                    ?.click();
            });

            await sleep(2500);
        }

        /* ================= CSV ================= */
        if (rejectedRows.length > 0) {
            csvPath = path.join(
                __dirname,
                `rejected_${today.replace(/\//g, '-')}.csv`
            );

            const csv = rejectedRows
                .map(r => `${r.targetAccount},${r.amount}`)
                .join('\n');

            fs.writeFileSync(csvPath, csv, 'utf8');
        }

        return {
            today,
            rejectedRows,
            pendingRows,
            processingRows,
            pending2Rows,
            csvPath
        };

    } catch (err) {
        console.error('❌ checkFailedTransferHistory error:', err);
        throw err;
    } finally {
        await browser.close();
    }
}

/* ================= CRON ================= */

cron.schedule(
    '00 13 * * *',
    async () => {
        console.log('⏰ Cron kích hoạt check');
        await checkFailedTransferHistory();
    },
    { timezone: 'Asia/Ho_Chi_Minh' }
);

module.exports = { checkFailedTransferHistory };
