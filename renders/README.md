# Render 3D — Hệ tủ kệ TV / bàn làm việc

Ảnh render dựng lại từ bản vẽ mặt đứng có ghi kích thước (IMG_7455.JPG).
Toàn bộ hình học được dựng bằng Three.js theo đúng số liệu trên bản vẽ, render
bằng Chromium headless (WebGL + PBR + GTAO + bloom), xuất ở 3200 × 1800 px.

## Ảnh

| File | Góc nhìn |
| --- | --- |
| `wall-system-hero.png` | Phối cảnh 3/4 từ bên phải — toàn bộ hệ tủ |
| `wall-system-front.png` | Chính diện, bố cục giống bản vẽ mặt đứng |
| `wall-system-desk.png` | Cận cảnh kệ góc + bàn làm việc |
| `wall-system-wardrobe.png` | Cận cảnh tủ áo cao kịch trần |

## Kích thước lấy từ bản vẽ (mm)

| Hạng mục | Kích thước |
| --- | --- |
| Chiều cao thông thuỷ | 2960 |
| Kệ treo tường | dài 3100, hộc trên sâu 350, hộc dưới sâu 300 (tổng cao 682.5) |
| Nẹp trang trí kệ trên / dưới | 880.4 / 600 |
| Tủ sách đứng | rộng 600, 3 khoang 426.7 + khoang trên 350; khoang sâu 600 (trong) và 350 (ngoài); hậu teal / xám xen kẽ |
| Bàn làm việc | 1100 thông thuỷ tính từ tủ sách (mặt bàn dài 1700), mặt dày 120 |
| Tủ TV | dài 1800, cao 550, 4 cánh |
| Tủ áo | rộng 600, sâu 600, cao kịch trần; **1 cánh / khoang**: 982.5 + 1282.5 + 587.5, đố dưới 57.5 + đố trên 50 = 2960 |

## Dựng lại

```bash
cd src
npm install
node shoot.mjs hero wide desk ward
```

Cần Chromium của Playwright; chỉnh `executablePath` trong `shoot.mjs` cho khớp
đường dẫn trên máy. Các góc máy nằm trong hằng `VIEWS` ở cuối `scene.js`.
