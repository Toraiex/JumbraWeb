"use client";

import { useEffect, useState } from "react";
import { ArrowLeft, ArrowUpRight, Banknote, Check, ClipboardList, Landmark, Printer, QrCode, Receipt, UsersRound } from "lucide-react";
import { Action, Alert, Dialog, Empty, money, timeOf, request } from "./staff-common";
import { LineDetails } from "./staff-kitchen";
import { ShopLogo } from "./shop-logo";

function TableQr({ table, close }) {
  const [image, setImage] = useState("");
  const [error, setError] = useState("");
  const path = `/t/${encodeURIComponent(table)}`;
  useEffect(() => {
    let alive = true;
    import("qrcode").then(module => (module.default || module).toDataURL(new URL(path, window.location.origin).href,
      { width: 440, margin: 4, errorCorrectionLevel: "M" }))
      .then(src => { if (alive) setImage(src); }).catch(() => { if (alive) setError("สร้าง QR ไม่สำเร็จ กรุณาเปิดใหม่อีกครั้ง"); });
    return () => { alive = false; };
  }, [path]);
  return <Dialog title={`QR ประจำโต๊ะ ${table}`} close={close} className="st-qr-dialog">
    <div className="st-qr-card"><ShopLogo /><h2>โต๊ะ {table}</h2>
      {image ? <img width="220" height="220" src={image} alt={`QR สั่งอาหารโต๊ะ ${table}`} /> : <p>กำลังสร้าง QR…</p>}
      <strong>สแกนเพื่อสั่งอาหาร</strong></div>
    <Alert message={error} /><div className="st-qr-tools"><a href={path} className="st-link" target="_blank" rel="noreferrer">เปิดหน้าเมนู <ArrowUpRight /></a>
      <Action tone="primary" disabled={!image} onClick={() => window.print()}><Printer />พิมพ์ QR</Action></div>
  </Dialog>;
}

function Checkout({ bill, close, completed }) {
  const [method, setMethod] = useState("cash");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function checkout() {
    setBusy(true); setError("");
    try {
      const receipt = await request(`staff/tables/${bill.table}/checkout`, "POST",
        { billId: bill.billId, expectedTotal: bill.total, method });
      await completed(receipt);
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }
  return <Dialog title={`รับชำระโต๊ะ ${bill.table}`} close={() => { if (!busy) close(); }}>
    <div className="st-form"><div className="st-payment-total"><span>ยอดรับชำระทั้งหมด</span><b>{money(bill.total)}</b></div>
      <fieldset><legend>ช่องทางที่ลูกค้าชำระ</legend><div className="st-payment-methods">
        {[["cash", "เงินสด", Banknote], ["transfer", "โอนเงิน", Landmark]].map(([id, label, Icon]) =>
          <label key={id} className="st-method"><input name="method" type="radio" checked={method === id} onChange={() => setMethod(id)} /><Icon />{label}</label>)}
      </div></fieldset>
      <p className="st-muted">{method === "transfer" ? "ตรวจสอบยอดโอนในบัญชีร้านก่อนยืนยัน" : "ตรวจนับเงินสดก่อนยืนยัน"} เมื่อปิดบิลแล้วจะเริ่มรอบลูกค้าใหม่ได้</p>
      <Alert message={error} /><Action tone="primary" disabled={busy} onClick={checkout}><Check />{busy ? "กำลังปิดบิล…" : "ได้รับเงินแล้ว ยืนยันปิดบิล"}</Action>
    </div></Dialog>;
}

const actionNames = { edit: "แก้ไขรายการ", edited: "แก้ไขรายการ", cancel: "ยกเลิกรายการ", cancelled: "ยกเลิกรายการ", line_edit: "แก้ไขรายการ", line_cancel: "ยกเลิกรายการ", order_cancel: "ยกเลิกออเดอร์" };
function describeChange(value) {
  if (!value) return "";
  if (typeof value === "string") return value;
  return [value.name, value.quantity != null && `× ${value.quantity}`, value.optionNames?.join(" · "), value.note, value.unitPrice != null && money(value.unitPrice)].filter(Boolean).join(" ");
}

function Bill({ bill }) {
  return <article className="st-card"><header className="st-card-header"><Receipt /><h2>รายการทั้งโต๊ะ</h2></header>
    {!bill.orders.length && <p className="st-inset st-muted">ยังไม่มีรายการในบิลนี้</p>}
    {bill.orders.map(order => <section className="st-bill-order" key={order.id}>
      <div className="st-between st-order-by"><b>{order.nickname || "ลูกค้า"}</b><small>{timeOf(order.createdAt)} น.</small></div>
      {order.lines.map(line => <div className="st-bill-line" key={line.id}><b className="st-qty">{line.quantity}×</b><LineDetails line={line} /><div className="st-amount">
        <b>{money(line.status === "cancelled" || order.status === "cancelled" ? 0 : line.unitPrice * line.quantity)}</b>
        <small>{money(line.unitPrice)} / หน่วย</small></div></div>)}
    </section>)}
    <div className="st-total st-between"><b>รวมทั้งโต๊ะ</b><strong>{money(bill.total)}</strong></div>
  </article>;
}

function Audit({ bill }) {
  return <article className="st-card"><header className="st-card-header"><ClipboardList /><h2>ประวัติการแก้ไข</h2></header>
    {bill.audit?.length ? bill.audit.map((entry, i) => <div key={entry.id || i} className="st-audit-entry">
      <div className="st-between"><b>{actionNames[entry.action] || entry.action}</b><small>{timeOf(entry.createdAt)} น.</small></div>
      {describeChange(entry.before) && <small>เดิม · {describeChange(entry.before)}</small>}
      {describeChange(entry.after) && <small>ใหม่ · {describeChange(entry.after)}</small>}
      {entry.reason && <p>เหตุผล · {entry.reason}</p>}</div>) : <p className="st-inset st-muted">ยังไม่มีประวัติการแก้ไข</p>}
  </article>;
}

export function Tables({ data, refresh }) {
  const [selected, setSelected] = useState(null);
  const [bill, setBill] = useState(null);
  const [qr, setQr] = useState(null);
  const [checkout, setCheckout] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => {
    if (selected == null) return;
    let alive = true;
    request(`staff/tables/${selected}`).then(next => { if (alive) { setBill(next); setError(""); } })
      .catch(err => { if (alive) setError(err.message); });
    return () => { alive = false; };
  }, [selected, data]);
  function select(table) {
    setSelected(table); setBill(null); setError(""); setNotice("");
  }
  const occupied = data.tables.filter(table => table.billId).length;
  return <>
    {selected != null && <button className="st-back" onClick={() => select(null)}><ArrowLeft />กลับไปที่โต๊ะทั้งหมด</button>}
    <div className="st-section-head"><div><h1>{selected == null ? "โต๊ะและบิล" : `โต๊ะ ${selected}`}</h1>
      <p>{selected == null ? `มีบิลค้างชำระ ${occupied} จาก ${data.tables.length} โต๊ะ` : bill?.billId ? "รอชำระเงิน" : bill ? "โต๊ะว่าง" : "กำลังตรวจสอบสถานะโต๊ะ…"}</p></div>
      {selected != null && <Action onClick={() => setQr(selected)}><QrCode />QR โต๊ะ</Action>}</div>
    <Alert message={error} />{notice && <p role="status" className="st-notice">{notice}</p>}
    {selected == null ? <div className="st-table-grid">{data.tables.map(table => <button key={table.table} className={`st-table ${table.billId ? "occupied" : ""}`} onClick={() => select(table.table)}>
      <span className="st-between"><UsersRound /><span className={`st-tag ${table.billId ? "warm" : ""}`}>{table.billId ? "รอชำระเงิน" : "ไม่มีบิล"}</span></span>
      <strong>โต๊ะ {table.table}</strong><span className="st-between"><small>{table.orderCount || 0} ออเดอร์</small><b>{money(table.total)}</b></span>
    </button>)}</div> : bill?.billId ? <div className="st-table-detail"><Bill bill={bill} /><div className="st-stack"><article className="st-card st-checkout">
      <span className="st-muted">ยอดค้างชำระ</span><strong>{money(bill.total)}</strong>
      <Action tone="primary" onClick={() => setCheckout(bill)}><Banknote />รับชำระและปิดบิล</Action></article><Audit bill={bill} /></div></div>
      : bill ? <Empty icon={UsersRound} title="ยังไม่มีบิล" detail="ลูกค้าสแกน QR แล้วสั่งได้เลย บิลจะเริ่มเมื่อมีออเดอร์แรก" /> : null}
    {qr != null && <TableQr table={qr} close={() => setQr(null)} />}
    {checkout && <Checkout bill={checkout} close={() => setCheckout(null)} completed={async receipt => {
      setCheckout(null); select(null); setNotice(`ปิดบิลโต๊ะ ${checkout.table} แล้ว · รับชำระ ${money(receipt.total)}`); await refresh();
    }} />}
  </>;
}
