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

    await waitForTransferLoading(page, 'chọn Tôi đồng ý');
    let agreement;
    try {
        agreement = await page.waitForFunction(() => {
            const label = Array.from(document.querySelectorAll(
                '.zeus-ht-ui-checkbox__label, .ht-protocol__checkbox'
            )).find(element =>
                element.textContent.trim().startsWith('Tôi đồng ý') &&
                element.getClientRects().length > 0 &&
                getComputedStyle(element).visibility === 'visible'
            );
            if (!label) return false;

            const inner = label.closest('.zeus-ht-ui-checkbox__inner') || label;
            const control = inner.closest('[role="checkbox"], button, label') || inner;
            const nativeInput = control.querySelector('input[type="checkbox"]');
            if (nativeInput?.disabled || control.matches(':disabled, [aria-disabled="true"]')) return false;
            if (nativeInput?.checked || control.matches('[aria-checked="true"], [data-state="checked"]')) {
                return 'already-checked';
            }
            return inner;
        }, { timeout: 30000 });
    } catch (error) {
        if (error.name !== 'TimeoutError') throw error;
        throw new Error('Không tìm thấy ô Tôi đồng ý khả dụng sau 30 giây. Bot dừng trước khi bấm Gửi.', { cause: error });
    }

    try {
        const checkbox = agreement.asElement();
        if (checkbox) await checkbox.click();
        console.log('Đã chọn Tôi đồng ý');
    } finally {
        await agreement.dispose();
    }

    await waitForTransferLoading(page, 'bấm Gửi');
    const submitSelector = 'button[data-testid="ibBatchSubmit"]:not(:disabled):not([aria-disabled="true"]):not([aria-busy="true"])';
    try {
        await page.locator(submitSelector).setTimeout(30000).click();
    } catch (error) {
        if (error.name !== 'TimeoutError') throw error;
        throw new Error('Nút Gửi chưa khả dụng sau 30 giây.', { cause: error });
    }
    console.log('Đã bấm Gửi');

    await waitForTransferLoading(page, 'đóng hộp thoại kết quả chuyển tiền');
    let finalButton;
    try {
        finalButton = await page.waitForFunction(() => {
            const buttons = document.querySelectorAll(
                'button[data-testid="ibBatchResultConfirm"]:not(:disabled):not([aria-disabled="true"]):not([aria-busy="true"])'
            );
            return Array.from(buttons).find(button => {
                const message = button.closest('.zeus-ht-ui-modal-body')
                    ?.querySelector('.ib-batch-result-modal__success .ib-batch-result-modal__msg');
                return message?.textContent.trim().normalize('NFC') === 'Yêu cầu chuyển tiền đã được gửi thành công.' &&
                    button.getClientRects().length > 0 &&
                    getComputedStyle(button).visibility === 'visible';
            }) || false;
        }, { timeout: 30000 });
    } catch (error) {
        if (error.name !== 'TimeoutError') throw error;
        throw new Error('Đã bấm Gửi nhưng chưa thấy Vantage xác nhận yêu cầu chuyển tiền. Hãy kiểm tra lịch sử trước khi chạy lại.', { cause: error });
    }

    try {
        await finalButton.asElement().click();
        console.log('Vantage báo đã gửi yêu cầu chuyển tiền. Đã bấm Đồng ý để đóng hộp thoại.');
    } finally {
        await finalButton.dispose();
    }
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
        const successButtonSelector =
            '.zeus-ht-ui-modal-body:has(.ib-batch-result-modal__success) ' +
            confirmSelector + ':not(:disabled):not([aria-disabled="true"]):not([aria-busy="true"])';
        await waitForTransferLoading(page, 'bấm Đồng ý');
        try {
            await page.locator(successButtonSelector).setTimeout(30000).click();
        } catch (error) {
            if (error.name !== 'TimeoutError') throw error;
            throw new Error('Vantage báo tải CSV thành công nhưng nút Đồng ý chưa khả dụng sau 30 giây.', { cause: error });
        }
        console.log('Đã bấm Đồng ý. Đang chờ hộp thoại kết quả đóng.');
    } finally {
        await result.dispose();
    }
    try {
        const closed = await page.waitForFunction(
            () => !Array.from(document.querySelectorAll('.ib-batch-result-modal__success')).some(success => {
                const dialog = success.closest('[role="dialog"]') || success.closest('.zeus-ht-ui-modal-body');
                if (!dialog || dialog.closest('[aria-hidden="true"], [inert]')) return false;
                return success.getClientRects().length > 0 &&
                    getComputedStyle(success).visibility === 'visible' &&
                    getComputedStyle(dialog).opacity !== '0';
            }),
            { timeout: 30000 }
        );
        await closed.dispose();
    } catch (error) {
        if (error.name !== 'TimeoutError') throw error;
        throw new Error('Đã bấm Đồng ý nhưng hộp thoại tải CSV thành công chưa đóng sau 30 giây. Bot dừng trước khi gửi OTP.', { cause: error });
    }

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
