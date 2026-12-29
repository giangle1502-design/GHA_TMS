"use client";
import { useEffect } from "react";
import { setRefOwner } from "./ref-store";

/** Đặt ở khung trang: gắn danh mục lưu tạm trên máy với người đang đăng nhập */
export function RefOwner({ userId }: { userId: string }) {
  useEffect(() => setRefOwner(userId), [userId]);
  return null;
}
