import { describe, expect, it } from "vitest";
import { coordsFromMapsUrl, directionsUrl } from "@/lib/maps-link";

describe("directionsUrl", () => {
  it("lấy tọa độ từ các kiểu link Google Maps", () => {
    expect(coordsFromMapsUrl("https://www.google.com/maps/search/?api=1&query=10.77,106.70")).toBe("10.77,106.70");
    expect(coordsFromMapsUrl("https://www.google.com/maps/place/Cang+Cat+Lai/@10.7621,106.7895,17z/data=!3m1!4b1!4m6!3m5!3d10.7625!4d106.7901")).toBe("10.7625,106.7901");
    expect(coordsFromMapsUrl("https://maps.google.com/?q=10.8,106.6")).toBe("10.8,106.6");
    expect(coordsFromMapsUrl("https://www.google.com/maps/d/viewer?mid=abc")).toBeNull();
  });
  it("link My Maps / link lạ → chỉ đường theo địa chỉ, không mở link cần đăng nhập", () => {
    const u = directionsUrl({ maps: "https://www.google.com/maps/d/edit?mid=abc", address: "KCN Tân Tạo, Bình Tân" });
    expect(u).toBe("https://www.google.com/maps/dir/?api=1&destination=" + encodeURIComponent("KCN Tân Tạo, Bình Tân"));
  });
  it("có tọa độ → chỉ đường tới tọa độ", () => {
    expect(directionsUrl({ maps: "https://www.google.com/maps/search/?api=1&query=10.77,106.70", address: "x" })).toBe(
      "https://www.google.com/maps/dir/?api=1&destination=10.77%2C106.70",
    );
  });
  it("giữ link rút gọn maps.app.goo.gl", () => {
    expect(directionsUrl({ maps: "https://maps.app.goo.gl/AbC123", address: "x" })).toBe("https://maps.app.goo.gl/AbC123");
  });
  it("không có địa chỉ → theo tên điểm", () => {
    expect(directionsUrl({ maps: null, address: "", name: "Bãi xe GHA" })).toContain(encodeURIComponent("Bãi xe GHA"));
  });
});
