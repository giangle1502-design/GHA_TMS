/**
 * Link "Chỉ đường" trên app tài xế: mở thẳng Google Maps (app hoặc web), KHÔNG cần đăng nhập.
 *
 * Link lưu trong danh mục địa điểm có thể là link Google My Maps (/maps/d/…), Google Drive,
 * link chia sẻ có phiên đăng nhập… → mở ra bị đòi nhập email. Vì vậy app không mở thẳng link lưu
 * mà dựng link chỉ đường chuẩn của Google (maps/dir/?api=1, không cần tài khoản):
 *   1. Có tọa độ trong link lưu (…@lat,lng / query=lat,lng / q=lat,lng / !3dlat!4dlng) → đi đến tọa độ.
 *   2. Link rút gọn của Google Maps (maps.app.goo.gl, goo.gl/maps) → giữ nguyên (mở thẳng app Maps).
 *   3. Còn lại → đi đến địa chỉ (không có địa chỉ thì theo tên điểm).
 */
const COORD = String.raw`(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)`;

export function coordsFromMapsUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  let u = url.trim();
  try {
    u = decodeURIComponent(u);
  } catch {
    /* giữ nguyên */
  }
  const pats = [
    new RegExp(String.raw`!3d(-?\d{1,2}\.\d+)!4d(-?\d{1,3}\.\d+)`),
    new RegExp(String.raw`[?&](?:query|q|destination|daddr|ll|center)=` + COORD),
    new RegExp("@" + COORD),
    new RegExp(String.raw`/maps/(?:search|place|dir)/(?:[^/]*/)*?` + COORD),
    new RegExp("^geo:" + COORD),
    new RegExp("^" + COORD + "$"),
  ];
  for (const re of pats) {
    const m = u.match(re);
    if (m) {
      const lat = Number(m[1]);
      const lng = Number(m[2]);
      if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) return `${m[1]},${m[2]}`;
    }
  }
  return null;
}

function isShortMapsLink(url: string): boolean {
  return /^https?:\/\/(maps\.app\.goo\.gl|goo\.gl\/maps)\//i.test(url.trim());
}

export function directionsUrl(p: { maps?: string | null; address?: string | null; name?: string | null }): string {
  const coords = coordsFromMapsUrl(p.maps);
  if (coords) return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(coords)}`;
  if (p.maps && isShortMapsLink(p.maps)) return p.maps.trim();
  const target = (p.address || p.name || "").trim();
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(target)}`;
}
