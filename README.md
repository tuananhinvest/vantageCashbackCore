# Vantage Cashback

Bot kết nối vào Chrome đang mở trên máy qua cổng debug. Các lượt lấy báo cáo, đồng bộ tài khoản và chuyển rebate mở tab riêng trong cùng profile. Kết thúc lượt chạy, bot đóng tab của lượt đó và ngắt kết nối Puppeteer. Chrome và các tab bạn mở tiếp tục chạy.

## Khởi động trên Windows

Mở PowerShell và chạy từ thư mục dự án.

```powershell
$vantageChromeProfile = Join-Path $env:LOCALAPPDATA 'VantageCashback\ChromeProfile'
Start-Process -FilePath 'C:\Program Files\Google\Chrome\Application\chrome.exe' -ArgumentList @(
    '--remote-debugging-address=127.0.0.1'
    '--remote-debugging-port=9222'
    ('--user-data-dir="{0}"' -f $vantageChromeProfile)
    '--start-maximized'
)
Invoke-RestMethod 'http://127.0.0.1:9222/json/version' | Select-Object Browser
```

Dùng cùng thư mục profile ở các lần mở sau để giữ phiên Vantage. Chrome từ phiên bản 136 yêu cầu thư mục dữ liệu riêng khi dùng cổng debug. [Tài liệu Chrome](https://developer.chrome.com/blog/remote-debugging-port)

Đăng nhập Vantage trong cửa sổ Chrome vừa mở. Khi trang yêu cầu xác minh, hoàn tất bước đó trực tiếp trong Chrome. Giữ cửa sổ mở khi bot hoặc cron cần chạy.

```powershell
npm install
node telegramBot.js
```

## Khởi động trên macOS (iMac)

Cài Google Chrome, Node.js và npm trên iMac. Mở Terminal và chạy lệnh sau để mở Chrome với profile riêng.

```bash
open -na "Google Chrome" --args \
  --remote-debugging-port=9222 \
  --user-data-dir="$HOME/Library/Application Support/VantageCashback/ChromeProfile"
```

Giữ nguyên đường dẫn profile ở những lần mở sau để giữ phiên Vantage. Đăng nhập trong cửa sổ Chrome vừa mở và giữ cửa sổ đó chạy khi bot hoạt động. [Hướng dẫn Chrome trên macOS](https://developer.chrome.com/docs/devtools/remote-debugging/local-server)

Mở Terminal khác để kiểm tra Chrome đã bật cổng debug.

```bash
curl --fail --show-error http://127.0.0.1:9222/json/version
```

Nếu chưa có dự án trên iMac, tải mã nguồn và cài các thư viện.

```bash
git clone https://github.com/tuananhinvest/vantageCashbackCore.git
cd vantageCashbackCore
PUPPETEER_SKIP_DOWNLOAD=true npm install
```

Tạo hoặc chép `.env` vào thư mục dự án trước khi chạy bot. Git không chứa tệp `.env`. Nếu `DB_HOST` là `localhost` hoặc `127.0.0.1`, MySQL phải chạy trên iMac. Nếu MySQL vẫn ở máy khác, đặt `DB_HOST` thành địa chỉ máy chủ mà iMac truy cập được.

Nếu đang chuyển bot từ Windows sang iMac và dùng cùng bot Telegram, hãy dừng tiến trình cũ trước khi chạy trên iMac.

```bash
node telegramBot.js
```

Gửi `/getuser` để thử đồng bộ UID hoặc `/start` để lấy báo cáo rebate.

## Cổng kết nối Chrome

Mặc định bot kết nối tới `http://127.0.0.1:9222`. Nếu dùng cổng khác, đặt `CHROME_BROWSER_URL` trong `.env`, ví dụ `CHROME_BROWSER_URL=http://127.0.0.1:9223`.
