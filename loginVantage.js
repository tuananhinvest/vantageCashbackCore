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
            // 1. Chờ cái khung Popover tổng xuất hiện
            const popoverSelector = '#driver-popover-content';
            await page.waitForSelector(popoverSelector, {
                timeout: 5000, // Giảm xuống 5 giây để kiểm tra nhanh guide
                visible: true
            });

            // Đợi một chút ngắn để popup render xong hoàn toàn text
            await new Promise(resolve => setTimeout(resolve, 3000));

            // 2. Chọc vào nội dung để tìm nút có chữ "Bỏ qua"
            const clickResult = await page.evaluate((popoverId) => {
                const popover = document.querySelector(popoverId);
                if (!popover) return { success: false, reason: 'Không tìm thấy popover' };

                // Lấy tất cả các nút bấm có thể click được trong footer điều hướng
                const buttons = popover.querySelectorAll('.driver-popover-navigation-btns button');
                
                for (let btn of buttons) {
                    const btnText = btn.textContent.trim();
                    
                    // Nếu tìm thấy nút chứa chữ "Bỏ qua" và nút đó KHÔNG bị disabled
                    if (btnText === 'Bỏ qua' && !btn.disabled) {
                        btn.click(); // Click bằng JS thuần
                        return { success: true, text: btnText, className: btn.className };
                    }
                }
                
                return { success: false, reason: 'Không tìm thấy nút "Bỏ qua" khả dụng' };
            }, popoverSelector);

            if (clickResult.success) {
                console.log(`⏭️ Đã click nút "${clickResult.text}" (Class: ${clickResult.className.split(' ')[0]}) ở lần quét thứ ${i + 1}`);
            } else {
                console.log(`⚠️ ${clickResult.reason}`);
                break;
            }

            // Đợi 2 giây để popup đóng hẳn và DOM ổn định trước khi quét lượt tiếp theo
            await new Promise(resolve => setTimeout(resolve, 2000));
            
        } catch (error) {
            console.log('ℹ️ Hoàn thành: Không còn popover hướng dẫn nào xuất hiện nữa.');
            break;
        }
    }
}

/* ================= SAFE GOTO ================= */
async function safeGotoUntilLoginPageReady(page, url, maxRetry = 15) {
    for (let attempt = 1; attempt <= maxRetry; attempt++) {
        console.log(`🌐 Load trang (lần ${attempt})`);

        try {
            await page.goto(url, {
                waitUntil: 'domcontentloaded', 
                timeout: 90000,
            });

            console.log('⏳ Đang đợi màn hình xác minh bảo mật tự tính toán...');
            await sleep(7000); 

            // Kiểm tra xem trang có sẵn nút applyRebate không (đã login sẵn)
            const isAlreadyLoggedIn = await page.$('[data-testid="applyRebate"]');
            if (isAlreadyLoggedIn) {
                console.log('🎉 Phát hiện trang đã đăng nhập sẵn từ trước!');
                return true;
            }

            // Nếu chưa login sẵn, đợi logo của trang login xuất hiện
            await page.waitForSelector(
                'div.login-logo-wrapper img',
                { timeout: 15000 }
            );

            console.log('✅ Trang login Vantage load thành công (logo đã xuất hiện)');
            return true;

        } catch (err) {
            console.error(`⚠️ Trang chưa sẵn sàng hoặc vướng bảo mật: ${err.message}`);

            if (attempt === maxRetry) {
                throw new Error(
                    '❌ Không load được trang login Vantage sau nhiều lần thử do kẹt Cloudflare'
                );
            }

            await sleep(5000);

            try {
                console.log('🔄 Đang thử reload lại trang...');
                await page.reload({
                    waitUntil: 'domcontentloaded',
                    timeout: 60000
                });
            } catch {}
        }
    }
}


/* ================= LOGIN ================= */
// --- HÀM PHỤ: NHẬP TÀI KHOẢN VÀ MẬT KHẨU (Xóa cũ, nhập mới) ---
async function fillLoginCredentials(page) {
    console.log('✍️ Tiến hành điền thông tin tài khoản...');

    // 1. Chờ input xuất hiện
    await page.waitForSelector('input[data-testid="userName_login"]', { visible: true });

    // 2. Xóa sạch dữ liệu cũ trong ô Username (Email) đề phòng trường hợp nhập đè
    await page.click('input[data-testid="userName_login"]', { clickCount: 3 });
    await page.keyboard.press('Backspace');
    await page.type('input[data-testid="userName_login"]', process.env.VANTAGE_EMAIL, { delay: 100 });

    // 3. Xóa sạch dữ liệu cũ trong ô Password đề phòng nhập đè
    await page.click('input[data-testid="password_login"]', { clickCount: 3 });
    await page.keyboard.press('Backspace');
    await page.type('input[data-testid="password_login"]', process.env.VANTAGE_PASSWORD, { delay: 100 });

    await sleep(2000);
}

// --- HÀM CHÍNH: ĐĂNG NHẬP VANTAGE ---
async function loginVantage(page) {

    // ✅ ÉP NGÔN NGỮ TIẾNG VIỆT
    await page.setExtraHTTPHeaders({
        'Accept-Language': 'vi-VN,vi;q=0.9'
    });

    // 1️⃣ Load trang tổng quát (hoặc kiểm tra tab hiện tại)
    await safeGotoUntilLoginPageReady(page, TARGET_URL, 10);

    await sleep(3000);

    // 🌟 ĐIỀU KIỆN KIỂM TRA MỚI: Thử tìm nút Yêu cầu chiết khấu (applyRebate) ngay lập tức
    console.log('🔍 Kiểm tra trạng thái đăng nhập...');
    const hasApplyRebateBtn = await page.$('[data-testid="applyRebate"]');

    if (hasApplyRebateBtn) {
        console.log('✅ Trình duyệt đã ở trạng thái đăng nhập thành công. Bỏ qua bước login!');
    } else if (page.url().includes(LOGIN_KEYWORD)) {
        // 2️⃣ Nếu chưa login (URL chứa /login và không có nút applyRebate) → Thực hiện login mới
        console.log('🔐 Không tìm thấy nút chiết khấu, tiến hành hành trình login mới...');

        await sleep(5000);

        // --- VÒNG LẶP KIỂM TRA VÀ NHẬP LẠI TÀI KHOẢN (TỐI ĐA 3 LẦN) ---
        const MAX_FILL_RETRIES = 3;
        let fillSuccess = false;

        for (let fillAttempt = 1; fillAttempt <= MAX_FILL_RETRIES; fillAttempt++) {
            console.log(`📝 Lần thử nhập tài khoản thứ ${fillAttempt}/${MAX_FILL_RETRIES}...`);
            
            // Nhập thông tin tài khoản mật khẩu
            await fillLoginCredentials(page);

            // Bấm nhẹ ra ngoài form hoặc bấm tab để trigger validation của Element UI
            await page.keyboard.press('Tab');
            await sleep(1000);

            // Kiểm tra xem có xuất hiện thông báo lỗi "Email address is required" không
            const isEmailRequiredError = await page.evaluate(() => {
                const errorElements = document.querySelectorAll('.el-form-item__error');
                for (let el of errorElements) {
                    if (el.textContent.includes('Email address is required')) {
                        return true; // Có lỗi xuất hiện
                    }
                }
                return false; // Sạch sẽ, không lỗi
            });

            if (isEmailRequiredError) {
                console.warn(`⚠️ Phát hiện lỗi: "Email address is required"! Form chưa nhận dạng được text.`);
                if (fillAttempt === MAX_FILL_RETRIES) {
                    throw new Error('❌ Vantage login đang load vui lòng thử lại');
                }
                console.log('🔄 Sẽ thực hiện xóa sạch và nhập lại sau 2 giây...');
                await sleep(2000);
            } else {
                console.log('✅ Đã điền thông tin thành công và không phát hiện lỗi trường trống!');
                fillSuccess = true;
                break; // Thoát vòng lặp nhập liệu, chuyển sang bấm Login
            }
        }

        if (!fillSuccess) {
            throw new Error('❌ Vantage login đang load vui lòng thử lại');
        }

        // --- CLICK THỬ LẠI TỐI ĐA 5 LẦN ĐỂ SUBMIT FORM ---
        console.log('🔐 Bắt đầu nhấn nút đăng nhập...');
        
        const MAX_RETRIES = 5; 
        let isNavigated = false;

        for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
            try {
                console.log(`👉 Click nút Login lần thứ ${attempt}/${MAX_RETRIES}...`);
                
                await page.click('button[data-testid="login"]');

                // Đợi xem URL có thay đổi mất chữ /login hoặc xuất hiện nút applyRebate không
                await page.waitForFunction(
                    (keyword) => !window.location.href.includes(keyword) || !!document.querySelector('[data-testid="applyRebate"]'),
                    { timeout: 7000 },
                    LOGIN_KEYWORD
                );

                console.log('🎉 Đã vượt qua màn hình đăng nhập!');
                isNavigated = true;
                break; 

            } catch (err) {
                console.warn(`⚠️ Lần click thứ ${attempt} thất bại hoặc trang chưa kịp chuyển hướng. Chờ chút...`);
                
                // Double check lại trạng thái nút và URL thực tế
                const checkBtn = await page.$('[data-testid="applyRebate"]');
                if (!page.url().includes(LOGIN_KEYWORD) || checkBtn) {
                    console.log('🎉 Phát hiện trạng thái đã đổi, dừng thử lại.');
                    isNavigated = true;
                    break;
                }

                if (attempt < MAX_RETRIES) {
                    await sleep(1500); 
                }
            }
        }

        if (!isNavigated) {
            throw new Error('❌ Đã thử click Login 5 lần nhưng trang web không phản hồi hoặc không chuyển hướng.');
        }

        console.log('✅ Thủ tục đăng nhập hoàn tất!');
    }


    await sleep(3000);

    // 3️⃣ Xử lý Guide (Nếu có)
    await skipVantageGuides(page, 3);

    // 4️⃣ Đóng popup bất ngờ bằng phím ESC
    try {
        await page.keyboard.press('Escape');
    } catch {}

    await sleep(2000);

    await switchToVietnamese(page);

    // 5️⃣ Thực hiện Click "Yêu cầu chiết khấu" và tiếp tục tiến trình
    try {
        const applyBtn = await page.waitForSelector(
            '[data-testid="applyRebate"]',
            { visible: true, timeout: 15000 }
        );

        await applyBtn.evaluate(el =>
            el.scrollIntoView({ block: 'center' })
        );

        await sleep(1500);

        const box = await applyBtn.boundingBox();
        if (!box) throw new Error('Không lấy được boundingBox của nút chiết khấu');

        await page.mouse.move(
            box.x + box.width / 2,
            box.y + box.height / 2
        );
        await page.mouse.click(
            box.x + box.width / 2,
            box.y + box.height / 2
        );

        console.log('✅ Đã click thành công nút "Yêu cầu chiết khấu"');
    } catch (err) {
        console.error('❌ Không click được "Yêu cầu chiết khấu":', err.message);
    }

    await sleep(3000);
    return true;
}

module.exports = { loginVantage };