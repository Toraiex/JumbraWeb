"use client";

import { useEffect, useRef } from "react";
import { ClipboardList, X } from "lucide-react";
import { Button } from "./ui/button";
import { ShopLogo } from "./shop-logo";

export const categories = { savory: "ของคาว", dessert: "ของหวาน", drink: "เครื่องดื่ม" };
export const courseNames = { dessert_first: "เสิร์ฟของหวานก่อน", savory_first: "เสิร์ฟของคาวก่อน" };
const baht = new Intl.NumberFormat("th-TH", { maximumFractionDigits: 2 });
const clock = new Intl.DateTimeFormat("th-TH", { timeZone: "Asia/Bangkok", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
export const money = value => `฿${baht.format(Number(value) || 0)}`;
export const timeOf = value => value && !Number.isNaN(Date.parse(value)) ? clock.format(new Date(value)) : "—";

export async function request(path, method = "GET", body) {
  const response = await fetch(`/api/${path}`, {
    method, credentials: "same-origin", cache: "no-store",
    ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(result.error || "ติดต่อระบบไม่ได้ กรุณาลองอีกครั้ง");
    error.status = response.status;
    throw error;
  }
  return result;
}

export function Action({ tone = "plain", className = "", type = "button", ...props }) {
  return <Button type={type} className={`st-btn st-${tone} ${className}`} {...props} />;
}

export function Dialog({ title, close, children, className = "" }) {
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog className={`st-modal st-scope ${className}`} ref={ref} aria-labelledby="st-dialog-title"
    onCancel={event => { event.preventDefault(); close(); }}>
    <header className="st-between"><h2 id="st-dialog-title">{title}</h2><Action className="st-square" aria-label="ปิดหน้าต่าง" onClick={close}><X /></Action></header>
    {children}
  </dialog>;
}

export function Empty({ title, detail, icon: Icon = ClipboardList }) {
  return <div className="st-empty"><span className="st-empty-icon"><Icon aria-hidden /></span><strong>{title}</strong>{detail && <p>{detail}</p>}</div>;
}

export function Alert({ message }) {
  return message ? <div role="alert" className="st-error">{message}</div> : null;
}

export function Brand() {
  return <div className="st-brand"><ShopLogo /><span className="st-brand-caption">ระบบพนักงาน</span></div>;
}
