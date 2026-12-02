# LN DaTeh GPS — Hướng dẫn triển khai và sử dụng

Ứng dụng thu thập dữ liệu không gian ngoài thực địa của Công ty TNHH MTV Lâm nghiệp Đạ Tẻh.
Ứng dụng được làm dưới dạng **PWA (ứng dụng web cài đặt được)**:
- Chạy trên Android và iPhone.
- Cài ra màn hình chính như một ứng dụng thường.
- Dùng được khi **không có mạng** sau lần mở đầu tiên.

## 1. Cấu trúc thư mục

| Tệp | Chức năng |
|---|---|
| `index.html` | Ứng dụng di động |
| `mbtiles-tool.html` | Công cụ biên tập MBTiles chạy trên máy tính |
| `mapinfo-tool.html` | Công cụ chuyển MapInfo (TAB/MIF) → GeoJSON/KML/MBTiles, giữ màu hiện trạng |
| `js/mapinfo.js` | Bộ đọc file MapInfo TAB/MIF viết bằng JavaScript |
| `js/crs.js` | Hệ tọa độ VN2000: 63 tỉnh (kinh tuyến trục theo TT 973/2001/TT-TCĐC), múi 3°, UTM 48/49 |
| `js/app.js` | Toàn bộ chức năng của ứng dụng |
| `vendor/` | Thư viện kèm sẵn (Leaflet, proj4, sql.js, SheetJS, QR…), không cần Internet |

## 2. Đưa ứng dụng lên mạng để cài vào điện thoại

Điện thoại chỉ cho phép dùng GPS, camera và chế độ offline khi ứng dụng chạy qua **HTTPS**. Có 3 cách, cách nào cũng miễn phí:

1. **GitHub Pages**: tạo kho mã trên GitHub → tải toàn bộ thư mục lên → Settings → Pages → chọn nhánh `main`. Ứng dụng có địa chỉ dạng `https://<ten>.github.io/ln-dateh-gps/`.
2. **Netlify Drop** (https://app.netlify.com/drop): kéo cả thư mục `ln-dateh-gps` vào trang. Sau vài giây là có đường link.
3. **Máy chủ nội bộ của Công ty**: chép thư mục lên web server có chứng chỉ HTTPS.

**Cài vào điện thoại:**
- Android: mở đường link bằng Chrome → menu ⋮ → **Cài đặt ứng dụng**.
- iPhone: mở bằng Safari → nút Chia sẻ → **Thêm vào MH chính**.

## 3. Chức năng chính

- **Định vị**: tọa độ VN2000 hoặc WGS84, sai số, độ cao, tốc độ. Hình nón trên bản đồ chỉ hướng nhìn thực tế, lấy theo la bàn số.
- **Tạo đối tượng**:
  - Điểm thường, điểm mốc, điểm kiểm tra.
  - Đường và vùng: chạm trên bản đồ, lấy đỉnh tại vị trí GPS, hoặc bật chế độ **🚶 Tự động** để đi quanh lô, máy tự thêm đỉnh.
- **Đo nhanh**: chiều dài, chu vi, diện tích (m² và ha). Diện tích được tính trên mặt phẳng chiếu VN2000 đang chọn.
- **Tracklog**: ghi song song trong lúc vẽ điểm, đường, vùng. Dữ liệu được lưu liên tục nên khi máy tắt đột ngột vẫn ghi tiếp được.
- **Thuộc tính và ảnh**:
  - Có 4 mẫu biểu dựng sẵn: Điều tra lô rừng, Vi phạm lâm luật, PCCCR – Điểm cháy, Tuần tra BVR.
  - Ảnh chụp được đóng dấu thời gian, tọa độ VN2000, hướng chụp và tên người đo, dùng làm chứng cứ hiện trường.
- **Mẫu biểu tự định nghĩa**: chia sẻ cho cả tổ qua **mã QR** hoặc qua file `.json`.
- **Điểm mốc**:
  - Nhập từ Excel/CSV (có file mẫu), tìm kiếm, dẫn đường tới điểm.
  - Nhập tay danh sách tọa độ góc thửa trên sổ đỏ để kiểm tra vị trí trích lục. Ứng dụng tự nối các điểm thành vùng.
- **Chuyển đổi tọa độ**: từng điểm hoặc hàng loạt.
- **Mở file**: GPX, KML, GeoJSON, MBTiles (raster và vector). Với MBTiles vector, chạm vào đối tượng để xem thuộc tính.
- **Xuất file**: GeoJSON (có thể kèm ảnh), KML, GPX, Excel (có cột X/Y VN2000). Chia sẻ thẳng sang Zalo, Gmail, Drive, Messenger.
- **Bản đồ nền**:
  - OpenTopoMap (có đường bình độ), Esri vệ tinh, Mapbox (cần token), hoặc nền XYZ tùy chỉnh.
  - Tải vùng đang xem về máy để dùng offline.
- **Ảnh vệ tinh Sentinel-2 và Landsat 8/9**: tìm ảnh theo khung bản đồ, khoảng ngày và tỷ lệ mây. Có hai tổ hợp màu:
  - Màu tự nhiên.
  - Hồng ngoại: phát hiện mất rừng, vết cháy.
- **La bàn số** và **giao hội điểm** theo phương vị và khoảng cách.
- **Sao lưu / phục hồi**: toàn bộ dữ liệu và ảnh trong 1 file.

## 4. Công cụ MBTiles trên máy tính (`mbtiles-tool.html`)

- **Xem và sửa**:
  - Mở file `.mbtiles`, sửa metadata, xóa từng mức zoom, cập nhật bounds, lưu lại.
  - Bấm vào đối tượng vector để xem thuộc tính.
- **GeoJSON → MBTiles vector**: chuyển đường bình độ, ranh giới tiểu khu/khoảnh/lô, bản đồ hiện trạng rừng… thành MBTiles. Thuộc tính được giữ nguyên.
  - Nhận dữ liệu ở cả WGS84 và VN2000; công cụ tự chuyển hệ.
  - Quy trình: trong QGIS, xuất shapefile ra GeoJSON → tạo MBTiles bằng công cụ này → chép file sang điện thoại → mở trong ứng dụng.
- **Tải nền → MBTiles raster**: đóng gói bản đồ nền của khu vực thành 1 file để chép sang nhiều máy.

## 4b. Công cụ chuyển đổi MapInfo trên máy tính (`mapinfo-tool.html`)

Địa chỉ: https://hung300880.github.io/ln-dateh-gps/mapinfo-tool.html (mở bằng Chrome/Edge trên máy tính).

- **Đầu vào**: lớp bản đồ MapInfo dạng **.TAB** (chọn đủ .TAB .MAP .DAT .ID) hoặc **.MIF/.MID**. Chọn được nhiều lớp cùng lúc, hoặc chọn cả thư mục.
- **Giữ nguyên**: màu tô hiện trạng (Brush), màu và độ dày nét viền (Pen), toàn bộ thuộc tính (tiểu khu, khoảnh, lô, hiện trạng, diện tích…).
- **Tự nhận hệ tọa độ** ghi trong file (VN2000 múi 3°/6°, UTM, kinh/vĩ độ). File không ghi hệ tọa độ thì mặc định VN2000 Lâm Đồng KTT 107°45′; có thể chọn lại.
- **Chữ TCVN3 (font .VnTime)** được nhận ra và chuyển sang Unicode.
- **Chọn trường**: tiểu khu / khoảnh / lô / hiện trạng / diện tích. Công cụ tự đoán; nếu file đặt tên trường khác thì chọn lại để ứng dụng hiện nhãn và tìm lô đúng.
- **Đổi màu** từng loại hiện trạng ngay trong bảng chú giải (nếu cần).
- **Xuất**:
  - **GeoJSON** (khuyến nghị): nạp vào ứng dụng bằng 🗺️ → *Nạp file GeoJSON / KML / GPX làm lớp tham chiếu*.
  - **KML**: mở trên Google Earth; nạp được vào ứng dụng.
  - **MBTiles**: ảnh bản đồ hiện trạng có màu và nhãn lô, dùng cho lớp rất lớn; nạp bằng 🗺️ → *Mở file MBTiles*.
- **Chiều ngược lại – GeoJSON / KML / GPX → MapInfo (MIF/MID)**: nạp file xuất từ ứng dụng trên điện thoại, chọn hệ tọa độ (mặc định VN2000 Lâm Đồng) và bảng mã (TCVN3 cho MapInfo 7–16, UTF-8 cho MapInfo Pro 2019+, hoặc không dấu), bấm **⬇ MapInfo (MIF/MID)**. Trong MapInfo: *Table → Import…* → chọn file .MIF → lưu thành .TAB. Giữ màu, thuộc tính; tự tính diện tích (`dt_ha`) và chiều dài (`dai_m`).
- Dữ liệu chỉ xử lý trong máy tính đang dùng, **không tải lên Internet**.
- Chưa hỗ trợ: đối tượng chữ (Text), cung tròn (Arc), bảng MapInfo dạng liên kết/Seamless. Gặp các loại này thì mở trong MapInfo, *Save Copy As* hoặc xuất MIF/MID rồi chuyển lại.

### Ảnh vệ tinh Planet / ảnh flycam (GeoTIFF) → MBTiles

- Kéo-thả file **.TIF** (GeoTIFF) vào công cụ; ảnh không có thông tin vị trí thì chọn kèm **.TFW** và **.PRJ** cùng tên.
- Công cụ tự nhận hệ tọa độ (WGS84 UTM, VN2000 múi 3°/UTM kể cả KTT 107°45′ tự định nghĩa, WGS84 kinh/vĩ độ, Web Mercator), hiện ảnh xem trước đúng vị trí trên nền vệ tinh và khung vàng ranh giới ảnh.
- **Planet**: sản phẩm *Visual* (ảnh màu 8-bit) cho màu đẹp nhất; sản phẩm *Analytic* 4 kênh (B-G-R-NIR) hoặc 8 kênh: chọn tổ hợp *Màu tự nhiên* hoặc *Hồng ngoại* (rừng hiện đỏ đậm – dễ nhận ra đất trống, nương rẫy mới); ảnh 16-bit tự kéo giãn độ tương phản.
- Chọn zoom nhỏ nhất / lớn nhất (mặc định zoom lớn nhất = độ nét gốc của ảnh), định dạng JPEG (nhẹ) hoặc PNG, bấm **⬇ Xuất MBTiles ảnh**. Ô ở mép ảnh tự lưu PNG để vùng ngoài ảnh trong suốt.
- Ảnh gốc chỉ đọc một lần ở zoom lớn nhất, các zoom nhỏ hơn thu nhỏ từ ô con – ảnh 100 triệu điểm ảnh (10.000×10.000) xử lý khoảng 40 giây.
- Trên điện thoại: ☰ Lớp bản đồ → *Mở file MBTiles*. Nên giữ mỗi file dưới 150 MB.
- Vị trí ô ảnh đã đối chiếu với GDAL (lệch 0 điểm ảnh) trên ảnh mẫu UTM, VN2000, WGS84, Web Mercator.
- Ảnh vệ tinh thương mại (Planet…) có giấy phép sử dụng: chỉ dùng nội bộ Công ty. Không lấy ảnh Google Earth / Google Maps đưa vào ứng dụng (điều khoản của Google không cho phép).

## 5. Giới hạn hiện tại và hướng nâng cấp

1. **Ghi tracklog khi tắt màn hình**: trình duyệt trên một số máy Android/iPhone tạm dừng GPS khi tắt màn hình. Hiện ứng dụng giữ màn hình luôn sáng trong lúc ghi. Muốn ghi nền hoàn toàn thì phải đóng gói thành **APK bằng Capacitor** và thêm plugin định vị nền. Phần lõi của ứng dụng dùng lại được nguyên vẹn.
2. **Kho dữ liệu bình độ toàn quốc dựng sẵn**: ứng dụng chưa kèm dữ liệu này. Có thể tự tạo:
   - Lấy DEM miễn phí (SRTM 30 m / Copernicus DEM).
   - Dùng QGIS (Raster → Extraction → Contour) để sinh đường bình độ.
   - Chuyển sang MBTiles bằng công cụ ở mục 4.
3. **Điều khoản sử dụng bản đồ nền**: Google, Mapbox, OSM và Esri đều hạn chế việc tải bản đồ về hàng loạt. Đơn vị chỉ nên tải vùng nhỏ phục vụ công tác, hoặc dùng nguồn bản đồ đơn vị có quyền sử dụng.
4. **Kinh tuyến trục VN2000**: đang theo 63 tỉnh, thành cũ. Sau khi sáp nhập tỉnh năm 2025, cần chọn đúng kinh tuyến trục mà hồ sơ địa chính hoặc hồ sơ lâm nghiệp đang dùng. Ví dụ: Lâm Đồng cũ 107°45′, Đắk Nông cũ và Bình Thuận cũ 108°30′.
5. **Bảo mật dữ liệu**: dữ liệu chỉ lưu trong máy, không gửi lên máy chủ nào. Cần sao lưu định kỳ (Menu → Sao lưu).

## 6. Cập nhật phiên bản (bản APK)

- Từ bản ký số chính thức trở đi, mọi bản APK đều ký bằng khóa cố định của Công ty, **cài đè trực tiếp, không mất dữ liệu**.
- Khi có bản mới, ứng dụng hiện thanh thông báo "Có phiên bản mới" → bấm **Cập nhật** → tải về → **Mở** → **Cập nhật**. Có thể kiểm tra thủ công: Menu → 🔄 Kiểm tra cập nhật.
- Khóa ký số (`lndateh-release.jks` + mật khẩu) do Công ty quản lý như tài liệu mật; mất khóa thì mọi máy phải gỡ ra cài lại.
