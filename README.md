# Stickman Battle 2D — TikTok LIVE Interactive

![Base Combat Preview](pics/demo.gif)

[![Node.js](https://img.shields.io/badge/Node.js-22.12%2B-339933?logo=nodedotjs&logoColor=white)](package.json)
[![TypeScript](https://img.shields.io/badge/TypeScript-7.0-3178c6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Vite](https://img.shields.io/badge/Vite-8-646cff?logo=vite&logoColor=white)](https://vite.dev/)
[![Canvas 2D](https://img.shields.io/badge/Render-HTML5%20Canvas%202D-f97316)](src/live/render.ts)
[![License: MIT](https://img.shields.io/badge/License-MIT-red.svg)](LICENSE)

Tựa game **Stickman Battle 2D phong cách Anime** dành riêng cho **TikTok LIVE Interactive**, tối ưu chạy mượt 60 FPS trên máy không có GPU rời (Intel Core i5-14400 + Intel UHD Graphics 730) và nhúng trực tiếp vào **TikTok LIVE Studio / OBS Studio**.

---

## Tính năng nổi bật

- **Khung dọc 9:16 (`1080×1920`) chuẩn TikTok LIVE:** 20% trên cho HUD tiếng Việt (máu, tỉ số phe Đỏ/Xanh, MVP, thanh năng lượng chung, đồng hồ biến hình), 50% giữa cho võ đài Dynamic Camera, 30% dưới né khung chat TikTok + bảng chú thích quà tặng.
- **Tự động chiến đấu 24/7 (Best of 3 + Tự đổi Map):** AI chế độ "Khô máu" (`LIVE_HYPE_AI_PROFILE`), tốc biến áp sát (Flash-Step), tự bùng nổ cao trào (Auto-Climax), thắng 2 hiệp cộng +1 điểm tổng -> đếm ngược 5 giây -> tự xoay vòng map (`Dojo` -> `Rooftop` -> `Shrine`).
- **Tương tác TikTok LIVE thời gian thực:**
  - **Bình luận `"1"` / `"2"` (hoặc `"đỏ"` / `"xanh"`):** Chọn phe + cộng năng lượng phe.
  - **Thả tim (`Like`):** Gom chống spam, nạp thanh năng lượng chung -> đầy tự buff tốc độ / hồi máu.
  - **Quà nhỏ (1–10 xu, vd. Hoa hồng):** Combo 7 đòn (`Revenge`) / Sét đánh từ trời / Hồi máu.
  - **Quà vừa (30–100 xu):** Biến hình **Super Form / Aura (15 giây)** tăng sát thương & tốc độ + hiện tên người tặng.
  - **Quà lớn (200+ xu):** **Anime Cut-in** (Avatar + Tên người tặng) -> Impact Frame -> **Chưởng năng lượng / Thiên thạch** -> **Đọ Chưởng (`Beam Clash`)** nếu 2 phe cùng tung trong vòng 3 giây!
- **Hiệu ứng Anime & Âm thanh SFX nhẹ máy:** Khăn choàng vật lý Verlet, mắt phát sáng, số sát thương bay nổi, đường tốc độ Anime, K.O. Slow-Motion và âm thanh chiến đấu tổng hợp 100% bằng Web Audio API.
- **Bảng Điều Khiển Admin (`/admin`):** Kết nối `@username` TikTok LIVE thật, điều khiển đổi map/reset/âm thanh và gửi thử mọi kỹ năng trực tiếp sang màn hình LIVE.

---

## Cách chạy nhanh để phát TikTok LIVE (Chỉ 1 lệnh trên `cmd`)

```bat
cd /d d:\stick-man
npm ci
npm run live
```

Sau khi server khởi động trên cổng `3001`:
1. **TikTok LIVE Studio (Thêm liên kết — `1080 × 1920`, bật "Luôn giữ trạng thái hoạt động"):**
   `http://127.0.0.1.nip.io:3001/?mode=live`
2. **Bảng Điều Khiển Admin (mở trên Chrome/Edge):**
   `http://127.0.0.1:3001/admin` -> nhập `@username` kênh TikTok của bạn và bấm **Kết nối LIVE**.

### Các lệnh phát triển & kiểm thử

| Lệnh | Mục đích |
|---|---|
| `npm run live` | Build bản tối ưu và chạy trọn bộ Game + TikTok LIVE Bridge + Admin Panel (cổng `3001`) |
| `npm run dev` | Chạy Vite dev server (cổng `5173`, hỗ trợ bảng test nhanh `?mode=live&test=1`) |
| `npm run typecheck` | Kiểm tra lỗi TypeScript |
| `npx vitest run` | Chạy toàn bộ 655 unit & integration test |
| `npx playwright test -c playwright.live.config.ts` | Chạy toàn bộ 93 test E2E trên trình duyệt `1080×1920` |

---

## Cấu trúc mã nguồn

- `src/simulation/` — Lõi chiến đấu 60Hz, vật lý, hitbox và hiệp đấu độc lập.
- `src/render/` — Hệ thống vẽ Stickman khung xương trên HTML5 Canvas 2D và 3 võ đài (`dojo`, `rooftop`, `shrine`).
- `src/ai/` — Bộ não AI (`brain.ts`, `controller.ts`, `profiles.ts`).
- `src/live/` — Toàn bộ tính năng TikTok LIVE:
  - `runtime.ts` — Điều phối vòng lặp 9:16, HUD, cầu nối và vòng lặp trận đấu.
  - `camera.ts` & `match-loop.ts` — Camera động zoom/pan/rung và máy trạng thái Best-of-3.
  - `interactions.ts` & `skills.ts` — Bộ máy tương tác, kỹ năng Anime và Đọ Chưởng.
  - `vfx.ts`, `juice.ts`, `sfx.ts` — Hiệu ứng Anime Canvas 2D, khăn Verlet/số sát thương và âm thanh Web Audio.
  - `bridge.ts` & `simulator.ts` — Kết nối WebSocket tới server và bảng test `?mode=live&test=1`.
- `server/` — Cầu nối Node.js (`tiktok-live-connector` + `ws` + `express`) và giao diện Admin (`server/public/admin.html`).
- `tests/` — Bộ kiểm thử Vitest (655 test) và Playwright E2E (93 test).

---

## Lộ trình đã hoàn thành

- [x] **Giai đoạn 1 — Khung dọc 9:16 & Auto Best-of-3:** Bố cục `1080×1920`, HUD tiếng Việt, Dynamic Camera và vòng lặp CPU vs CPU 24/7.
- [x] **Giai đoạn 2 — Kỹ năng Anime, Độ Chiến & SFX:** Đủ 5 bậc tương tác, Đọ Chưởng, VFX Canvas 2D, AI Khô máu, Combat Juice, khăn Verlet, K.O. Slow-Motion, tự đổi map mỗi trận và âm thanh Web Audio.
- [x] **Giai đoạn 3 — Cầu nối TikTok LIVE & Admin Panel:** Server Node.js kết nối TikTok LIVE thật (`tiktok-live-connector`), chống spam Like/streak Gift, và bảng điều khiển `/admin`.

---

## Ghi nhận & Bản quyền (Credits & License)

- Dự án được phát triển dựa trên nền tảng mã nguồn mở **[denukee/stickman-fighter](https://github.com/denukee/stickman-fighter)** (MIT License).
- Phát hành theo giấy phép **MIT License** — xem chi tiết tại [LICENSE](LICENSE).
