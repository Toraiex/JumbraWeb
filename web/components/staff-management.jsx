"use client";

import { useState } from "react";
import { Banknote, Boxes, CalendarDays, ChartNoAxesColumn, Clock3, ListOrdered, Receipt, Search, Tags } from "lucide-react";
import { Action, Alert, categories, Dialog, money, request } from "./staff-common";

function PriceEditor({ option, close, refresh }) {
  const [price, setPrice] = useState(option.price ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event) {
    event.preventDefault(); setBusy(true); setError("");
    try { await request("staff/prices", "PATCH", { id: option.id, price: Number(price) }); await refresh(); close(); }
    catch (err) { setError(err.message); } finally { setBusy(false); }
  }
  return <Dialog title="ยืนยันราคาตัวเลือก" close={() => { if (!busy) close(); }}>
    <form className="st-form" onSubmit={submit}><strong>{option.name}</strong>
      <label>ราคา (บาท)<input type="number" inputMode="numeric" step="1" min="0" required value={price} onChange={event => setPrice(event.target.value)} /></label>
      <Alert message={error} /><Action type="submit" tone="primary" disabled={busy}>{busy ? "กำลังบันทึก…" : "ยืนยันราคา"}</Action>
    </form></Dialog>;
}

export function Inventory({ menu, refresh }) {
  const [kind, setKind] = useState("item");
  const [query, setQuery] = useState("");
  const [priceItem, setPriceItem] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function change(path, payload) {
    setBusy(true); setError("");
    try { await request(path, "PATCH", payload); await refresh(); }
    catch (err) { setError(err.message); } finally { setBusy(false); }
  }
  const entries = (kind === "item" ? menu.items : menu.options).filter(item => item.name.includes(query.trim()));
  return <>
    <div className="st-section-head"><div><h1>เมนูและสต็อก</h1><p>จัดการเมนู วัตถุดิบ และช่วงเวลาที่เปิดขาย</p></div></div>
    <Alert message={error} />
    <div className="st-management"><div className="st-card"><header className="st-card-header"><Boxes /><h2>สถานะการขาย</h2></header>
      <div className="st-stock-filters"><div className="st-segment">
        <button aria-pressed={kind === "item"} onClick={() => setKind("item")}>เมนูอาหาร</button>
        <button aria-pressed={kind === "option"} onClick={() => setKind("option")}>วัตถุดิบ / ตัวเลือก</button></div>
        <label className="st-search"><Search /><input aria-label="ค้นหาชื่อเมนูหรือวัตถุดิบ" placeholder="ค้นหาชื่อ" value={query} onChange={e => setQuery(e.target.value)} /></label>
      </div>
      {!entries.length && <p className="st-inset st-muted">ไม่พบรายการที่ค้นหา</p>}
      {entries.map(item => <div key={item.id} className="st-stock-line"><div><strong>{item.name}</strong>
        <small>{kind === "item" ? `${categories[item.category]} · ` : ""}{item.price == null ? "รอยืนยันราคา" : money(item.price)}{kind === "item" && item.inStock && !item.available && " · ยังสั่งไม่ได้"}</small></div>
        <div className="st-stock-tools">{kind === "option" && item.price == null && <Action onClick={() => setPriceItem(item)}><Tags />ยืนยันราคา</Action>}
          <button type="button" className="st-toggle" role="switch" aria-label={`มี ${item.name} ในสต็อก`} aria-checked={Boolean(item.inStock)} disabled={busy}
            onClick={() => change("staff/stock", { kind, id: item.id, inStock: !item.inStock })}>
            <i aria-hidden /><span>{item.inStock ? "มีของ" : "หมด"}</span></button></div></div>)}
    </div><div className="st-card st-hour-panel"><header className="st-card-header"><Clock3 /><h2>เวลาเปิดขายคืนนี้</h2></header>
      <p className="st-inset st-muted">เลือกเปิดหรือปิดชั่วคราวเฉพาะรอบคืนนี้</p>
      {Object.entries(categories).map(([id, label]) => <div key={id} className="st-hours-line"><div className="st-between"><b>{label}</b>
        <span className={`st-tag ${menu.hours?.[id] ? "green" : ""}`}>{menu.hours?.[id] ? "เปิดขาย" : "ปิดขาย"}</span></div>
        <select aria-label={`เวลาเปิดขาย${label}`} value={menu.hours?.overrides?.[id] || "auto"} disabled={busy}
          onChange={e => change("staff/hours", { category: id, mode: e.target.value })}>
          <option value="auto">ตามเวลาปกติ</option><option value="open">เปิดขายคืนนี้</option><option value="closed">ปิดขายคืนนี้</option>
        </select></div>)}</div></div>
    {priceItem && <PriceEditor option={priceItem} close={() => setPriceItem(null)} refresh={refresh} />}
  </>;
}

export function Dashboard({ data }) {
  const stats = [
    [Banknote, "ยอดขายที่รับชำระแล้ว", money(data.sales)],
    [Receipt, "ยอดค้างชำระ", money(data.unpaid ?? data.tables.reduce((sum, table) => sum + table.total, 0))],
    [ListOrdered, "บิลที่ปิดแล้ว", data.closedBills],
    [Clock3, "บิลที่เปิดอยู่", data.openBills],
  ];
  return <><div className="st-section-head"><div><h1>สรุปยอดคืนนี้</h1><p>ยอดขายและกิจกรรมในรอบการขาย</p></div><span className="st-date"><CalendarDays />{new Intl.DateTimeFormat("th-TH", {dateStyle: "long", timeZone: "Asia/Bangkok"}).format(new Date(data.businessDate + "T12:00:00+07:00"))}</span></div>
    <div className="st-stat-grid">{stats.map(([Icon, label, value], index) => <div className={`st-stat ${index === 0 ? "featured" : ""}`} key={label}>
      <Icon /><span>{label}</span><strong>{value}</strong></div>)}</div>
    <div className="st-report-grid"><article className="st-card"><header className="st-card-header"><ChartNoAxesColumn /><h2>เมนูขายดี</h2></header>
      {data.bestsellers.length ? <ol className="st-ranks">{data.bestsellers.map((item, index) => <li key={item.name}>
        <span className="st-rank">{index + 1}</span><strong>{item.name}</strong><span>{item.quantity} ที่</span></li>)}</ol> : <p className="st-inset st-muted">ยังไม่มีเมนูขายดีในรอบนี้</p>}</article>
      <article className="st-card"><header className="st-card-header"><Receipt /><h2>รายการยกเลิก</h2><span className="st-tag">{data.cancellations}</span></header>
        {data.cancelReasons?.length ? <div className="st-reasons">{data.cancelReasons.map(item => <div key={item.id} className="st-between"><span><strong>{item.name}</strong><br/>โต๊ะ {item.table} · {item.reason}</span><b>× {item.count}</b></div>)}</div>
          : <p className="st-inset st-muted">ยังไม่มีการยกเลิกรายการ</p>}</article></div>
  </>;
}
