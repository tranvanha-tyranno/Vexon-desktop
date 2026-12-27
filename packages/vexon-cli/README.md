# vexon-cli

Coding agent CLI harness chạy trực tiếp trong terminal cho **Vexon API** (`https://api.vexonshop.shop/v1`), xây trên nền tảng mã nguồn mở MIT [**Pi (`@mariozechner/pi-coding-agent`)**](https://github.com/earendil-works/pi) (~130k stars trên GitHub).

## Cài đặt và chạy ngay

```bash
npm install -g vexon-cli@latest
vexon
```

Lần đầu chạy `vexon` (hoặc `vexon login`):
1. Nhập email tài khoản Vexon.
2. Nhập mã OTP 6 số gửi về email (tài khoản mới tự động đăng ký).
3. Vexon tự lấy bộ API key theo từng nhóm model, đồng bộ toàn bộ model từ Vexon Gateway vào `~/.vexon/agent/models.json`, rồi mở thẳng giao diện coding agent TUI.

Cả 2 lệnh `vexon` và `vexon-cli` đều trỏ đến cùng một CLI. Yêu cầu **Node.js >= 20.6.0**.

## Lệnh quản lý Vexon

```bash
vexon                              # Mở interactive coding agent TUI (tự login OTP nếu chưa đăng nhập)
vexon "Giải thích cấu trúc repo"   # Mở TUI kèm prompt đầu tiên
vexon -p "Liệt kê file .ts"        # Chế độ non-interactive (print mode)
vexon -c                           # Tiếp tục session trước
vexon -r                           # Chọn session để mở lại
vexon login                        # Đăng nhập Email + OTP 6 số và đồng bộ model
vexon login --email ban@example.com --code 123456
vexon login -k sk-vexon-...        # Đăng nhập bằng API key (CI/script)
vexon sync                         # Làm mới danh sách model và giá từ Vexon Gateway
vexon balance [--json]             # Xem số dư credit và giao dịch gần đây
vexon status [--json]              # Xem tài khoản, gateway và số model đã đồng bộ
vexon models [--json]              # Liệt kê model Vexon kèm context và giá
vexon doctor [--offline] [--json]  # Kiểm tra Node, auth, gateway và file agent
vexon logout                       # Đăng xuất và xóa dữ liệu Vexon trong ~/.vexon
vexon update [--check]             # Kiểm tra phiên bản mới trên npm
vexon --help                       # Hướng dẫn nhanh của Vexon
vexon --help-all                   # Toàn bộ tùy chọn của engine
```

## Lệnh bên trong TUI

- `/vexon` (phím tắt `Alt+V`): mở bảng điều khiển Command Palette tương tác.
- `/vexon-models`: tìm kiếm và đổi model kèm context window & bảng giá `/1M token`.
- `/vexon-balance` / `/vexon-status`: dashboard tài khoản, số dư, giao dịch gần đây và thống kê phiên (`r` làm mới, `s` đồng bộ model, `m` đổi model).
- `/vexon-thinking [level]`: đổi nhanh mức thinking (`off`, `minimal`, `low`, `medium`, `high`, `xhigh`).
- `/vexon-theme [dark|light]`: đổi hoặc bật/tắt giao diện sáng/tối.
- `/model`: đổi giữa các model Vexon đã đồng bộ (`vexon-codex`, `vexon-anthropic`, `vexon-deepseek`, `vexon-gemini`, `vexon-grok`, `vexon-glm`, `vexon-kimi`).
- `/resume`: xem và quay lại session cũ.
- `/vexon-sync`: đồng bộ lại model và giá từ Vexon Gateway.
- `/vexon-login`: đổi tài khoản Vexon bằng Email + OTP ngay trong phiên.

## Phát triển và publish

```bash
bun run --cwd packages/vexon-cli type-check
bun run --cwd packages/vexon-cli lint
bun run --cwd packages/vexon-cli test
bun run --cwd packages/vexon-cli build
bun run --cwd packages/vexon-cli pack:check
bun run --cwd packages/vexon-cli publish:npm
```

## Ghi nhận mã nguồn mở & License

`vexon-cli` phát triển dựa trên [`@mariozechner/pi-coding-agent`](https://github.com/earendil-works/pi) theo giấy phép **MIT**.
Phát hành theo giấy phép **MIT © Vexon**.
