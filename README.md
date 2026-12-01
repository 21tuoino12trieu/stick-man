# Stickman Battle 2D — TikTok LIVE Interactive

![Base Combat Preview](pics/demo.gif)

[![Node.js](https://img.shields.io/badge/Node.js-22.12%2B-339933?logo=nodedotjs&logoColor=white)](package.json)
[![TypeScript](https://img.shields.io/badge/TypeScript-7.0-3178c6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Vite](https://img.shields.io/badge/Vite-8-646cff?logo=vite&logoColor=white)](https://vite.dev/)
[![Canvas 2D](https://img.shields.io/badge/Render-HTML5%20Canvas%202D-f97316)](src/render/canvas.ts)
[![License: MIT](https://img.shields.io/badge/License-MIT-red.svg)](LICENSE)

Dự án phát triển tựa game **Stickman Battle 2D phong cách Anime** dành riêng cho **TikTok LIVE Interactive**, tối ưu để chạy mượt 60 FPS trên máy không có GPU rời và nhúng trực tiếp vào **OBS Studio / TikTok LIVE Studio** qua Browser Source.

---

## Ý tưởng cốt lõi

- **Tự động chiến đấu 24/7 (Auto-Battle AI vs AI):** Hai nhân vật Stickman tự động giao tranh liên tục ngay cả khi chưa có người xem tương tác, giữ cho khung hình livestream luôn sôi động.
- **Tương tác trực tiếp từ người xem TikTok LIVE:**
  - **Comment:** Chọn phe (Team 1 / Team 2) và tiếp thêm năng lượng cho phe mình.
  - **Thả tim (Like):** Tích lũy thanh năng lượng chung để kích hoạt buff tốc độ / hồi máu.
  - **Quà tặng (Gift):** Kích hoạt các kỹ năng đặc biệt theo cấp bậc: Combo liên hoàn, Sấm sét, Biến hình (Aura / Awakened Form), Chưởng năng lượng và Tuyệt kỹ kết liễu.
- **Điểm nhấn phong cách Anime:**
  - Khung xương Stickman 2D mượt mà 60Hz, có vệt chuyển động (motion trail), hitstop (khựng khung hình), rung màn hình (screen shake) và Impact Frame đen-trắng.
  - Cơ chế **Đọ Chưởng (Beam Clash)** khi cả 2 phe cùng tung tuyệt kỹ.
  - **Anime Cut-in** vinh danh Avatar + Tên người tặng quà lớn và bảng xếp hạng Top MVP.

---

## Kiến trúc hướng tới

```text
TikTok LIVE (chat, like, gift, follow)
        │
        ▼
Node.js Bridge (TikTok-Live-Connector + Event Queue/Aggregator)
        │  WebSocket (Socket.IO)
        ├──────────────────────────────┐
        ▼                              ▼
Game Client (9:16 - 1080x1920)    Admin / Mock Panel
• Nhúng OBS Browser Source        • Giả lập comment / gift để test
• Core 60Hz Canvas 2D + AI        • Đổi phe, chủ đề, reset trận đấu
• Anime VFX & Dynamic Camera
```

### Tối ưu phần cứng
- Không dùng engine 3D nặng, **0 thư viện runtime cồng kềnh** (TypeScript thuần + HTML5 Canvas 2D).
- Thiết kế để chạy ổn định trên cấu hình tầm trung không GPU rời (ví dụ: **Intel Core i5-14400 + Intel UHD Graphics 730 + 16GB RAM**), nhường nhân **Intel Quick Sync Video** cho OBS/TikTok LIVE Studio mã hóa video livestream.

---

## Lộ trình phát triển (Roadmap)

- [x] **Giai đoạn 1 — Nền tảng Combat 60Hz:** Tích hợp lõi chiến đấu Stickman 2D có sẵn khung xương khớp động, 30+ chiêu thức, hệ thống hitbox, AI tự đánh (CPU vs CPU) và 2 thanh năng lượng (`Revenge` / `Special`).
- [ ] **Giai đoạn 2 — Khung dọc 9:16 & Hiệu ứng Anime:** Chuyển đổi khung hiển thị sang chuẩn dọc `1080×1920` (vùng an toàn cho khung chat TikTok), thêm Dynamic Camera, hào quang biến hình, tia sét, chưởng năng lượng và Impact Frame.
- [ ] **Giai đoạn 3 — Cầu nối TikTok LIVE & Mock Panel:** Xây dựng server Node.js kết nối `TikTok-Live-Connector` + `Socket.IO`, hệ thống gom sự kiện chống spam và bảng điều khiển giả lập để test offline.
- [ ] **Giai đoạn 4 — Vinh danh & Mở rộng:** Anime Cut-in (avatar + tên người tặng quà), bảng xếp hạng MVP theo trận, cơ chế Đọ Chưởng (Beam Clash) và đổi chủ đề linh hoạt giữa các hiệp.

---

## Yêu cầu & Chạy thử local

**Yêu cầu:**
- Node.js `22.12+` (22.x, 24.x hoặc 26+)
- npm

**Cài đặt và chạy:**
```sh
npm ci
npm run dev
```

Mở trình duyệt tại `http://127.0.0.1:5173` (chọn chế độ **CPU vs CPU** để xem 2 Stickman tự động chiến đấu).

### Các lệnh hữu ích

| Lệnh | Mục đích |
|---|---|
| `npm run dev` | Chạy dev server (Vite) |
| `npm run build` | Kiểm tra TypeScript và build bản production |
| `npm run preview` | Xem thử bản build production |
| `npm test` | Chạy unit/integration test (Vitest) |
| `npm run check` | Chạy toàn bộ bộ kiểm tra (typecheck, test, build) |

---

## Cấu trúc thư mục hiện tại

- `src/simulation/` — Logic chiến đấu, vật lý, va chạm và vòng lặp 60Hz độc lập.
- `src/render/` — Hệ thống vẽ Stickman khung xương trên HTML5 Canvas 2D và hiệu ứng vệt chiêu.
- `src/ai/` — Bộ não AI (`brain.ts`, `controller.ts`, `profiles.ts`) điều khiển chế độ tự đánh.
- `src/data/` — Dữ liệu chiêu thức (`moves.json`), tư thế (`poses.json`), luật chơi (`rules.json`).
- `tests/` — Bộ test kiểm thử logic combat và animation.

---

## Ghi nhận & Bản quyền (Credits & License)

- Dự án này được phát triển dựa trên nền tảng mã nguồn mở **[denukee/stickman-fighter](https://github.com/denukee/stickman-fighter)** (MIT License).
- Phát hành theo giấy phép **MIT License** — xem chi tiết tại [LICENSE](LICENSE).
