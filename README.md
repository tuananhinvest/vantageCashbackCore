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

Mặc định bot kết nối tới `http://127.0.0.1:9222`. Nếu dùng cổng khác, đặt `CHROME_BROWSER_URL` trong `.env`, ví dụ `CHROME_BROWSER_URL=http://127.0.0.1:9223`.
