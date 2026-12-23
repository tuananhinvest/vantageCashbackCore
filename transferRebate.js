const { closeVantagePopups } = require('./vantagePopups');
const TARGET_URL = 'https://ibportal.vtg-mkt-apac.com/rebateTransfer';
const fs = require('fs');
const path = require('path');

require('dotenv').config();
const { sendMessage } = require('./telegramAPI');
const USER_ID = process.env.TELEGRAM_ID;
const OTP_INPUT_SELECTOR = 'input:is(#ibVerificationCode, [data-testid="ib-otp-code"]):not(:disabled):not([readonly])';
const OTP_SEND_SELECTOR = 'button[data-testid="ib-otp-send-btn"]:not(:disabled):not([aria-disabled="true"]):not([aria-busy="true"])';

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

async function waitForTransferLoading(page, nextAction) {
    const deadline = Date.now() + 60000;
    const loadingIsHidden = () => !Array.from(document.querySelectorAll('.el-loading-spinner')).some(spinner =>
        spinner.getClientRects().length > 0 &&
        getComputedStyle(spinner).visibility === 'visible'
    );

    try {
        let remaining = deadline - Date.now();
        while (remaining > 0) {
            const ready = await page.waitForFunction(loadingIsHidden, { timeout: remaining });
            await ready.dispose();
            await sleep(3000);
            if (await page.evaluate(loadingIsHidden)) return;
            remaining = deadline - Date.now();
        }
    } catch (error) {
        if (error.name !== 'TimeoutError') throw error;
    }
    throw new Error(`Trang chuyển rebate vẫn đang tải sau 60 giây. Bot dừng trước khi ${nextAction}.`);
}

async function waitForOtpInput(page) {
    try {
        return await page.waitForSelector(OTP_INPUT_SELECTOR, { visible: true, timeout: 30000 });
    } catch (error) {
        if (error.name !== 'TimeoutError') throw error;
        throw new Error('Không tìm thấy ô nhập OTP khả dụng trên trang chuyển rebate sau 30 giây.', { cause: error });
    }
}

async function inputVerificationCode(page, code) {
    console.log('⌨️ Đang nhập mã code xác minh');

    const input = await waitForOtpInput(page);
    try {
        await input.click({ clickCount: 3 });
        await input.type(code, { delay: 80 });
    } finally {
        await input.dispose();
    }

    console.log('✅ Đã nhập mã code');
    await sendMessage(
        USER_ID,
        '✅ Đã nhập mã code thành công, đang thực hiện chuyển tiền',
        { parse_mode: 'Markdown' }
    );

    // ===== CLICK "TÔI ĐỒNG Ý" =====
    console.log('☑️ Đang tick "Tôi đồng ý"...');
    const agreeResult = await page.evaluate(() => {
        const checkbox = document.querySelector('.ht-protocol__checkbox');
        if (!checkbox) return 'NOT_FOUND';
    
        checkbox.scrollIntoView({ block: 'center' });
    
        // Click trực tiếp vào section checkbox
        checkbox.click();
        return 'CLICKED';
    });
    
    if (agreeResult === 'NOT_FOUND') {
        console.log('⚠️ Không tìm thấy checkbox "Tôi đồng ý", tiếp tục thử gửi...');
    } else {
        console.log('✅ Đã tick "Tôi đồng ý"');
    }

    // đợi Vue cập nhật nút submit
    await sleep(1500);
        
    /* ================= CLICK NÚT GỬI ================= */
    console.log('📨 Chuẩn bị click nút GỬI...');
    const submitBtnSelector = '[data-testid="ibBatchSubmit"]';
    
    const submitWrapper = await page.waitForSelector(
        submitBtnSelector,
        { timeout: 15000 }
    );
    await sleep(500);
    
    const box = await submitWrapper.boundingBox();
    
    if (!box) {
        throw new Error('❌ Không lấy được bounding box nút GỬI');
    }
    
    await page.mouse.move(
        box.x + box.width / 2,
        box.y + box.height / 2
    );
    
    await page.mouse.down();
    await page.mouse.up();
    console.log('🚀 ĐÃ CLICK NÚT GỬI (native mouse)');
    
    // đợi popup xác nhận render
    await sleep(2000);
    
    console.log('⚠️ Đang xác nhận popup cuối...');
    const confirmResult = await page.evaluate(() => {
        const buttons = Array.from(
            document.querySelectorAll('button.el-button.ht-dialog__primary-button')
        );
    
        const confirmBtn = buttons.find(btn =>
            btn.innerText.includes('XÁC NHẬN')
        );
    
        if (!confirmBtn) return 'NOT_FOUND';
    
        confirmBtn.scrollIntoView({ block: 'center' });
    
        ['pointerdown', 'mousedown', 'mouseup', 'click'].forEach(type => {
            confirmBtn.dispatchEvent(
                new MouseEvent(type, {
                    bubbles: true,
                    cancelable: true,
                    view: window
                })
            );
        });
    
        return 'CLICKED';
    });
    
    console.log('🎉 Đã xác nhận chuyển tiền');
}

async function transferRebate(page, csvPath) {
    console.log('💸 Vào trang chuyển hoàn tiền');

    await page.goto(TARGET_URL, {
        waitUntil: 'networkidle2',
        timeout: 120000
    });
    await closeVantagePopups(page);

    try {
        await page.keyboard.press('Escape');
        console.log('⌨️ Đã gửi ESC để đóng popup');
    } catch {}

    await sleep(2000);

    console.log('Đang chọn tab Chuyển Rebate cho người khác');
    await page.locator('[data-testid="ibTransferTabToOthers"]').setTimeout(15000).click();
    console.log('Đã chuyển tab. Chờ 8 giây trước khi tải CSV.');
    await sleep(8000);

    // ===== 2. UPLOAD FILE CSV =====
    if ((await fs.promises.stat(csvPath)).size === 0) {
        throw new Error('File CSV hoàn tiền đang trống.');
    }

    const fileInput = await page.waitForSelector('input[type="file"][accept=".csv"]:not(:disabled)', {
        timeout: 15000
    });
    const confirmSelector = '[data-testid="ibBatchResultConfirm"]';
    const uploadErrorSelector = '.el-message--error, .el-notification.error, .el-notification:has(.el-notification__icon.el-icon-error)';

    try {
        await waitForTransferLoading(page, 'tải CSV');
        await fileInput.uploadFile(csvPath);
    } finally {
        await fileInput.dispose();
    }
    console.log('Đã chọn CSV. Đang chờ Vantage xử lý:', path.basename(csvPath));

    let result;
    try {
        result = await page.waitForFunction(
            (confirmSelector, errorSelector) => {
                const isVisible = element =>
                    element.getClientRects().length > 0 &&
                    getComputedStyle(element).visibility === 'visible';
                const pageText = document.body.innerText.normalize('NFC').replace(/\s+/g, ' ').toLowerCase();
                const failureText = ['Tải lên hàng loạt thất bại', 'Batch upload failed', 'Bulk upload failed']
                    .find(text => pageText.includes(text.toLowerCase()));
                if (failureText) return failureText;

                const uploadError = Array.from(document.querySelectorAll(errorSelector)).find(isVisible);
                if (uploadError) return uploadError.textContent.trim() || 'Vantage báo lỗi khi xử lý CSV.';

                const confirm = Array.from(document.querySelectorAll(confirmSelector)).find(element => {
                    const success = element.closest('.zeus-ht-ui-modal-body')
                        ?.querySelector('.ib-batch-result-modal__success');
                    return success && isVisible(success) && isVisible(element) &&
                        !element.matches(':disabled, [aria-disabled="true"], [aria-busy="true"]');
                });
                return confirm || false;
            },
            { timeout: 60000 },
            confirmSelector,
            uploadErrorSelector
        );
    } catch (error) {
        if (error.name !== 'TimeoutError') throw error;
        throw new Error('Vantage chưa hiện xác nhận tải CSV thành công sau 60 giây. Hãy kiểm tra thông báo trên trang hoàn tiền và định dạng file CSV.', { cause: error });
    }

    try {
        const confirmButton = result.asElement();
        if (!confirmButton) {
            console.error('Vantage báo lỗi khi xử lý CSV:', await result.jsonValue());
            throw new Error('Vantage báo lỗi khi xử lý CSV. Xem thông báo chi tiết trong cửa sổ chạy bot.');
        }
        await confirmButton.click();
        console.log('Đã bấm Đồng ý sau khi Vantage xử lý CSV');
    } finally {
        await result.dispose();
    }
    await page.waitForSelector(confirmSelector, { hidden: true, timeout: 15000 });

    // ===== GỬI MÃ CODE =====
    await waitForTransferLoading(page, 'bấm Gửi mã');
    console.log('Đang chờ nút Gửi mã khả dụng');
    try {
        await page.locator(OTP_SEND_SELECTOR).setTimeout(30000).click();
    } catch (error) {
        if (error.name !== 'TimeoutError') throw error;
        throw new Error('Nút Gửi mã OTP chưa khả dụng sau 30 giây.', { cause: error });
    }

    const otpInput = await waitForOtpInput(page);
    await otpInput.dispose();
    await waitForTransferLoading(page, 'yêu cầu nhập OTP');
    console.log('Đã bấm Gửi mã và tìm thấy ô nhập OTP');

}

module.exports = {
    transferRebate,
    inputVerificationCode
};
