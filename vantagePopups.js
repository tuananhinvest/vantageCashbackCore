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

async function closeVantagePopups(page) {
    await closeAdPopup(page);
    await closeNoticePopup(page);
    await closeAdPopup(page);
}

module.exports = { closeAdPopup, closeNoticePopup, closeVantagePopups };
