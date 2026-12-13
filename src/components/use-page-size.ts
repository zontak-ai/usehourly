"use client";

import { useEffect, useState } from "react";

import { PAGE_SIZE_DESKTOP, PAGE_SIZE_PHONE } from "@/lib/paginate";

/** True under 640px (the phone layout). Follows a rotated phone. False on the server and the first paint. */
export function usePhone(): boolean {
  const [phone, setPhone] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(max-width: 639px)");
    const update = () => setPhone(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return phone;
}

/**
 * Items per page for the screen in hand: `phone` under 640px (the phone layout, 3 by default), 10 above. Follows a rotated
 * phone. Week's By project passes Infinity: a phone scrolls the whole list, pages are for the capped desktop card.
 */
export function usePageSize(phone: number = PAGE_SIZE_PHONE): number {
  return usePhone() ? phone : PAGE_SIZE_DESKTOP;
}
